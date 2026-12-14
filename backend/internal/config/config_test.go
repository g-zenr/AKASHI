package config

import (
	"os"
	"path/filepath"
	"testing"
)

func baseEnv(t *testing.T) {
	t.Helper()
	t.Setenv("APP_ENV", "test")
	t.Setenv("DATABASE_URL", "postgres://akashi_app:pw@127.0.0.1:55432/akashi?sslmode=disable")
	t.Setenv("AUTH_ISSUER", "http://127.0.0.1:59999")
	t.Setenv("AUTH_JWKS_URL", "http://127.0.0.1:59999/.well-known/jwks.json")
	t.Setenv("STATIC_DIR", "")
	t.Setenv("LOG_LEVEL", "info")
}

func TestLoadValid(t *testing.T) {
	baseEnv(t)
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.AuthAudience != "authenticated" {
		t.Fatalf("audience = %q", c.AuthAudience)
	}
	if !c.LocalAuthProxy {
		t.Fatal("test env should default local proxy on")
	}
}

func TestLoadRejectsOwnerRole(t *testing.T) {
	baseEnv(t)
	t.Setenv("DATABASE_URL", "postgres://akashi_owner:pw@127.0.0.1:55432/akashi?sslmode=disable")
	if _, err := Load(); err == nil {
		t.Fatal("expected failure for akashi_owner DATABASE_URL")
	}
}

func TestLoadRejectsMissingJWKS(t *testing.T) {
	baseEnv(t)
	t.Setenv("AUTH_JWKS_URL", "")
	if _, err := Load(); err == nil {
		t.Fatal("expected failure without AUTH_JWKS_URL")
	}
}

func TestLoadRejectsMissingStaticDir(t *testing.T) {
	baseEnv(t)
	t.Setenv("STATIC_DIR", filepath.Join(t.TempDir(), "does-not-exist"))
	if _, err := Load(); err == nil {
		t.Fatal("expected failure for missing STATIC_DIR")
	}
}

func TestLoadStaticDirOK(t *testing.T) {
	baseEnv(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STATIC_DIR", dir)
	c, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if c.StaticDir == "" {
		t.Fatal("expected absolute static dir")
	}
}
