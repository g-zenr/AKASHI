package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"akashi/backend/internal/auth"
	"akashi/backend/internal/config"
	"akashi/backend/internal/httpx"
	"akashi/backend/internal/logging"
	"akashi/backend/internal/storage"
	"akashi/backend/internal/store"
)

// BlobStore is the private object storage used for document blobs.
type BlobStore interface {
	PutObject(ctx context.Context, in storage.PutInput) error
	GetObject(ctx context.Context, key string) (io.ReadCloser, storage.ObjectInfo, error)
	DeleteObject(ctx context.Context, key string) error
}

func storageUnavailable() *httpx.APIError {
	return &httpx.APIError{Status: 502, Code: "storage_unavailable", Message: "document storage is unavailable"}
}

type ctxKey int

const (
	ctxUserID ctxKey = iota
	ctxSubject
	ctxEmail
)

type Server struct {
	cfg      *config.Config
	pool     *pgxpool.Pool
	verifier *auth.Verifier
	log      *slog.Logger
	proxy    *httputil.ReverseProxy
	storage  BlobStore

	limiterAPI  *rateLimiter
	limiterAuth *rateLimiter
}

func NewServer(cfg *config.Config, pool *pgxpool.Pool, verifier *auth.Verifier, log *slog.Logger) *Server {
	s := &Server{
		cfg: cfg, pool: pool, verifier: verifier, log: log,
		limiterAPI:  newRateLimiter(600, 10*time.Second),
		limiterAuth: newRateLimiter(60, time.Second),
	}
	if cfg != nil && cfg.StorageConfigured() {
		s.storage = storage.New(cfg.StorageEndpoint, cfg.StorageBucket, cfg.StorageAccessKey, cfg.StorageSecretKey, cfg.StorageRegion)
	}
	if cfg.LocalAuthProxy && cfg.GotrueURL != "" {
		if u, err := url.Parse(cfg.GotrueURL); err == nil {
			s.proxy = &httputil.ReverseProxy{
				Director: func(r *http.Request) {
					r.URL.Scheme = u.Scheme
					r.URL.Host = u.Host
					rest := strings.TrimPrefix(r.URL.Path, "/auth/v1")
					if rest == "" {
						rest = "/"
					}
					r.URL.Path = rest
					r.Host = u.Host
				},
				ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
					s.log.Warn("auth proxy error", "error", logging.RedactAny(err))
					httpx.WriteError(w, r, &httpx.APIError{Status: 502, Code: "bad_gateway", Message: "auth service unavailable"})
				},
			}
		}
	}
	return s
}

type statusWriter struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.wrote = true
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if !w.wrote {
		w.WriteHeader(200)
	}
	return w.ResponseWriter.Write(b)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", s.handleHealthz)
	mux.HandleFunc("GET /readyz", s.handleReadyz)
	mux.HandleFunc("GET /api/v1/config", s.handleConfig)

	mux.Handle("GET /api/v1/me", s.protect(http.HandlerFunc(s.handleGetMe)))
	mux.Handle("PATCH /api/v1/me", s.protect(http.HandlerFunc(s.handlePatchMe)))

	mux.Handle("GET /api/v1/workspaces", s.protect(http.HandlerFunc(s.handleListWorkspaces)))
	mux.Handle("POST /api/v1/workspaces", s.protect(http.HandlerFunc(s.handleCreateWorkspace)))
	mux.Handle("PATCH /api/v1/workspaces/{ws}", s.protect(http.HandlerFunc(s.handlePatchWorkspace)))

	mux.Handle("GET /api/v1/workspaces/{ws}/links", s.protect(http.HandlerFunc(s.handleListLinks)))
	mux.Handle("POST /api/v1/workspaces/{ws}/links", s.protect(http.HandlerFunc(s.handleCreateLink)))
	mux.Handle("DELETE /api/v1/workspaces/{ws}/links/{id}", s.protect(http.HandlerFunc(s.handleDeleteLink)))
	mux.Handle("GET /api/v1/workspaces/{ws}/items/{id}/links", s.protect(http.HandlerFunc(s.handleItemLinks)))
	mux.Handle("GET /api/v1/workspaces/{ws}/tags", s.protect(http.HandlerFunc(s.handleListTags)))
	mux.Handle("GET /api/v1/workspaces/{ws}/graph", s.protect(http.HandlerFunc(s.handleGraph)))
	mux.Handle("GET /api/v1/workspaces/{ws}/search", s.protect(http.HandlerFunc(s.handleSearch)))
	mux.Handle("GET /api/v1/workspaces/{ws}/dashboard", s.protect(http.HandlerFunc(s.handleDashboard)))
	mux.Handle("GET /api/v1/workspaces/{ws}/calendar", s.protect(http.HandlerFunc(s.handleCalendar)))
	mux.Handle("GET /api/v1/workspaces/{ws}/analytics", s.protect(http.HandlerFunc(s.handleAnalytics)))
	mux.Handle("GET /api/v1/workspaces/{ws}/expenses/export.csv", s.protect(http.HandlerFunc(s.handleExpensesCSV)))
	mux.Handle("GET /api/v1/workspaces/{ws}/habits/{id}/logs", s.protect(http.HandlerFunc(s.handleListHabitLogs)))
	mux.Handle("PUT /api/v1/workspaces/{ws}/habits/{id}/logs/{date}", s.protect(http.HandlerFunc(s.handlePutHabitLog)))
	mux.Handle("DELETE /api/v1/workspaces/{ws}/habits/{id}/logs/{date}", s.protect(http.HandlerFunc(s.handleDeleteHabitLog)))
	mux.Handle("POST /api/v1/workspaces/{ws}/documents", s.protect(http.HandlerFunc(s.handleCreateDocument)))
	mux.Handle("GET /api/v1/workspaces/{ws}/documents/{id}/download", s.protect(http.HandlerFunc(s.handleDownloadDocument)))
	mux.Handle("POST /api/v1/workspaces/{ws}/documents/{id}/finalize", s.protect(http.HandlerFunc(s.handleFinalizeDocument)))
	mux.Handle("POST /api/v1/workspaces/{ws}/exports", s.protect(http.HandlerFunc(s.handleExport)))
	mux.Handle("POST /api/v1/workspaces/{ws}/imports", s.protect(http.HandlerFunc(s.handleImport)))
	mux.Handle("GET /api/v1/workspaces/{ws}/activity", s.protect(http.HandlerFunc(s.handleActivity)))
	mux.Handle("POST /api/v1/workspaces/{ws}/sync/mutations", s.protect(http.HandlerFunc(s.handleSyncMutations)))
	mux.Handle("GET /api/v1/workspaces/{ws}/sync/changes", s.protect(http.HandlerFunc(s.handleSyncChanges)))

	mux.HandleFunc("POST /api/v1/workspaces/{ws}/tasks/{id}/complete", func(w http.ResponseWriter, r *http.Request) {
		s.protect(http.HandlerFunc(s.handleComplete)).ServeHTTP(w, r)
	})
	mux.HandleFunc("POST /api/v1/workspaces/{ws}/tasks/{id}/reopen", func(w http.ResponseWriter, r *http.Request) {
		s.protect(http.HandlerFunc(s.handleReopen)).ServeHTTP(w, r)
	})
	mux.HandleFunc("POST /api/v1/workspaces/{ws}/inbox/{id}/convert", func(w http.ResponseWriter, r *http.Request) {
		s.protect(http.HandlerFunc(s.handleConvert)).ServeHTTP(w, r)
	})
	mux.HandleFunc("GET /api/v1/workspaces/{ws}/notes/{id}/revisions", func(w http.ResponseWriter, r *http.Request) {
		s.protect(http.HandlerFunc(s.handleListRevisions)).ServeHTTP(w, r)
	})
	mux.HandleFunc("POST /api/v1/workspaces/{ws}/notes/{id}/revisions/{rev}/restore", func(w http.ResponseWriter, r *http.Request) {
		s.protect(http.HandlerFunc(s.handleRestoreRevision)).ServeHTTP(w, r)
	})

	mux.Handle("GET /api/v1/workspaces/{ws}/{collection}", s.protect(http.HandlerFunc(s.handleListItems)))
	mux.Handle("POST /api/v1/workspaces/{ws}/{collection}", s.protect(http.HandlerFunc(s.handleCreateItem)))
	mux.Handle("GET /api/v1/workspaces/{ws}/{collection}/{id}", s.protect(http.HandlerFunc(s.handleGetItem)))
	mux.Handle("PATCH /api/v1/workspaces/{ws}/{collection}/{id}", s.protect(http.HandlerFunc(s.handlePatchItem)))
	mux.Handle("DELETE /api/v1/workspaces/{ws}/{collection}/{id}", s.protect(http.HandlerFunc(s.handleDeleteItem)))
	mux.Handle("POST /api/v1/workspaces/{ws}/{collection}/{id}/restore", s.protect(http.HandlerFunc(s.handleRestoreItem)))
	mux.Handle("POST /api/v1/workspaces/{ws}/{collection}/{id}/purge", s.protect(http.HandlerFunc(s.handlePurgeItem)))

	if s.proxy != nil {
		mux.Handle("/auth/v1/{path...}", http.HandlerFunc(s.handleAuthProxy))
	}

	// Catch-all: JSON 404 for API/auth paths, SPA static fallback otherwise.
	mux.HandleFunc("/", s.handleCatchAll)

	return s.wrap(mux)
}

func (s *Server) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reqID := r.Header.Get("X-Request-Id")
		if !validUUID(reqID) {
			reqID = logging.NewRequestID()
		}
		ctx := logging.WithRequestID(r.Context(), reqID)
		r = r.WithContext(ctx)
		w.Header().Set("X-Request-Id", reqID)

		sw := &statusWriter{ResponseWriter: w, status: 200}
		start := time.Now()
		defer func() {
			if rec := recover(); rec != nil {
				s.log.Error("panic", "error", fmt.Sprint(rec))
				httpx.WriteError(sw, r, httpx.Internal())
			}
			s.log.Info("request completed",
				"method", r.Method,
				"path", r.URL.Path,
				"route", r.Pattern,
				"status", sw.status,
				"duration_ms", time.Since(start).Milliseconds(),
			)
		}()

		s.securityHeaders(r, sw)
		if s.cors(r, sw) {
			return
		}
		if !s.rateLimit(r, sw) {
			return
		}
		if (r.Method == "POST" || r.Method == "PATCH" || r.Method == "PUT" || r.Method == "DELETE") &&
			(strings.HasPrefix(r.URL.Path, "/api/v1/") || strings.HasPrefix(r.URL.Path, "/auth/v1/")) {
			limit := int64(1 << 20)
			timeout := s.cfg.RequestTimeout
			if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/documents") {
				limit = 32 << 20
				timeout = 5 * time.Minute
			} else if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/imports") {
				limit = 128 << 20
				timeout = 5 * time.Minute
			}
			r.Body = http.MaxBytesReader(sw, r.Body, limit)
			ctx, cancel := context.WithTimeout(r.Context(), timeout)
			defer cancel()
			r = r.WithContext(ctx)
		}
		next.ServeHTTP(sw, r)
	})
}

func (s *Server) securityHeaders(r *http.Request, w http.ResponseWriter) {
	h := w.Header()
	connect := "'self'"
	if !s.cfg.LocalAuthProxy && s.cfg.AuthIssuer != "" {
		if u, err := url.Parse(s.cfg.AuthIssuer); err == nil && u.Host != "" {
			connect += " " + u.Scheme + "://" + u.Host
		}
	}
	h.Set("Content-Security-Policy",
		"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "+
			"img-src 'self' data: blob:; font-src 'self' data:; "+
			"connect-src "+connect+"; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
	}
	if strings.HasPrefix(r.URL.Path, "/api/") {
		h.Set("Cache-Control", "no-store")
	}
}

// cors returns true when the request was fully handled (preflight).
func (s *Server) cors(r *http.Request, w http.ResponseWriter) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return false
	}
	allowed := false
	for _, o := range s.cfg.AllowedOrigins {
		if o == origin {
			allowed = true
			break
		}
	}
	if !allowed {
		return false
	}
	h := w.Header()
	h.Set("Access-Control-Allow-Origin", origin)
	h.Add("Vary", "Origin")
	h.Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
	h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key, X-Request-Id, X-Version")
	h.Set("Access-Control-Expose-Headers", "X-Request-Id")
	h.Set("Access-Control-Max-Age", "600")
	if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
		w.WriteHeader(http.StatusNoContent)
		return true
	}
	return false
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return r.RemoteAddr
}

func (s *Server) rateLimit(r *http.Request, w http.ResponseWriter) bool {
	var lim *rateLimiter
	isAuth := strings.HasPrefix(r.URL.Path, "/auth/v1/")
	isAPI := strings.HasPrefix(r.URL.Path, "/api/v1/")
	switch {
	case isAuth:
		lim = s.limiterAuth
	case isAPI:
		lim = s.limiterAPI
	default:
		return true
	}
	if lim == nil || lim.Allow(clientIP(r)) {
		return true
	}
	w.Header().Set("Retry-After", "60")
	httpx.WriteError(w, r, &httpx.APIError{Status: 429, Code: "rate_limited", Message: "too many requests"})
	return false
}

type rateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
	burst   float64
	rate    float64 // tokens per second
}

type bucket struct {
	tokens float64
	last   time.Time
}

func newRateLimiter(burst int, refillWindow time.Duration) *rateLimiter {
	if burst <= 0 {
		return nil
	}
	rate := float64(burst) / refillWindow.Seconds()
	return &rateLimiter{buckets: map[string]*bucket{}, burst: float64(burst), rate: rate}
}

func (l *rateLimiter) Allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	b, ok := l.buckets[key]
	if !ok {
		if len(l.buckets) > 10000 {
			l.buckets = map[string]*bucket{}
		}
		b = &bucket{tokens: l.burst, last: now}
		l.buckets[key] = b
	}
	b.tokens += now.Sub(b.last).Seconds() * l.rate
	if b.tokens > l.burst {
		b.tokens = l.burst
	}
	b.last = now
	if b.tokens >= 1 {
		b.tokens--
		return true
	}
	return false
}

var uuidRe = regexp.MustCompile(`(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func validUUID(s string) bool { return uuidRe.MatchString(s) }

func (s *Server) protect(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := auth.BearerToken(r)
		if token == "" {
			httpx.WriteError(w, r, httpx.Unauthorized("missing bearer token"))
			return
		}
		if s.verifier == nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		claims, err := s.verifier.Verify(r.Context(), token)
		if err != nil {
			httpx.WriteError(w, r, httpx.Unauthorized("invalid token"))
			return
		}
		if s.pool == nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		user, _, err := store.EnsureUser(r.Context(), s.pool, s.cfg.AuthIssuer, claims.Subject, claims.Email, s.cfg.OwnerEmail)
		if errors.Is(err, store.ErrNotProvisioned) {
			httpx.WriteError(w, r, &httpx.APIError{Status: 403, Code: "not_provisioned", Message: "account is not provisioned; only the configured owner email can sign in"})
			return
		}
		if err != nil {
			s.log.Error("user provisioning failed", "error", logging.RedactAny(err))
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		ctx := context.WithValue(r.Context(), ctxUserID, user.ID)
		ctx = context.WithValue(ctx, ctxSubject, claims.Subject)
		ctx = context.WithValue(ctx, ctxEmail, user.Email)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func userID(r *http.Request) string {
	v, _ := r.Context().Value(ctxUserID).(string)
	return v
}

func subject(r *http.Request) string {
	v, _ := r.Context().Value(ctxSubject).(string)
	return v
}

// beginTx starts an RLS-bound transaction for the authenticated user.
func (s *Server) beginTx(r *http.Request) (pgx.Tx, error) {
	return store.BeginTx(r.Context(), s.pool, userID(r), subject(r))
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	httpx.WriteJSON(w, r, 200, map[string]string{"status": "ok"})
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	if s.pool == nil {
		httpx.WriteJSON(w, r, 503, map[string]string{"status": "not_ready"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.pool.Ping(ctx); err != nil {
		httpx.WriteJSON(w, r, 503, map[string]string{"status": "not_ready"})
		return
	}
	httpx.WriteJSON(w, r, 200, map[string]string{"status": "ready"})
}

func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	authURL := ""
	if s.cfg.LocalAuthProxy {
		scheme := "http"
		if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
			scheme = "https"
		}
		// Same-origin: the browser calls {origin}/auth/v1/* (proxied).
		// supabase-js url is the project origin; returning the origin
		// keeps dev (5173 proxy) and static (8080) deployments working.
		if r.Host != "" {
			authURL = scheme + "://" + r.Host
		}
	} else {
		authURL = strings.TrimRight(s.cfg.AuthIssuer, "/")
		// Strip a trailing /auth/v1 if the issuer was configured with it:
		// supabase-js appends /auth/v1 itself.
		authURL = strings.TrimSuffix(authURL, "/auth/v1")
	}
	httpx.WriteJSON(w, r, 200, map[string]string{
		"authUrl": authURL,
		"anonKey": s.cfg.AnonKey,
		"appName": "Akashi",
	})
}

func (s *Server) handleAuthProxy(w http.ResponseWriter, r *http.Request) {
	if s.proxy == nil {
		httpx.WriteError(w, r, httpx.NotFound("auth proxy is disabled"))
		return
	}
	s.proxy.ServeHTTP(w, r)
}

func (s *Server) handleCatchAll(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if strings.HasPrefix(p, "/api/v1/") || p == "/api/v1" || strings.HasPrefix(p, "/auth/v1/") {
		if !strings.HasPrefix(p, "/auth/v1/") || s.proxy == nil {
			httpx.WriteError(w, r, httpx.NotFound("route not found"))
			return
		}
	}
	if s.cfg.StaticDir == "" || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
		if strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/auth/") {
			httpx.WriteError(w, r, httpx.NotFound("route not found"))
			return
		}
		http.NotFound(w, r)
		return
	}
	s.serveStatic(w, r)
}

func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request) {
	root := s.cfg.StaticDir
	clean := filepath.Clean("/" + r.URL.Path)
	full := filepath.Join(root, clean)
	rel, err := filepath.Rel(root, full)
	if err != nil || strings.HasPrefix(rel, "..") {
		http.NotFound(w, r)
		return
	}
	info, err := os.Stat(full)
	if err == nil && !info.IsDir() {
		if strings.HasPrefix(rel, "assets"+string(filepath.Separator)) {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeFile(w, r, full)
		return
	}
	index := filepath.Join(root, "index.html")
	if _, err := os.Stat(index); err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, index)
}
