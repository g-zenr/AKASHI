package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"akashi/backend/internal/config"
)

func testServer(t *testing.T, mutate func(*config.Config)) *Server {
	t.Helper()
	cfg := &config.Config{
		Env: "test", HTTPAddr: ":8080", PublicAppURL: "http://127.0.0.1:5173",
		AllowedOrigins: []string{"http://127.0.0.1:5173"},
		AuthIssuer:     "http://127.0.0.1:59999", AuthAudience: "authenticated",
		AnonKey: "anon-test", LocalAuthProxy: true, RequestTimeout: 30 * time.Second,
	}
	if mutate != nil {
		mutate(cfg)
	}
	return NewServer(cfg, nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func do(s *Server, method, path string, headers map[string]string, body string) *httptest.ResponseRecorder {
	var rdr *strings.Reader
	if body != "" {
		rdr = strings.NewReader(body)
	} else {
		rdr = strings.NewReader("")
	}
	req := httptest.NewRequest(method, path, rdr)
	req.RemoteAddr = "192.0.2.1:12345"
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	return rec
}

func TestHealthzAndReadyz(t *testing.T) {
	s := testServer(t, nil)
	rec := do(s, "GET", "/healthz", nil, "")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"ok"`) {
		t.Fatalf("healthz: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(s, "GET", "/readyz", nil, "")
	if rec.Code != 503 {
		t.Fatalf("readyz without pool: %d", rec.Code)
	}
}

func TestConfigSameOriginInLocalProxyMode(t *testing.T) {
	s := testServer(t, nil)
	rec := do(s, "GET", "/api/v1/config", nil, "")
	if rec.Code != 200 {
		t.Fatalf("config: %d %s", rec.Code, rec.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["appName"] != "Akashi" || body["anonKey"] != "anon-test" {
		t.Fatalf("config body: %v", body)
	}
	if body["authUrl"] != "http://example.com" {
		// httptest default host
		if !strings.HasPrefix(body["authUrl"], "http://") {
			t.Fatalf("authUrl = %q", body["authUrl"])
		}
	}
}

func TestSecurityHeadersAndCORS(t *testing.T) {
	s := testServer(t, nil)
	rec := do(s, "GET", "/healthz", map[string]string{"Origin": "http://127.0.0.1:5173"}, "")
	if rec.Header().Get("Access-Control-Allow-Origin") != "http://127.0.0.1:5173" {
		t.Fatal("missing CORS allow origin")
	}
	if !strings.Contains(rec.Header().Get("Content-Security-Policy"), "default-src 'self'") {
		t.Fatal("missing CSP")
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing nosniff")
	}
	if rec.Header().Get("X-Request-Id") == "" {
		t.Fatal("missing request id")
	}
	// Preflight from disallowed origin gets no ACAO.
	rec = do(s, "OPTIONS", "/api/v1/me", map[string]string{
		"Origin": "https://evil.example.com", "Access-Control-Request-Method": "GET",
	}, "")
	if rec.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("disallowed origin received CORS headers")
	}
	// Preflight from allowed origin is handled without auth.
	rec = do(s, "OPTIONS", "/api/v1/me", map[string]string{
		"Origin": "http://127.0.0.1:5173", "Access-Control-Request-Method": "GET",
	}, "")
	if rec.Code != 204 {
		t.Fatalf("preflight: %d", rec.Code)
	}
}

func TestUnknownAPIRouteIsJSON404(t *testing.T) {
	s := testServer(t, nil)
	rec := do(s, "GET", "/api/v1/nope", nil, "")
	if rec.Code != 404 {
		t.Fatalf("status %d", rec.Code)
	}
	var body struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.Error.Code != "not_found" {
		t.Fatalf("body: %s err=%v", rec.Body.String(), err)
	}
}

func TestRateLimiter(t *testing.T) {
	lim := newRateLimiter(3, time.Hour)
	for i := 0; i < 3; i++ {
		if !lim.Allow("1.2.3.4") {
			t.Fatalf("request %d should pass", i)
		}
	}
	if lim.Allow("1.2.3.4") {
		t.Fatal("4th request should be limited")
	}
	if !lim.Allow("5.6.7.8") {
		t.Fatal("different IP should pass")
	}
}

func TestStaticSPAFallback(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html>app</html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "app.js"), []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	s := testServer(t, func(c *config.Config) { c.StaticDir = dir })
	rec := do(s, "GET", "/some/spa/route", nil, "")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "app") {
		t.Fatalf("spa fallback: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(s, "GET", "/assets/app.js", nil, "")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "console.log") {
		t.Fatalf("asset: %d %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Fatal("asset should be immutable-cached")
	}
	// WP12: large compressible assets are gzip-encoded when accepted.
	bigBody := []byte(strings.Repeat("console.log('akashi');", 200))
	if err := os.WriteFile(filepath.Join(dir, "assets", "big.js"), bigBody, 0o644); err != nil {
		t.Fatal(err)
	}
	gzReq := httptest.NewRequest(http.MethodGet, "/assets/big.js", nil)
	gzReq.Header.Set("Accept-Encoding", "gzip")
	gzRec := httptest.NewRecorder()
	s.Handler().ServeHTTP(gzRec, gzReq)
	if gzRec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip content-encoding, got %q", gzRec.Header().Get("Content-Encoding"))
	}
	gr, err := gzip.NewReader(bytes.NewReader(gzRec.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(gr)
	if err != nil || string(plain) != string(bigBody) {
		t.Fatalf("gzip round-trip mismatch: %v", err)
	}
}

// WP12: API GET JSON is gzip-encoded when the client accepts gzip.
func TestAPIGzipResponse(t *testing.T) {
	s := testServer(t, nil)
	req := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip content-encoding, got %q", rec.Header().Get("Content-Encoding"))
	}
	gr, err := gzip.NewReader(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(gr)
	if err != nil || !strings.Contains(string(plain), "authUrl") {
		t.Fatalf("gzip api round-trip mismatch: %v %q", err, plain)
	}
}

// The lazy gzip writer must never label bodyless or error replies as
// gzip: 204/304/HEAD, >=400 error paths, attachment downloads, and
// clients sending gzip;q=0 all stay plain.
func TestAPIGzipExclusions(t *testing.T) {
	s := testServer(t, nil)
	// Error paths through the full handler stay plain JSON.
	for _, tc := range []struct{ path, wantBody string }{
		{"/api/v1/nope", "not_found"},
		{"/api/v1/me", "unauthorized"},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		req.Header.Set("Accept-Encoding", "gzip")
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, req)
		if rec.Header().Get("Content-Encoding") != "" {
			t.Fatalf("%s: error response got Content-Encoding %q", tc.path, rec.Header().Get("Content-Encoding"))
		}
		if !strings.Contains(rec.Body.String(), tc.wantBody) {
			t.Fatalf("%s: plain error body expected, got %q", tc.path, rec.Body.String())
		}
	}
	// gzip;q=0 is an explicit refusal.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/config", nil)
	req.Header.Set("Accept-Encoding", "gzip;q=0")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Header().Get("Content-Encoding") != "" || !strings.Contains(rec.Body.String(), "authUrl") {
		t.Fatalf("gzip;q=0 must stay plain: %q %q", rec.Header().Get("Content-Encoding"), rec.Body.String())
	}
	// HEAD never gets Content-Encoding.
	req = httptest.NewRequest(http.MethodHead, "/api/v1/config", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec = httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Header().Get("Content-Encoding") != "" {
		t.Fatalf("HEAD got Content-Encoding %q", rec.Header().Get("Content-Encoding"))
	}
	// Writer-level: 204/304 carry no encoding and no body bytes.
	for _, status := range []int{http.StatusNoContent, http.StatusNotModified} {
		base := httptest.NewRecorder()
		gw := &gzipResponseWriter{ResponseWriter: base, method: http.MethodGet}
		gw.WriteHeader(status)
		_ = gw.Close()
		if base.Header().Get("Content-Encoding") != "" || base.Body.Len() != 0 || base.Code != status {
			t.Fatalf("status %d: encoding=%q body=%q code=%d", status, base.Header().Get("Content-Encoding"), base.Body.String(), base.Code)
		}
	}
	// Attachment downloads keep their Content-Length and stay plain.
	base := httptest.NewRecorder()
	gw := &gzipResponseWriter{ResponseWriter: base, method: http.MethodGet}
	gw.Header().Set("Content-Disposition", "attachment; filename=\"expenses.csv\"")
	gw.Header().Set("Content-Length", "5")
	gw.WriteHeader(http.StatusOK)
	if _, err := gw.Write([]byte("hello")); err != nil {
		t.Fatal(err)
	}
	if err := gw.Close(); err != nil {
		t.Fatal(err)
	}
	// Close is idempotent.
	if err := gw.Close(); err != nil {
		t.Fatal(err)
	}
	if base.Header().Get("Content-Encoding") != "" || base.Header().Get("Content-Length") != "5" || base.Body.String() != "hello" {
		t.Fatalf("attachment must stay plain: ce=%q cl=%q body=%q", base.Header().Get("Content-Encoding"), base.Header().Get("Content-Length"), base.Body.String())
	}
	// A compressible 200 drops a stale Content-Length.
	base = httptest.NewRecorder()
	gw = &gzipResponseWriter{ResponseWriter: base, method: http.MethodGet}
	gw.Header().Set("Content-Length", "5")
	gw.WriteHeader(http.StatusOK)
	_, _ = gw.Write([]byte("hello"))
	_ = gw.Close()
	if base.Header().Get("Content-Encoding") != "gzip" || base.Header().Get("Content-Length") != "" {
		t.Fatalf("compressible 200: ce=%q cl=%q", base.Header().Get("Content-Encoding"), base.Header().Get("Content-Length"))
	}
}

// BD-03: refresh grants must not draw from the password-grant bucket, and
// Retry-After must reflect the real refill interval (5/min -> ~12s), not 60.
func TestTokenRateLimitSeparatesRefreshGrant(t *testing.T) {
	s := testServer(t, nil)
	form := map[string]string{"Content-Type": "application/x-www-form-urlencoded"}
	for i := 0; i < 5; i++ {
		rec := do(s, "POST", "/auth/v1/token", form, "grant_type=password&email=a%40b.c&password=x")
		if rec.Code == 429 {
			t.Fatalf("password grant %d unexpectedly limited", i)
		}
	}
	rec := do(s, "POST", "/auth/v1/token", form, "grant_type=password&email=a%40b.c&password=x")
	if rec.Code != 429 {
		t.Fatalf("6th password grant: status %d, want 429", rec.Code)
	}
	retry, err := strconv.Atoi(rec.Header().Get("Retry-After"))
	if err != nil || retry < 1 || retry > 12 {
		t.Fatalf("Retry-After = %q, want 1..12 computed from refill", rec.Header().Get("Retry-After"))
	}
	// A refresh grant from the same IP has its own bucket.
	// auth-js shape: grant_type in the query string, JSON body.
	rec = do(s, "POST", "/auth/v1/token?grant_type=refresh_token",
		map[string]string{"Content-Type": "application/json"}, `{"refresh_token":"x"}`)
	if rec.Code == 429 {
		t.Fatal("BD-03: query-param refresh grant limited by exhausted password bucket")
	}
	rec = do(s, "POST", "/auth/v1/token", form, "grant_type=refresh_token&refresh_token=x")
	if rec.Code == 429 {
		t.Fatal("BD-03: refresh grant limited by exhausted password bucket")
	}
	// The refresh bucket is generous but bounded (burst 30/min).
	for i := 0; i < 28; i++ {
		rec = do(s, "POST", "/auth/v1/token", form, "grant_type=refresh_token&refresh_token=x")
		if rec.Code == 429 {
			t.Fatalf("refresh grant %d unexpectedly limited", i)
		}
	}
	rec = do(s, "POST", "/auth/v1/token", form, "grant_type=refresh_token&refresh_token=x")
	if rec.Code != 429 {
		t.Fatalf("refresh grant past burst: status %d, want 429", rec.Code)
	}
	retry, err = strconv.Atoi(rec.Header().Get("Retry-After"))
	if err != nil || retry < 1 || retry > 2 {
		t.Fatalf("refresh Retry-After = %q, want 1..2 (30/min refill)", rec.Header().Get("Retry-After"))
	}
}

func TestMetricsEndpointProtectedByToken(t *testing.T) {
	s := testServer(t, func(c *config.Config) { c.MetricsToken = "test-metrics-token" })
	_ = do(s, "GET", "/healthz", nil, "")

	if rec := do(s, "GET", "/metrics", nil, ""); rec.Code != 401 {
		t.Fatalf("metrics without token: %d, want 401", rec.Code)
	}
	if rec := do(s, "GET", "/metrics", map[string]string{"X-Metrics-Token": "wrong"}, ""); rec.Code != 401 {
		t.Fatalf("metrics with wrong token: %d, want 401", rec.Code)
	}
	rec := do(s, "GET", "/metrics", map[string]string{"X-Metrics-Token": "test-metrics-token"}, "")
	if rec.Code != 200 {
		t.Fatalf("metrics with token: %d %s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	for _, want := range []string{
		"# TYPE akashi_http_requests_total counter",
		`akashi_http_requests_total{route="GET /healthz",status="2xx"} 1`,
		"akashi_http_request_duration_seconds_sum",
		"akashi_http_requests_in_flight",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics body missing %q:\n%s", want, body)
		}
	}
	if strings.Contains(body, "test-metrics-token") {
		t.Fatal("metrics body leaked the token")
	}
	// Bearer form works too (scrapers that only set Authorization).
	rec = do(s, "GET", "/metrics", map[string]string{"Authorization": "Bearer test-metrics-token"}, "")
	if rec.Code != 200 {
		t.Fatalf("metrics with bearer token: %d", rec.Code)
	}
}
