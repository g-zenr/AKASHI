package auth

import (
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/rsa"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type Claims struct {
	jwt.RegisteredClaims
	Email string `json:"email"`
	Role  string `json:"role"`
}

// Verifier validates RS256/ES256/EdDSA tokens against a remote JWKS.
type Verifier struct {
	issuer   string
	audience string
	jwksURL  string
	client   *http.Client

	mu          sync.Mutex
	keys        map[string]any
	fetchedAt   time.Time
	lastFetch   time.Time
	fetchCooldn time.Duration
}

func NewVerifier(issuer, audience, jwksURL string) *Verifier {
	return &Verifier{
		issuer:      strings.TrimRight(issuer, "/"),
		audience:    audience,
		jwksURL:     jwksURL,
		client:      &http.Client{Timeout: 5 * time.Second},
		keys:        map[string]any{},
		fetchCooldn: time.Minute,
	}
}

// Load fetches the JWKS once; called at startup so misconfiguration fails fast.
func (v *Verifier) Load(ctx context.Context) error {
	return v.refresh(ctx)
}

type jwk struct {
	Kty string `json:"kty"`
	Kid string `json:"kid"`
	Alg string `json:"alg"`
	Use string `json:"use"`
	N   string `json:"n"`
	E   string `json:"e"`
	X   string `json:"x"`
	Y   string `json:"y"`
	Crv string `json:"crv"`
}

type jwksDoc struct {
	Keys []jwk `json:"keys"`
}

func (v *Verifier) refresh(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, v.jwksURL, nil)
	if err != nil {
		return err
	}
	resp, err := v.client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch JWKS: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("fetch JWKS: status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	var doc jwksDoc
	if err := json.Unmarshal(body, &doc); err != nil {
		return fmt.Errorf("parse JWKS: %w", err)
	}
	keys := map[string]any{}
	for _, k := range doc.Keys {
		if k.Use != "" && k.Use != "sig" {
			continue
		}
		key, err := k.publicKey()
		if err != nil {
			continue
		}
		kid := k.Kid
		keys[kid] = key
	}
	if len(keys) == 0 {
		return fmt.Errorf("JWKS contains no usable keys")
	}
	v.mu.Lock()
	v.keys = keys
	v.fetchedAt = time.Now()
	v.lastFetch = time.Now()
	v.mu.Unlock()
	return nil
}

func b64decode(s string) ([]byte, error) {
	// base64url without padding
	return jwtDecodeSegment(s)
}

func jwtDecodeSegment(s string) ([]byte, error) {
	return base64URLDecode(s)
}

func base64URLDecode(s string) ([]byte, error) {
	return decodeB64Raw(s)
}

func (k jwk) publicKey() (any, error) {
	switch k.Kty {
	case "RSA":
		nb, err := b64decode(k.N)
		if err != nil {
			return nil, err
		}
		eb, err := b64decode(k.E)
		if err != nil {
			return nil, err
		}
		e := 0
		for _, b := range eb {
			e = e<<8 | int(b)
		}
		return &rsa.PublicKey{N: bigIntFromBytes(nb), E: e}, nil
	case "EC":
		xb, err := b64decode(k.X)
		if err != nil {
			return nil, err
		}
		yb, err := b64decode(k.Y)
		if err != nil {
			return nil, err
		}
		curve, err := curveByName(k.Crv)
		if err != nil {
			return nil, err
		}
		return &ecdsa.PublicKey{Curve: curve, X: bigIntFromBytes(xb), Y: bigIntFromBytes(yb)}, nil
	case "OKP":
		if k.Crv != "Ed25519" {
			return nil, fmt.Errorf("unsupported OKP curve %q", k.Crv)
		}
		xb, err := b64decode(k.X)
		if err != nil {
			return nil, err
		}
		if len(xb) != ed25519.PublicKeySize {
			return nil, fmt.Errorf("bad Ed25519 key length")
		}
		return ed25519.PublicKey(xb), nil
	default:
		return nil, fmt.Errorf("unsupported kty %q", k.Kty)
	}
}

func (v *Verifier) keyFor(kid string) (any, bool) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if key, ok := v.keys[kid]; ok {
		return key, true
	}
	return nil, false
}

// Verify parses and validates the token. Unknown kids trigger one JWKS
// refresh (rate-limited), which covers key rotation.
func (v *Verifier) Verify(ctx context.Context, tokenString string) (*Claims, error) {
	keyfunc := func(tok *jwt.Token) (any, error) {
		switch tok.Method.(type) {
		case *jwt.SigningMethodRSA, *jwt.SigningMethodECDSA, *jwt.SigningMethodEd25519:
		default:
			return nil, fmt.Errorf("unexpected signing method: %v", tok.Header["alg"])
		}
		kid, _ := tok.Header["kid"].(string)
		if kid != "" {
			if key, ok := v.keyFor(kid); ok {
				return key, nil
			}
			v.mu.Lock()
			stale := time.Since(v.lastFetch) > v.fetchCooldn || len(v.keys) == 0
			v.mu.Unlock()
			if stale {
				if err := v.refresh(ctx); err != nil {
					return nil, err
				}
				if key, ok := v.keyFor(kid); ok {
					return key, nil
				}
			}
			return nil, fmt.Errorf("unknown kid")
		}
		v.mu.Lock()
		defer v.mu.Unlock()
		if len(v.keys) == 1 {
			for _, key := range v.keys {
				return key, nil
			}
		}
		return nil, fmt.Errorf("missing kid and multiple keys available")
	}
	opts := []jwt.ParserOption{
		jwt.WithIssuer(v.issuer),
		jwt.WithAudience(v.audience),
		jwt.WithExpirationRequired(),
		jwt.WithValidMethods([]string{"RS256", "RS384", "RS512", "ES256", "ES384", "ES512", "EdDSA"}),
		jwt.WithLeeway(30 * time.Second),
	}
	tok, err := jwt.ParseWithClaims(tokenString, &Claims{}, keyfunc, opts...)
	if err != nil {
		return nil, err
	}
	claims, ok := tok.Claims.(*Claims)
	if !ok || !tok.Valid {
		return nil, fmt.Errorf("invalid token")
	}
	if claims.Subject == "" {
		return nil, fmt.Errorf("missing subject")
	}
	return claims, nil
}

func BearerToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if len(h) > 7 && strings.EqualFold(h[:7], "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}
