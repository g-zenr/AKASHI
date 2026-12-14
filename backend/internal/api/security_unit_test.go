package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Finding 11: /api/v1/config must not reflect caller-supplied Host or
// X-Forwarded-Proto, and HSTS must not be emitted for plain-HTTP requests
// claiming to be proxied HTTPS.
func TestConfigDoesNotReflectEvilHost(t *testing.T) {
	s := testServer(t, nil)
	req := httptest.NewRequest("GET", "/api/v1/config", nil)
	req.Host = "evil.example"
	req.Header.Set("X-Forwarded-Proto", "https")
	req.RemoteAddr = "192.0.2.1:12345"
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("config: %d %s", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(body["authUrl"], "evil.example") {
		t.Fatalf("authUrl reflects untrusted Host: %q", body["authUrl"])
	}
	if body["authUrl"] != "http://127.0.0.1:5173" {
		t.Fatalf("authUrl = %q, want configured PUBLIC_APP_URL origin", body["authUrl"])
	}
	if h := rec.Header().Get("Strict-Transport-Security"); h != "" {
		t.Fatalf("HSTS emitted on plain HTTP from spoofed X-Forwarded-Proto: %q", h)
	}
}

func TestReadyzCachesPing(t *testing.T) {
	s := testServer(t, nil)
	calls := 0
	s.pingFn = func(ctx context.Context) error { calls++; return nil }
	s.readyTTL = 50 * time.Millisecond
	if rec := do(s, "GET", "/readyz", nil, ""); rec.Code != 200 {
		t.Fatalf("readyz: %d", rec.Code)
	}
	if rec := do(s, "GET", "/readyz", nil, ""); rec.Code != 200 {
		t.Fatalf("readyz cached: %d", rec.Code)
	}
	if calls != 1 {
		t.Fatalf("ping calls = %d, want 1 (cached)", calls)
	}
	time.Sleep(60 * time.Millisecond)
	if rec := do(s, "GET", "/readyz", nil, ""); rec.Code != 200 {
		t.Fatalf("readyz after TTL: %d", rec.Code)
	}
	if calls != 2 {
		t.Fatalf("ping calls after TTL = %d, want 2", calls)
	}
}

func TestAuthProxyResponsesNoStore(t *testing.T) {
	s := testServer(t, nil)
	rec := do(s, "GET", "/auth/v1/user", nil, "")
	if cc := rec.Header().Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("auth response Cache-Control = %q, want no-store", cc)
	}
}

// Finding 5: login attempts through the proxy get a small burst.
func TestAuthTokenEndpointRateLimitBurst(t *testing.T) {
	s := testServer(t, nil)
	for i := 1; i <= 5; i++ {
		rec := do(s, "POST", "/auth/v1/token?grant_type=password", nil, `{"email":"owner@akashi.local","password":"x"}`)
		if rec.Code == 429 {
			t.Fatalf("login attempt %d rate limited too early", i)
		}
	}
	rec := do(s, "POST", "/auth/v1/token?grant_type=password", nil, `{"email":"owner@akashi.local","password":"x"}`)
	if rec.Code != 429 {
		t.Fatalf("6th login attempt: got %d, want 429", rec.Code)
	}
}

// Finding 5: flooding fresh keys must not wipe existing buckets.
func TestRateLimiterBucketFloodDoesNotResetVictim(t *testing.T) {
	lim := newRateLimiter(3, time.Hour)
	for i := 0; i < 3; i++ {
		if !lim.Allow("victim") {
			t.Fatalf("victim request %d should pass", i)
		}
	}
	if lim.Allow("victim") {
		t.Fatal("victim 4th request should be limited")
	}
	for i := 0; i < 10001; i++ {
		lim.Allow(fmt.Sprintf("10.%d.%d.%d", (i/65536)%256, (i/256)%256, i%256))
	}
	if lim.Allow("victim") {
		t.Fatal("victim bucket was reset by key flood")
	}
}

// Finding 5: IPv6 clients are bucketed by /64, not full address.
func TestClientIPBucketsIPv6BySlash64(t *testing.T) {
	mk := func(remote string) string {
		r, _ := http.NewRequest("GET", "http://example.com/", nil)
		r.RemoteAddr = remote
		return clientIP(r)
	}
	a := mk("[2001:db8:1:2::1]:1234")
	b := mk("[2001:db8:1:2:ffff:eeee::99]:1234")
	if a != b {
		t.Fatalf("IPv6 /64 bucket keys differ: %q vs %q", a, b)
	}
	c := mk("[2001:db8:1:3::1]:1234")
	if a == c {
		t.Fatalf("different /64s share bucket key %q", a)
	}
	if got := mk("192.0.2.7:1234"); got != "192.0.2.7" {
		t.Fatalf("IPv4 clientIP = %q", got)
	}
}
