package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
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
}
