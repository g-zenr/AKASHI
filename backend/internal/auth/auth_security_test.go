package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func mapClaims(extra map[string]any) jwt.MapClaims {
	now := time.Now()
	m := jwt.MapClaims{
		"iss":   testIssuer,
		"aud":   testAud,
		"sub":   "6f4223f2-ef10-4f3c-8cb1-002a8517d729",
		"email": "owner@akashi.local",
		"exp":   now.Add(time.Hour).Unix(),
		"iat":   now.Unix(),
	}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

func signMap(t *testing.T, key *rsa.PrivateKey, kid string, claims jwt.MapClaims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = kid
	s, err := tok.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestVerifyRejectsNonAuthenticatedRoleClaims(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	srv := jwksServer(t, &key.PublicKey)
	defer srv.Close()
	v := NewVerifier(testIssuer, testAud, srv.URL)
	if err := v.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	for _, tc := range []struct {
		name   string
		claims jwt.MapClaims
	}{
		{"service role with subject", mapClaims(map[string]any{"role": "service_role"})},
		{"anon role", mapClaims(map[string]any{"role": "anon"})},
		{"anonymous sign-in", mapClaims(map[string]any{"role": "authenticated", "is_anonymous": true})},
		{"unverified email", mapClaims(map[string]any{"role": "authenticated", "email_verified": false})},
	} {
		if _, err := v.Verify(ctx, signMap(t, key, testKid, tc.claims)); err == nil {
			t.Errorf("%s: token accepted, want rejection", tc.name)
		}
	}
	// Authenticated role with verified email (or no email_verified claim)
	// stays accepted.
	if _, err := v.Verify(ctx, signMap(t, key, testKid,
		mapClaims(map[string]any{"role": "authenticated", "email_verified": true}))); err != nil {
		t.Fatalf("authenticated verified token rejected: %v", err)
	}
	if _, err := v.Verify(ctx, signMap(t, key, testKid,
		mapClaims(map[string]any{"role": "authenticated"}))); err != nil {
		t.Fatalf("authenticated token without email_verified rejected: %v", err)
	}
}

// TestJWKSCacheExpiresAndDropsRotatedKeys: after the advertised
// Cache-Control max-age, a known kid must trigger a refresh and keys
// rotated out of the JWKS must stop verifying.
func TestJWKSCacheExpiresAndDropsRotatedKeys(t *testing.T) {
	key1, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	key2, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	pub, kid := &key1.PublicKey, "kid-old"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		p, k := pub, kid
		mu.Unlock()
		w.Header().Set("Cache-Control", "public, max-age=1")
		doc := map[string]any{"keys": []map[string]any{{
			"kty": "RSA", "kid": k, "alg": "RS256", "use": "sig",
			"n": base64.RawURLEncoding.EncodeToString(p.N.Bytes()),
			"e": base64.RawURLEncoding.EncodeToString(big.NewInt(int64(p.E)).Bytes()),
		}}}
		_ = json.NewEncoder(w).Encode(doc)
	}))
	defer srv.Close()

	v := NewVerifier(testIssuer, testAud, srv.URL)
	if err := v.Load(context.Background()); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	oldTok := signMap(t, key1, "kid-old", mapClaims(nil))
	if _, err := v.Verify(ctx, oldTok); err != nil {
		t.Fatalf("old-key token rejected before rotation: %v", err)
	}
	mu.Lock()
	pub, kid = &key2.PublicKey, "kid-new"
	mu.Unlock()
	newTok := signMap(t, key2, "kid-new", mapClaims(nil))
	time.Sleep(1200 * time.Millisecond)
	if _, err := v.Verify(ctx, oldTok); err == nil {
		t.Fatal("rotated-out key still accepted after cache TTL")
	}
	if _, err := v.Verify(ctx, newTok); err != nil {
		t.Fatalf("new-key token rejected after rotation: %v", err)
	}
}
