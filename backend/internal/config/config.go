package config

import (
	"bufio"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"
)

type Config struct {
	Env              string
	HTTPAddr         string
	PublicAppURL     string
	DatabaseURL      string
	AllowedOrigins   []string
	LogLevel         string
	StaticDir        string
	AuthIssuer       string
	AuthAudience     string
	AuthJWKSURL      string
	AnonKey          string
	GotrueURL        string
	LocalAuthProxy   bool
	OwnerEmail       string
	StorageBucket    string
	StorageEndpoint  string
	StorageAccessKey string
	StorageSecretKey string
	StorageRegion    string
	RequestTimeout   time.Duration
	// MetricsToken, when set, authenticates GET /metrics without a user
	// JWT (scrape by an external collector). Unset: owner JWT required.
	MetricsToken string
	// BackupDir holds backup artifacts (and .last-success for metrics).
	BackupDir string
}

// LoadDotEnv reads KEY=VALUE lines from ./.env (cwd only) into the process
// environment without overriding variables already set. Missing file is fine.
func LoadDotEnv() {
	f, err := os.Open(".env")
	if err != nil {
		return
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		if len(v) >= 2 && ((v[0] == '"' && v[len(v)-1] == '"') || (v[0] == '\'' && v[len(v)-1] == '\'')) {
			v = v[1 : len(v)-1]
			v = strings.ReplaceAll(v, `\"`, `"`)
		}
		if _, exists := os.LookupEnv(k); !exists && k != "" {
			os.Setenv(k, v)
		}
	}
}

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func firstEnv(keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
	}
	return ""
}

// StorageConfigured reports whether S3 settings are complete enough to use.
func (c *Config) StorageConfigured() bool {
	return c.StorageBucket != "" && c.StorageEndpoint != "" && c.StorageAccessKey != "" && c.StorageSecretKey != ""
}

func Load() (*Config, error) {
	c := &Config{
		Env:              env("APP_ENV", "development"),
		HTTPAddr:         env("HTTP_ADDR", ":8080"),
		PublicAppURL:     env("PUBLIC_APP_URL", "http://127.0.0.1:5173"),
		DatabaseURL:      env("DATABASE_URL", ""),
		LogLevel:         strings.ToLower(env("LOG_LEVEL", "info")),
		StaticDir:        env("STATIC_DIR", ""),
		AuthIssuer:       env("AUTH_ISSUER", ""),
		AuthAudience:     env("AUTH_AUDIENCE", "authenticated"),
		AuthJWKSURL:      env("AUTH_JWKS_URL", ""),
		AnonKey:          env("ANON_KEY", ""),
		GotrueURL:        env("GOTRUE_INTERNAL_URL", "http://127.0.0.1:59999"),
		OwnerEmail:       strings.ToLower(env("AKASHI_OWNER_EMAIL", "")),
		StorageBucket:    env("STORAGE_BUCKET", ""),
		StorageEndpoint:  env("STORAGE_ENDPOINT", ""),
		StorageAccessKey: firstEnv("STORAGE_ACCESS_KEY", "STORAGE_ACCESS_KEY_ID", "MINIO_ROOT_USER", "AWS_ACCESS_KEY_ID"),
		StorageSecretKey: firstEnv("STORAGE_SECRET_KEY", "STORAGE_SECRET_ACCESS_KEY", "MINIO_ROOT_PASSWORD", "AWS_SECRET_ACCESS_KEY"),
		StorageRegion:    env("STORAGE_REGION", "us-east-1"),
		RequestTimeout:   30 * time.Second,
		MetricsToken:     env("METRICS_TOKEN", ""),
		BackupDir:        env("BACKUP_DIR", "backups"),
	}
	if v := env("LOCAL_AUTH_PROXY", ""); v != "" {
		b, err := strconv.ParseBool(v)
		if err != nil {
			return nil, fmt.Errorf("LOCAL_AUTH_PROXY: %w", err)
		}
		c.LocalAuthProxy = b
	} else {
		c.LocalAuthProxy = c.Env == "development" || c.Env == "test"
	}
	for _, o := range strings.Split(env("ALLOWED_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173"), ",") {
		if o = strings.TrimSpace(o); o != "" {
			c.AllowedOrigins = append(c.AllowedOrigins, o)
		}
	}
	if err := c.Validate(); err != nil {
		return nil, err
	}
	return c, nil
}

func (c *Config) Validate() error {
	var errs []error
	switch c.Env {
	case "development", "test", "production":
	default:
		errs = append(errs, fmt.Errorf("APP_ENV must be development|test|production, got %q", c.Env))
	}
	if c.DatabaseURL == "" {
		errs = append(errs, errors.New("DATABASE_URL is required"))
	} else if u, err := url.Parse(c.DatabaseURL); err != nil {
		// Never wrap the parse error: *url.Error formats the full URL,
		// which contains the database password, into startup logs.
		errs = append(errs, errors.New("DATABASE_URL invalid"))
	} else if u.User != nil {
		user := u.User.Username()
		if user == "akashi_owner" || user == "postgres" {
			errs = append(errs, fmt.Errorf("DATABASE_URL must use the akashi_app runtime role, got %q", user))
		}
	}
	if c.AuthIssuer == "" {
		errs = append(errs, errors.New("AUTH_ISSUER is required"))
	}
	if c.AuthJWKSURL == "" {
		errs = append(errs, errors.New("AUTH_JWKS_URL is required"))
	}
	if c.AuthAudience == "" {
		errs = append(errs, errors.New("AUTH_AUDIENCE is required"))
	}
	switch c.LogLevel {
	case "debug", "info", "warn", "error":
	default:
		errs = append(errs, fmt.Errorf("LOG_LEVEL invalid: %q", c.LogLevel))
	}
	if c.Env == "production" && c.LogLevel == "debug" {
		errs = append(errs, errors.New("LOG_LEVEL=debug is not allowed in production"))
	}
	if c.LocalAuthProxy && c.GotrueURL == "" {
		errs = append(errs, errors.New("GOTRUE_INTERNAL_URL is required when LOCAL_AUTH_PROXY=true"))
	}
	if c.IsProduction() {
		errs = append(errs, c.validateProduction()...)
	}
	if c.StaticDir != "" {
		info, err := os.Stat(c.StaticDir)
		if err != nil {
			errs = append(errs, fmt.Errorf("STATIC_DIR: %w", err))
		} else if !info.IsDir() {
			errs = append(errs, fmt.Errorf("STATIC_DIR %q is not a directory", c.StaticDir))
		} else if abs, err := filepath.Abs(c.StaticDir); err == nil {
			c.StaticDir = abs
		}
	}
	if u, err := url.Parse(c.PublicAppURL); err != nil || u.Scheme == "" {
		errs = append(errs, fmt.Errorf("PUBLIC_APP_URL invalid: %q", c.PublicAppURL))
	}
	return errors.Join(errs...)
}

// validateProduction fails fast on transport/config combinations that
// would silently downgrade production security (plain-HTTP auth
// endpoints whose JWKS could be forged by a network attacker, a plaintext
// database connection, the dev-only auth proxy, or a wildcard CORS policy).
func (c *Config) validateProduction() []error {
	var errs []error
	requireHTTPS := func(name, raw string) {
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "https" || u.Host == "" {
			errs = append(errs, fmt.Errorf("%s must be an https URL in production", name))
		}
	}
	requireHTTPS("AUTH_ISSUER", c.AuthIssuer)
	requireHTTPS("AUTH_JWKS_URL", c.AuthJWKSURL)
	requireHTTPS("PUBLIC_APP_URL", c.PublicAppURL)
	if c.LocalAuthProxy {
		errs = append(errs, errors.New("LOCAL_AUTH_PROXY must be false in production"))
	}
	if u, err := url.Parse(c.DatabaseURL); err == nil {
		switch sslmode := u.Query().Get("sslmode"); sslmode {
		case "require", "verify-full":
		default:
			errs = append(errs, errors.New("DATABASE_URL must set sslmode=require or verify-full in production"))
		}
	}
	if len(c.AllowedOrigins) == 0 {
		errs = append(errs, errors.New("ALLOWED_ORIGINS must not be empty in production"))
	}
	for _, o := range c.AllowedOrigins {
		if o == "*" || o == "" {
			errs = append(errs, errors.New("ALLOWED_ORIGINS must not contain * in production"))
			break
		}
	}
	return errs
}

func (c *Config) IsProduction() bool { return c.Env == "production" }
