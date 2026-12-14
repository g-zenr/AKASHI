package api

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"mime"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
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

	limiterAPI   *rateLimiter
	limiterAuth  *rateLimiter
	limiterLogin *rateLimiter
	// limiterRefresh is separate from limiterLogin (BD-03): token
	// refresh rides on the session, it is not a login attempt.
	limiterRefresh *rateLimiter
	metrics        *metricsRegistry

	// Readiness ping cache: unauthenticated /readyz callers must not be
	// able to force a pool checkout (DB ping) per request.
	readyMu  sync.Mutex
	readyAt  time.Time
	readyOK  bool
	readyTTL time.Duration
	pingFn   func(ctx context.Context) error
}

func NewServer(cfg *config.Config, pool *pgxpool.Pool, verifier *auth.Verifier, log *slog.Logger) *Server {
	s := &Server{
		cfg: cfg, pool: pool, verifier: verifier, log: log,
		limiterAPI:     newRateLimiter(600, 10*time.Second),
		limiterAuth:    newRateLimiter(60, time.Minute),
		limiterLogin:   newRateLimiter(5, time.Minute),
		limiterRefresh: newRateLimiter(30, time.Minute),
		metrics:        newMetricsRegistry(),
		readyTTL:       2 * time.Second,
	}
	if pool != nil {
		s.pingFn = pool.Ping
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
	mux.HandleFunc("GET /metrics", s.handleMetrics)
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
		var gz *gzipResponseWriter
		s.metrics.inflight.Add(1)
		defer func() {
			if rec := recover(); rec != nil {
				s.log.Error("panic", "error", fmt.Sprint(rec))
				if gz != nil && gz.started() {
					httpx.WriteError(gz, r, httpx.Internal())
					_ = gz.Close()
				} else {
					httpx.WriteError(sw, r, httpx.Internal())
				}
			}
			s.metrics.inflight.Add(-1)
			s.metrics.record(metricsRouteLabel(r), sw.status, time.Since(start))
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
		if strings.HasPrefix(r.URL.Path, "/api/v1/") || strings.HasPrefix(r.URL.Path, "/auth/v1/") {
			timeout := s.cfg.RequestTimeout
			if r.Method == http.MethodPost || r.Method == "PATCH" || r.Method == http.MethodPut || r.Method == http.MethodDelete {
				limit := int64(1 << 20)
				if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/documents") {
					limit = 32 << 20
					timeout = 5 * time.Minute
				} else if r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/imports") {
					limit = 128 << 20
					timeout = 5 * time.Minute
				}
				r.Body = http.MaxBytesReader(sw, r.Body, limit)
			} else if r.Method == http.MethodGet && strings.HasSuffix(r.URL.Path, "/download") {
				// Streaming a document body may legitimately take
				// longer than the default request budget.
				timeout = 5 * time.Minute
			}
			// GETs get the timeout too: previously only mutations were
			// deadline-bound, so a slow GET could hold a pooled
			// connection indefinitely.
			ctx, cancel := context.WithTimeout(r.Context(), timeout)
			defer cancel()
			r = r.WithContext(ctx)
		}
		// WP12 (PERF-07): gzip API GET JSON when accepted. Dashboard and
		// search payloads are 100s of KiB of repetitive JSON; on the
		// mobile-lab link they dominate LCP. Bearer-token (not cookie)
		// auth keeps this out of ambient-credential compression attack
		// shape; document downloads (binary streams) are excluded.
		var out http.ResponseWriter = sw
		if r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/v1/") && !strings.HasSuffix(r.URL.Path, "/download") && acceptsGzip(r) {
			gz = &gzipResponseWriter{ResponseWriter: sw, method: r.Method}
			out = gz
		}
		next.ServeHTTP(out, r)
		if gz != nil {
			_ = gz.Close()
		}
	})
}

// gzipResponseWriter compresses the response body through gzip.Writer.
// The decision is deferred until the handler picks a status: no
// Content-Encoding is emitted for 204/304/1xx, error statuses (>=400),
// HEAD, ranged replies, handler-encoded replies, or attachment
// downloads (Content-Disposition). Content-Length is dropped when
// compressing because the compressed length is unknown.
type gzipResponseWriter struct {
	http.ResponseWriter
	gz            *gzip.Writer
	method        string
	headerWritten bool
	compress      bool
	closed        bool
}

func (w *gzipResponseWriter) WriteHeader(status int) {
	if w.headerWritten {
		return
	}
	w.headerWritten = true
	switch {
	case w.method == http.MethodHead, status == http.StatusNoContent,
		status == http.StatusNotModified, status < 200, status >= 400:
		// Never compress: no body is allowed (204/304/HEAD) or the
		// payload is an error the client must read verbatim.
	default:
		h := w.Header()
		if h.Get("Content-Encoding") == "" && h.Get("Content-Range") == "" &&
			!strings.Contains(h.Get("Content-Disposition"), "attachment") {
			w.compress = true
			h.Set("Content-Encoding", "gzip")
			h.Add("Vary", "Accept-Encoding")
			h.Del("Content-Length")
			w.gz = gzip.NewWriter(w.ResponseWriter)
		}
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *gzipResponseWriter) Write(b []byte) (int, error) {
	if !w.headerWritten {
		w.WriteHeader(http.StatusOK)
	}
	if w.compress {
		return w.gz.Write(b)
	}
	return w.ResponseWriter.Write(b)
}

func (w *gzipResponseWriter) Flush() {
	if w.gz != nil {
		_ = w.gz.Flush()
	}
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *gzipResponseWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *gzipResponseWriter) started() bool { return w.gz != nil }

func (w *gzipResponseWriter) Close() error {
	if w.closed {
		return nil
	}
	w.closed = true
	if w.gz != nil {
		return w.gz.Close()
	}
	return nil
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
	// HSTS only on real TLS connections. X-Forwarded-Proto is
	// client-spoofable here (no trusted-proxy configuration), so it must
	// never trigger security headers or scheme decisions.
	if r.TLS != nil {
		h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
	}
	if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/auth/v1/") {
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

// clientIP is the rate-limiter key. X-Forwarded-For is never trusted
// (no trusted-proxy configuration). IPv6 clients are bucketed by /64 so
// rotating privacy addresses within a block share one bucket.
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip4 := ip.To4(); ip4 != nil {
			return ip4.String()
		}
		return ip.Mask(net.CIDRMask(64, 128)).String() + "/64"
	}
	return host
}

func (s *Server) rateLimit(r *http.Request, w http.ResponseWriter) bool {
	var lim *rateLimiter
	isAuth := strings.HasPrefix(r.URL.Path, "/auth/v1/")
	isAPI := strings.HasPrefix(r.URL.Path, "/api/v1/")
	switch {
	case isAuth && r.Method == http.MethodPost && r.URL.Path == "/auth/v1/token":
		// BD-03: password grants (burst 5, refill 5/min/IP) and refresh
		// grants (burst 30, refill 30/min/IP) draw from separate buckets,
		// so routine session refresh cannot lock out sign-in.
		if tokenGrantType(r) == "refresh_token" {
			lim = s.limiterRefresh
		} else {
			lim = s.limiterLogin
		}
	case isAuth:
		lim = s.limiterAuth
	case isAPI:
		lim = s.limiterAPI
	default:
		return true
	}
	if lim == nil {
		return true
	}
	allowed, retryAfter := lim.AllowWithRetry(clientIP(r))
	if allowed {
		return true
	}
	w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
	httpx.WriteError(w, r, &httpx.APIError{Status: 429, Code: "rate_limited", Message: "too many requests"})
	return false
}

// tokenGrantType peeks at the grant_type of a token request without
// consuming the body for the auth proxy. auth-js sends it as a query
// parameter with a JSON body; form-encoded clients put it in the body.
func tokenGrantType(r *http.Request) string {
	if gt := r.URL.Query().Get("grant_type"); gt != "" {
		return gt
	}
	if r.Body == nil {
		return ""
	}
	buf, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	r.Body = io.NopCloser(io.MultiReader(bytes.NewReader(buf), r.Body))
	if values, err := url.ParseQuery(string(buf)); err == nil {
		if gt := values.Get("grant_type"); gt != "" {
			return gt
		}
	}
	var body struct {
		GrantType string `json:"grant_type"`
	}
	if err := json.Unmarshal(buf, &body); err == nil {
		return body.GrantType
	}
	return ""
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

const maxRateBuckets = 10000

// evictFullLocked drops buckets that have refilled to full; a full bucket
// is equivalent to no bucket, so evicting it grants the key nothing.
func (l *rateLimiter) evictFullLocked(now time.Time) {
	for k, b := range l.buckets {
		tokens := b.tokens + now.Sub(b.last).Seconds()*l.rate
		if tokens >= l.burst {
			delete(l.buckets, k)
		}
	}
}

func (l *rateLimiter) Allow(key string) bool {
	allowed, _ := l.AllowWithRetry(key)
	return allowed
}

// AllowWithRetry consumes one token if available. On denial it also
// returns the seconds until the next token refills (BD-03: the old code
// always sent Retry-After: 60 even when a login token refilled in ~12s).
func (l *rateLimiter) AllowWithRetry(key string) (bool, int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	b, ok := l.buckets[key]
	if !ok {
		if len(l.buckets) >= maxRateBuckets {
			l.evictFullLocked(now)
			if len(l.buckets) >= maxRateBuckets {
				// At capacity with active buckets: deny the new key
				// rather than wiping/resetting existing buckets, which
				// would hand a flooded attacker a fresh burst.
				return false, int(1/l.rate) + 1
			}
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
		return true, 0
	}
	retry := int(math.Ceil((1 - b.tokens) / l.rate))
	if retry < 1 {
		retry = 1
	}
	return false, retry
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
			// Security event: structured log only (no DB audit row is
			// possible — RLS requires an authenticated app user).
			s.log.Warn("security.auth_failed", "event", "auth.failed", "outcome", "denied",
				"path", r.URL.Path, "client_ip", clientIP(r))
			httpx.WriteError(w, r, httpx.Unauthorized("invalid token"))
			return
		}
		if s.pool == nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		user, _, err := store.EnsureUser(r.Context(), s.pool, s.cfg.AuthIssuer, claims.Subject, claims.Email, s.cfg.OwnerEmail)
		if errors.Is(err, store.ErrNotProvisioned) {
			s.log.Warn("security.not_provisioned", "event", "auth.not_provisioned", "outcome", "denied",
				"path", r.URL.Path, "client_ip", clientIP(r))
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
	return store.BeginTx(r.Context(), s.pool, userID(r), subject(r), s.cfg.AuthIssuer)
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	httpx.WriteJSON(w, r, 200, map[string]string{"status": "ok"})
}

func (s *Server) handleReadyz(w http.ResponseWriter, r *http.Request) {
	if s.pool == nil && s.pingFn == nil {
		httpx.WriteJSON(w, r, 503, map[string]string{"status": "not_ready"})
		return
	}
	// Cache the ping result briefly: /readyz is unauthenticated, and a
	// ping costs a pool checkout. Concurrent callers share one refresh.
	s.readyMu.Lock()
	defer s.readyMu.Unlock()
	if !s.readyAt.IsZero() && time.Since(s.readyAt) < s.readyTTL {
		if s.readyOK {
			httpx.WriteJSON(w, r, 200, map[string]string{"status": "ready"})
		} else {
			httpx.WriteJSON(w, r, 503, map[string]string{"status": "not_ready"})
		}
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	err := s.pingFn(ctx)
	if err == nil && s.pool != nil {
		// BD-02 defense in depth: compose runs migrations before the api
		// starts, but if the schema is somehow behind the code the api
		// must report not-ready instead of accepting writes that 500.
		// app_bump_change_seq is the function whose absence was observed.
		var schemaOK bool
		if qerr := s.pool.QueryRow(ctx,
			`SELECT EXISTS(SELECT 1 FROM pg_proc WHERE proname='app_bump_change_seq')`).Scan(&schemaOK); qerr != nil {
			err = qerr
		} else if !schemaOK {
			err = errors.New("schema not migrated")
		}
	}
	s.readyAt = time.Now()
	s.readyOK = err == nil
	if err != nil {
		httpx.WriteJSON(w, r, 503, map[string]string{"status": "not_ready"})
		return
	}
	httpx.WriteJSON(w, r, 200, map[string]string{"status": "ready"})
}

// trustedRequestOrigin returns the same-origin base URL when the
// request Host is trusted: configured (PUBLIC_APP_URL / ALLOWED_ORIGINS
// hosts, returned with their configured scheme) or a loopback host
// (local dev stack binds 127.0.0.1 only). Caller-supplied Host values
// outside that set are never reflected into /config.
func (s *Server) trustedRequestOrigin(r *http.Request) string {
	if r.Host == "" {
		return ""
	}
	configured := map[string]string{}
	for _, raw := range append([]string{s.cfg.PublicAppURL}, s.cfg.AllowedOrigins...) {
		if u, err := url.Parse(raw); err == nil && u.Host != "" {
			configured[u.Host] = u.Scheme + "://" + u.Host
		}
	}
	if origin, ok := configured[r.Host]; ok {
		return origin
	}
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	hostname := strings.Trim(host, "[]")
	if hostname == "localhost" {
		scheme := "http"
		if r.TLS != nil {
			scheme = "https"
		}
		return scheme + "://" + r.Host
	}
	if ip := net.ParseIP(hostname); ip != nil && ip.IsLoopback() {
		scheme := "http"
		if r.TLS != nil {
			scheme = "https"
		}
		return scheme + "://" + r.Host
	}
	return ""
}

func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	authURL := ""
	if s.cfg.LocalAuthProxy {
		// Same-origin: the browser calls {origin}/auth/v1/* (proxied).
		// supabase-js url is the project origin; returning the origin
		// keeps dev (5173 proxy) and static (8080) deployments working.
		// Untrusted Host headers fall back to the configured public URL
		// instead of being reflected.
		authURL = s.trustedRequestOrigin(r)
		if authURL == "" {
			authURL = strings.TrimRight(s.cfg.PublicAppURL, "/")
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
		s.serveStaticFile(w, r, full, info)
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

// serveStaticFile serves a file, gzip-compressing compressible text
// assets when the client accepts gzip (WP12 PERF-07: the initial JS
// bundle is ~590 KiB raw; uncompressed it alone exceeds the mobile-lab
// transfer budget). Range requests and already-small files fall back
// to http.ServeFile.
func (s *Server) serveStaticFile(w http.ResponseWriter, r *http.Request, full string, info os.FileInfo) {
	ext := strings.ToLower(filepath.Ext(full))
	compressible := ext == ".js" || ext == ".css" || ext == ".html" || ext == ".svg" || ext == ".webmanifest" || ext == ".json"
	if r.Method != http.MethodGet || info.Size() < 1024 || !compressible || !acceptsGzip(r) || r.Header.Get("Range") != "" {
		http.ServeFile(w, r, full)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		http.ServeFile(w, r, full)
		return
	}
	defer f.Close()
	if ct := mime.TypeByExtension(ext); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Add("Vary", "Accept-Encoding")
	gz := gzip.NewWriter(w)
	if _, err := io.Copy(gz, f); err != nil {
		s.log.Warn("static gzip write failed", "error", logging.RedactAny(err), "path", r.URL.Path)
	}
	_ = gz.Close()
}

func acceptsGzip(r *http.Request) bool {
	// An explicit gzip entry wins over "*"; q=0 refuses that encoding.
	starOK := false
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		pieces := strings.Split(part, ";")
		token := strings.ToLower(strings.TrimSpace(pieces[0]))
		if token != "gzip" && token != "*" {
			continue
		}
		accepted := true
		for _, p := range pieces[1:] {
			kv := strings.SplitN(strings.TrimSpace(p), "=", 2)
			if len(kv) == 2 && strings.TrimSpace(kv[0]) == "q" {
				if q, err := strconv.ParseFloat(strings.TrimSpace(kv[1]), 64); err == nil && q <= 0 {
					accepted = false
				}
			}
		}
		if token == "gzip" {
			return accepted
		}
		starOK = accepted
	}
	return starOK
}
