package api

import (
	"context"
	"crypto/subtle"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"akashi/backend/internal/auth"
	"akashi/backend/internal/httpx"
	"akashi/backend/internal/logging"
	"akashi/backend/internal/store"
)

// metricsRegistry holds low-cardinality HTTP metrics: labels are the
// matched route pattern (never raw paths with ids) and a status class,
// so cardinality stays bounded regardless of request volume.
type metricsRegistry struct {
	mu        sync.Mutex
	requests  map[string]int64 // route\x00statusClass -> count
	conflicts map[string]int64 // route -> 409 count (optimistic-concurrency proxy)
	durations map[string]*routeDuration
	inflight  atomic.Int64
	startedAt time.Time
}

type routeDuration struct {
	count int64
	sum   time.Duration
}

func newMetricsRegistry() *metricsRegistry {
	return &metricsRegistry{
		requests:  map[string]int64{},
		conflicts: map[string]int64{},
		durations: map[string]*routeDuration{},
		startedAt: time.Now(),
	}
}

func metricsRouteLabel(r *http.Request) string {
	if r.Pattern != "" {
		return r.Pattern
	}
	if strings.HasPrefix(r.URL.Path, "/api/v1/") {
		return "api_unmatched"
	}
	if strings.HasPrefix(r.URL.Path, "/auth/v1/") {
		return "auth_unmatched"
	}
	return "static_other"
}

func (m *metricsRegistry) record(route string, status int, d time.Duration) {
	class := fmt.Sprintf("%dxx", status/100)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.requests[route+"\x00"+class]++
	if status == http.StatusConflict {
		m.conflicts[route]++
	}
	rd, ok := m.durations[route]
	if !ok {
		rd = &routeDuration{}
		m.durations[route] = rd
	}
	rd.count++
	rd.sum += d
}

func escapeLabel(v string) string {
	r := strings.NewReplacer("\\", "\\\\", "\"", "\\\"", "\n", "\\n")
	return r.Replace(v)
}

// handleMetrics serves Prometheus text format. Protection (section 21.2):
//   - METRICS_TOKEN set: X-Metrics-Token or Authorization: Bearer <token>
//     (constant-time compare) — for external scrapers without a user JWT.
//   - METRICS_TOKEN unset: a valid owner JWT (AKASHI_OWNER_EMAIL). Other
//     authenticated users get 403 and the attempt is audit-logged.
func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	if s.cfg != nil && s.cfg.MetricsToken != "" {
		presented := r.Header.Get("X-Metrics-Token")
		if presented == "" {
			presented = auth.BearerToken(r)
		}
		if subtle.ConstantTimeCompare([]byte(presented), []byte(s.cfg.MetricsToken)) != 1 {
			s.log.Warn("security.metrics_denied", "event", "metrics.access", "outcome", "denied", "client_ip", clientIP(r))
			httpx.WriteError(w, r, httpx.Unauthorized("invalid metrics token"))
			return
		}
		s.writeMetrics(w, r)
		return
	}
	s.protect(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.cfg == nil || s.cfg.OwnerEmail == "" || !strings.EqualFold(emailFromCtx(r), s.cfg.OwnerEmail) {
			s.auditEvent(r.Context(), userID(r), subject(r), nil, "metrics.access", "", "denied")
			httpx.WriteError(w, r, &httpx.APIError{Status: 403, Code: "forbidden", Message: "metrics are restricted to the owner account"})
			return
		}
		s.writeMetrics(w, r)
	})).ServeHTTP(w, r)
}

func emailFromCtx(r *http.Request) string {
	v, _ := r.Context().Value(ctxEmail).(string)
	return v
}

func (s *Server) writeMetrics(w http.ResponseWriter, r *http.Request) {
	m := s.metrics
	var b strings.Builder
	line := func(name, help, typ, lbls string, v int64) {
		if help != "" {
			fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s %s\n", name, help, name, typ)
		}
		if lbls != "" {
			fmt.Fprintf(&b, "%s{%s} %d\n", name, lbls, v)
		} else {
			fmt.Fprintf(&b, "%s %d\n", name, v)
		}
	}
	lineF := func(name, help, typ, lbls string, v float64) {
		if help != "" {
			fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s %s\n", name, help, name, typ)
		}
		f := strconv.FormatFloat(v, 'f', -1, 64)
		if lbls != "" {
			fmt.Fprintf(&b, "%s{%s} %s\n", name, lbls, f)
		} else {
			fmt.Fprintf(&b, "%s %s\n", name, f)
		}
	}

	m.mu.Lock()
	type reqRow struct {
		route, class string
		count        int64
	}
	rows := make([]reqRow, 0, len(m.requests))
	var errorsTotal int64
	for k, v := range m.requests {
		parts := strings.SplitN(k, "\x00", 2)
		rows = append(rows, reqRow{parts[0], parts[1], v})
		if parts[1] == "5xx" {
			errorsTotal += v
		}
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].route == rows[j].route {
			return rows[i].class < rows[j].class
		}
		return rows[i].route < rows[j].route
	})
	conflicts := make(map[string]int64, len(m.conflicts))
	for k, v := range m.conflicts {
		conflicts[k] = v
	}
	type durRow struct {
		route string
		count int64
		sum   time.Duration
	}
	durs := make([]durRow, 0, len(m.durations))
	for k, v := range m.durations {
		durs = append(durs, durRow{k, v.count, v.sum})
	}
	m.mu.Unlock()
	sort.Slice(durs, func(i, j int) bool { return durs[i].route < durs[j].route })

	first := true
	for _, row := range rows {
		h := ""
		if first {
			h = "Total HTTP requests by route pattern and status class."
			first = false
		}
		line("akashi_http_requests_total", h, "counter",
			fmt.Sprintf("route=\"%s\",status=\"%s\"", escapeLabel(row.route), row.class), row.count)
	}
	first = true
	for _, d := range durs {
		h := ""
		if first {
			h = "HTTP request duration seconds by route pattern."
			first = false
		}
		lineF("akashi_http_request_duration_seconds_sum", h, "summary",
			fmt.Sprintf("route=\"%s\"", escapeLabel(d.route)), d.sum.Seconds())
		line("akashi_http_request_duration_seconds_count", "", "summary",
			fmt.Sprintf("route=\"%s\"", escapeLabel(d.route)), d.count)
	}
	line("akashi_http_errors_total", "HTTP 5xx responses by route pattern.", "counter", "", errorsTotal)
	first = true
	routes := make([]string, 0, len(conflicts))
	for rt := range conflicts {
		routes = append(routes, rt)
	}
	sort.Strings(routes)
	for _, rt := range routes {
		h := ""
		if first {
			h = "HTTP 409 responses by route pattern (optimistic-concurrency conflicts and idempotency rejections)."
			first = false
		}
		line("akashi_http_conflict_responses_total", h, "counter",
			fmt.Sprintf("route=\"%s\"", escapeLabel(rt)), conflicts[rt])
	}
	line("akashi_http_requests_in_flight", "HTTP requests currently being handled.", "gauge", "", m.inflight.Load())
	lineF("akashi_process_uptime_seconds", "Seconds since the API process started.", "gauge", "", time.Since(m.startedAt).Seconds())

	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	line("akashi_go_memstats_alloc_bytes", "Go heap bytes currently allocated.", "gauge", "", int64(ms.Alloc))
	line("akashi_go_goroutines", "Go goroutines currently running (WP12 PERF-10 steady-state signal).", "gauge", "", int64(runtime.NumGoroutine()))

	if s.pool != nil {
		st := s.pool.Stat()
		line("akashi_db_pool_total_conn", "PostgreSQL pool total connections.", "gauge", "", int64(st.TotalConns()))
		line("akashi_db_pool_idle_conn", "PostgreSQL pool idle connections.", "gauge", "", int64(st.IdleConns()))
		line("akashi_db_pool_acquire_count_total", "PostgreSQL pool acquisitions since start.", "counter", "", st.AcquireCount())
		line("akashi_db_pool_constructing_conn", "PostgreSQL pool connections under construction.", "gauge", "", int64(st.ConstructingConns()))
	}

	// Outbox backlog is only queryable under RLS with an authenticated
	// owner identity; the token path omits these two series.
	if s.pool != nil && userID(r) != "" {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if tx, err := store.BeginTx(ctx, s.pool, userID(r), subject(r), s.cfg.AuthIssuer); err == nil {
			var pending int64
			var oldestAge float64
			err := tx.QueryRow(ctx, `
				SELECT COUNT(*), COALESCE(EXTRACT(EPOCH FROM (now() - MIN(created_at))), 0)
				FROM outbox WHERE state IN ('pending','processing')`).Scan(&pending, &oldestAge)
			_ = tx.Rollback(ctx)
			if err == nil {
				line("akashi_outbox_pending", "Outbox rows pending or processing in the caller's workspaces.", "gauge",
					`scope="owner_workspaces"`, pending)
				lineF("akashi_outbox_oldest_pending_age_seconds", "Age in seconds of the oldest pending outbox row in the caller's workspaces.",
					"gauge", `scope="owner_workspaces"`, oldestAge)
			}
		}
	}

	// Backup freshness: scripts/backup.mjs writes <BACKUP_DIR>/.last-success.
	if s.cfg != nil && s.cfg.BackupDir != "" {
		if data, err := os.ReadFile(filepath.Join(s.cfg.BackupDir, ".last-success")); err == nil {
			if epoch, err := strconv.ParseInt(strings.TrimSpace(string(data)), 10, 64); err == nil && epoch > 0 {
				lineF("akashi_backup_age_seconds", "Seconds since the last successful backup (BACKUP_DIR/.last-success).",
					"gauge", "", float64(time.Now().Unix()-epoch))
			}
		}
	}

	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(b.String()))
}

// auditEvent inserts one audit_events row in its own RLS-bound
// transaction. Best-effort: failures are logged (redacted) and never
// fail the request. Rows carry actor/workspace/action/target/result
// only — never content — per section 21.2.
func (s *Server) auditEvent(ctx context.Context, uid, subj string, wsID *string, action, target, result string) {
	if s.pool == nil || uid == "" {
		return
	}
	tx, err := store.BeginTx(ctx, s.pool, uid, subj, s.cfg.AuthIssuer)
	if err != nil {
		s.log.Warn("audit insert failed", "action", action, "error", logging.RedactAny(err))
		return
	}
	defer tx.Rollback(ctx)
	var targetVal, wsVal any
	if target != "" {
		targetVal = target
	}
	if wsID != nil && *wsID != "" {
		wsVal = *wsID
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO audit_events (user_id, workspace_id, action, target, result) VALUES ($1,$2,$3,$4,$5)`,
		uid, wsVal, action, targetVal, result); err != nil {
		s.log.Warn("audit insert failed", "action", action, "error", logging.RedactAny(err))
		return
	}
	if err := tx.Commit(ctx); err != nil {
		s.log.Warn("audit commit failed", "action", action, "error", logging.RedactAny(err))
	}
}
