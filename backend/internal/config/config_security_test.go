package config

import (
	"strings"
	"testing"
)

func prodEnv(t *testing.T) {
	t.Helper()
	baseEnv(t)
	t.Setenv("APP_ENV", "production")
	t.Setenv("DATABASE_URL", "postgres://akashi_app:pw@db:5432/akashi?sslmode=require")
	t.Setenv("AUTH_ISSUER", "https://auth.example.com")
	t.Setenv("AUTH_JWKS_URL", "https://auth.example.com/.well-known/jwks.json")
	t.Setenv("PUBLIC_APP_URL", "https://app.example.com")
	t.Setenv("LOCAL_AUTH_PROXY", "false")
	t.Setenv("ALLOWED_ORIGINS", "https://app.example.com")
	t.Setenv("LOG_LEVEL", "info")
}

func TestProductionValidConfigLoads(t *testing.T) {
	prodEnv(t)
	if _, err := Load(); err != nil {
		t.Fatalf("valid production config rejected: %v", err)
	}
}

func TestProductionRejectsHTTPAuthURLs(t *testing.T) {
	for _, tc := range []struct{ key, val string }{
		{"AUTH_ISSUER", "http://auth.example.com"},
		{"AUTH_JWKS_URL", "http://auth.example.com/.well-known/jwks.json"},
		{"PUBLIC_APP_URL", "http://app.example.com"},
	} {
		prodEnv(t)
		t.Setenv(tc.key, tc.val)
		if _, err := Load(); err == nil {
			t.Errorf("%s=%s: expected production rejection", tc.key, tc.val)
		}
	}
}

func TestProductionRejectsInsecureDBSSLMode(t *testing.T) {
	for _, url := range []string{
		"postgres://akashi_app:pw@db:5432/akashi?sslmode=disable",
		"postgres://akashi_app:pw@db:5432/akashi?sslmode=prefer",
		"postgres://akashi_app:pw@db:5432/akashi",
	} {
		prodEnv(t)
		t.Setenv("DATABASE_URL", url)
		if _, err := Load(); err == nil {
			t.Errorf("DATABASE_URL %q: expected sslmode rejection in production", url)
		}
	}
}

func TestProductionRejectsLocalAuthProxy(t *testing.T) {
	prodEnv(t)
	t.Setenv("LOCAL_AUTH_PROXY", "true")
	if _, err := Load(); err == nil {
		t.Fatal("expected production rejection of LOCAL_AUTH_PROXY=true")
	}
}

func TestProductionRejectsWildcardOrigin(t *testing.T) {
	prodEnv(t)
	t.Setenv("ALLOWED_ORIGINS", "*")
	if _, err := Load(); err == nil {
		t.Fatal("expected production rejection of wildcard ALLOWED_ORIGINS")
	}
	// Empty allowlist via direct Validate (Load substitutes a default).
	c := &Config{
		Env: "production", LogLevel: "info",
		DatabaseURL:   "postgres://akashi_app:pw@db:5432/akashi?sslmode=require",
		AuthIssuer:    "https://auth.example.com",
		AuthJWKSURL:   "https://auth.example.com/.well-known/jwks.json",
		AuthAudience:  "authenticated",
		PublicAppURL:  "https://app.example.com",
		AllowedOrigins: nil,
	}
	if err := c.Validate(); err == nil {
		t.Fatal("expected production rejection of empty ALLOWED_ORIGINS")
	}
}

func TestDatabaseURLErrorDoesNotLeakPassword(t *testing.T) {
	baseEnv(t)
	t.Setenv("DATABASE_URL", "postgres://akashi_app:SUPERSECRETVALUE@127.0.0.1:notaport/akashi")
	_, err := Load()
	if err == nil {
		t.Fatal("expected malformed DATABASE_URL to fail")
	}
	if strings.Contains(err.Error(), "SUPERSECRETVALUE") {
		t.Fatalf("error leaks DATABASE_URL password: %v", err)
	}
}
