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
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	testIssuer = "http://127.0.0.1:59999"
	testAud    = "authenticated"
	testKid    = "test-kid-1"
)

func jwksServer(t *testing.T, pub *rsa.PublicKey) *httptest.Server {
	t.Helper()
	n := base64.RawURLEncoding.EncodeToString(pub.N.Bytes())
	e := base64.RawURLEncoding.EncodeToString(big.NewInt(int64(pub.E)).Bytes())
	doc := map[string]any{"keys": []map[string]any{
		{"kty": "RSA", "kid": testKid, "alg": "RS256", "use": "sig", "n": n, "e": e},
	}}
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(doc)
	}))
}

func sign(t *testing.T, key *rsa.PrivateKey, claims Claims) string {
	t.Helper()
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = testKid
	s, err := tok.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func baseClaims() Claims {
	now := time.Now()
	return Claims{RegisteredClaims: jwt.RegisteredClaims{
		Issuer:    testIssuer,
		Audience:  jwt.ClaimStrings{testAud},
		Subject:   "6f4223f2-ef10-4f3c-8cb1-002a8517d729",
		ExpiresAt: jwt.NewNumericDate(now.Add(time.Hour)),
		IssuedAt:  jwt.NewNumericDate(now),
	}, Email: "owner@akashi.local"}
}

func TestVerifyValidForgedExpiredWrongAudIss(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	other, err := rsa.GenerateKey(rand.Reader, 2048)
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

	if _, err := v.Verify(ctx, sign(t, key, baseClaims())); err != nil {
		t.Fatalf("valid token rejected: %v", err)
	}
	// Forged: signed by a different key with the same kid.
	if _, err := v.Verify(ctx, sign(t, other, baseClaims())); err == nil {
		t.Fatal("forged token accepted")
	}
	// Expired.
	exp := baseClaims()
	exp.ExpiresAt = jwt.NewNumericDate(time.Now().Add(-2 * time.Hour))
	if _, err := v.Verify(ctx, sign(t, key, exp)); err == nil {
		t.Fatal("expired token accepted")
	}
	// Wrong audience.
	wa := baseClaims()
	wa.Audience = jwt.ClaimStrings{"anon"}
	if _, err := v.Verify(ctx, sign(t, key, wa)); err == nil {
		t.Fatal("wrong-audience token accepted")
	}
	// Wrong issuer.
	wi := baseClaims()
	wi.Issuer = "https://evil.example.com/auth/v1"
	if _, err := v.Verify(ctx, sign(t, key, wi)); err == nil {
		t.Fatal("wrong-issuer token accepted")
	}
	// HS256 downgrade.
	hs := jwt.NewWithClaims(jwt.SigningMethodHS256, baseClaims())
	hs.Header["kid"] = testKid
	if s, _ := hs.SignedString([]byte("secret")); s != "" {
		if _, err := v.Verify(ctx, s); err == nil {
			t.Fatal("HS256 token accepted")
		}
	}
	// Unknown kid.
	uk := jwt.NewWithClaims(jwt.SigningMethodRS256, baseClaims())
	uk.Header["kid"] = "no-such-kid"
	if s, err := uk.SignedString(key); err == nil {
		if _, err := v.Verify(ctx, s); err == nil {
			t.Fatal("unknown-kid token accepted")
		}
	}
}
