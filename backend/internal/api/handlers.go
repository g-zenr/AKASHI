package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/registry"
	"akashi/backend/internal/store"
)

// readBodyMap reads a JSON object body (already size-limited by middleware).
func readBodyMap(r *http.Request) (map[string]json.RawMessage, error) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return nil, &httpx.APIError{Status: 413, Code: "payload_too_large", Message: "request body too large"}
		}
		return nil, httpx.Validation("invalid request body", nil)
	}
	if len(strings.TrimSpace(string(body))) == 0 {
		return map[string]json.RawMessage{}, nil
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(body, &m); err != nil || m == nil {
		return nil, httpx.Validation("body must be a JSON object", nil)
	}
	return m, nil
}

func bodyString(m map[string]json.RawMessage, key string) (string, bool, error) {
	raw, ok := m[key]
	if !ok {
		return "", false, nil
	}
	if string(raw) == "null" {
		return "", true, nil
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return "", true, httpx.Validation("invalid field", map[string]string{key: "must be a string"})
	}
	return s, true, nil
}

// extractVersion reads version from body, then X-Version header, then ?version=.
func extractVersion(r *http.Request, m map[string]json.RawMessage) *int {
	if raw, ok := m["version"]; ok && string(raw) != "null" {
		var n int
		if json.Unmarshal(raw, &n) == nil {
			return &n
		}
	}
	if h := r.Header.Get("X-Version"); h != "" {
		if n, err := strconv.Atoi(h); err == nil {
			return &n
		}
	}
	if q := r.URL.Query().Get("version"); q != "" {
		if n, err := strconv.Atoi(q); err == nil {
			return &n
		}
	}
	return nil
}

func mutationID(r *http.Request, m map[string]json.RawMessage) string {
	if h := r.Header.Get("Idempotency-Key"); h != "" && len(h) <= 200 {
		return h
	}
	if raw, ok := m["mutationId"]; ok {
		var s string
		if json.Unmarshal(raw, &s) == nil && s != "" && len(s) <= 200 {
			return s
		}
	}
	return store.NewUUID()
}

// requireWorkspaceTx verifies the workspace is visible to the caller (RLS).
// Returns timezone/currency/owner/role and the open transaction.
func (s *Server) workspaceTx(r *http.Request, wsID string) (pgx.Tx, *workspaceRow, error) {
	if !validUUID(wsID) {
		return nil, nil, httpx.NotFound("workspace not found")
	}
	tx, err := s.beginTx(r)
	if err != nil {
		return nil, nil, err
	}
	var ws workspaceRow
	err = tx.QueryRow(r.Context(), `
		SELECT w.id::text, w.owner_id::text, w.name, w.kind, w.timezone, w.currency, w.change_seq, w.created_at, w.archived_at,
		       COALESCE((SELECT m.role FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=$2),'')
		FROM workspaces w WHERE w.id=$1`, wsID, userID(r)).
		Scan(&ws.ID, &ws.OwnerID, &ws.Name, &ws.Kind, &ws.Timezone, &ws.Currency, &ws.ChangeSeq, &ws.CreatedAt, &ws.ArchivedAt, &ws.Role)
	if err != nil {
		tx.Rollback(r.Context())
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil, httpx.NotFound("workspace not found")
		}
		return nil, nil, err
	}
	return tx, &ws, nil
}

type workspaceRow struct {
	ID         string
	OwnerID    string
	Name       string
	Kind       string
	Timezone   string
	Currency   string
	ChangeSeq  int64
	CreatedAt  any
	ArchivedAt any
	Role       string
}

func (ws *workspaceRow) JSON() map[string]any {
	m := map[string]any{
		"id": ws.ID, "ownerId": ws.OwnerID, "name": ws.Name, "kind": ws.Kind,
		"timezone": ws.Timezone, "currency": ws.Currency, "changeSeq": ws.ChangeSeq,
	}
	if ws.CreatedAt != nil {
		m["createdAt"] = ws.CreatedAt
	}
	if ws.ArchivedAt == nil {
		m["archivedAt"] = nil
	} else {
		m["archivedAt"] = ws.ArchivedAt
	}
	if ws.Role != "" {
		m["role"] = ws.Role
	}
	return m
}

func (s *Server) handleGetMe(w http.ResponseWriter, r *http.Request) {
	tx, err := s.beginTx(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	var email string
	var createdAt any
	err = tx.QueryRow(r.Context(), `SELECT email, created_at FROM users WHERE id=$1`, userID(r)).Scan(&email, &createdAt)
	if err != nil {
		httpx.WriteError(w, r, httpx.NotFound("user not found"))
		return
	}
	var theme, locale string
	var defWS *string
	err = tx.QueryRow(r.Context(),
		`SELECT theme, locale, default_workspace_id::text FROM user_settings WHERE user_id=$1`, userID(r)).
		Scan(&theme, &locale, &defWS)
	if err != nil {
		theme, locale = "dark", "en"
	}
	httpx.WriteJSON(w, r, 200, map[string]any{
		"id": userID(r), "email": email, "createdAt": createdAt,
		"settings": map[string]any{"theme": theme, "locale": locale, "defaultWorkspaceId": defWS},
	})
}

func (s *Server) handlePatchMe(w http.ResponseWriter, r *http.Request) {
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	fields := map[string]string{}
	for k := range m {
		switch k {
		case "theme", "locale", "defaultWorkspaceId":
		default:
			fields[k] = "unknown field"
		}
	}
	theme, hasTheme, _ := bodyString(m, "theme")
	locale, hasLocale, _ := bodyString(m, "locale")
	defWS, hasDefWS, _ := bodyString(m, "defaultWorkspaceId")
	if hasTheme && theme != "light" && theme != "dark" && theme != "system" {
		fields["theme"] = "must be light, dark or system"
	}
	if hasLocale && (len(locale) < 1 || len(locale) > 35 || strings.ContainsAny(locale, " \t\n")) {
		fields["locale"] = "invalid locale"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid settings", fields))
		return
	}
	tx, err := s.beginTx(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	if hasDefWS && defWS != "" {
		if !validUUID(defWS) {
			httpx.WriteError(w, r, httpx.Validation("invalid settings", map[string]string{"defaultWorkspaceId": "not found"}))
			return
		}
		var exists bool
		_ = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM workspaces WHERE id=$1)`, defWS).Scan(&exists)
		if !exists {
			httpx.WriteError(w, r, httpx.Validation("invalid settings", map[string]string{"defaultWorkspaceId": "not found"}))
			return
		}
	}
	// Upsert only supplied fields.
	if _, err := tx.Exec(r.Context(), `
		INSERT INTO user_settings (user_id, theme, locale, default_workspace_id)
		VALUES ($1, COALESCE(NULLIF($2,''),'dark'), COALESCE(NULLIF($3,''),'en'), NULLIF($4,'')::uuid)
		ON CONFLICT (user_id) DO UPDATE SET
		  theme = CASE WHEN $5 THEN EXCLUDED.theme ELSE user_settings.theme END,
		  locale = CASE WHEN $6 THEN EXCLUDED.locale ELSE user_settings.locale END,
		  default_workspace_id = CASE WHEN $7 THEN EXCLUDED.default_workspace_id ELSE user_settings.default_workspace_id END`,
		userID(r), theme, locale, defWS, hasTheme, hasLocale, hasDefWS); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	s.handleGetMe(w, r)
}

func (s *Server) handleListWorkspaces(w http.ResponseWriter, r *http.Request) {
	tx, err := s.beginTx(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	rows, err := tx.Query(r.Context(), `
		SELECT w.id::text, w.owner_id::text, w.name, w.kind, w.timezone, w.currency, w.change_seq, w.created_at, w.archived_at, m.role
		FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=$1
		WHERE w.archived_at IS NULL
		ORDER BY w.created_at, w.id`, userID(r))
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var ws workspaceRow
		if err := rows.Scan(&ws.ID, &ws.OwnerID, &ws.Name, &ws.Kind, &ws.Timezone, &ws.Currency, &ws.ChangeSeq, &ws.CreatedAt, &ws.ArchivedAt, &ws.Role); err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		out = append(out, ws.JSON())
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"workspaces": out})
}

func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request) {
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	name, _, _ := bodyString(m, "name")
	kind, hasKind, _ := bodyString(m, "kind")
	tz, hasTZ, _ := bodyString(m, "timezone")
	currency, hasCur, _ := bodyString(m, "currency")
	fields := map[string]string{}
	for k := range m {
		switch k {
		case "name", "kind", "timezone", "currency":
		default:
			fields[k] = "unknown field"
		}
	}
	if strings.TrimSpace(name) == "" || len(name) > 200 {
		fields["name"] = "required, <= 200 chars"
	}
	if hasKind && kind != "personal" && kind != "work" && kind != "other" {
		fields["kind"] = "must be personal, work or other"
	}
	if hasTZ {
		if _, err := registry.ParseDate("2000-01-01"); err != nil {
			_ = err
		}
		if !validTimezone(tz) {
			fields["timezone"] = "must be an IANA timezone"
		}
	}
	if hasCur && !registry.ValidCurrency(currency) {
		fields["currency"] = "must be a 3-letter uppercase code"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid workspace", fields))
		return
	}
	if !hasKind {
		kind = "personal"
	}
	if !hasTZ {
		tz = "Asia/Manila"
	}
	if !hasCur {
		currency = "PHP"
	}
	tx, err := s.beginTx(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	wsID := store.NewUUID()
	var createdAt, archivedAt any
	err = tx.QueryRow(r.Context(),
		`INSERT INTO workspaces (id, owner_id, name, kind, timezone, currency)
		 VALUES ($1,$2,$3,$4,$5,$6)
		 RETURNING created_at, archived_at`,
		wsID, userID(r), strings.TrimSpace(name), kind, tz, currency).Scan(&createdAt, &archivedAt)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if _, err := tx.Exec(r.Context(),
		`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner')`, wsID, userID(r)); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	// First workspace becomes the default when none is set.
	if _, err := tx.Exec(r.Context(), `
		INSERT INTO user_settings (user_id, default_workspace_id) VALUES ($1,$2)
		ON CONFLICT (user_id) DO UPDATE SET default_workspace_id = COALESCE(user_settings.default_workspace_id, $2)`,
		userID(r), wsID); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	ws := workspaceRow{ID: wsID, OwnerID: userID(r), Name: strings.TrimSpace(name), Kind: kind,
		Timezone: tz, Currency: currency, ChangeSeq: 0, CreatedAt: createdAt, ArchivedAt: nil, Role: "owner"}
	httpx.WriteJSON(w, r, 201, ws.JSON())
}

func validTimezone(s string) bool {
	if s == "" || len(s) > 64 {
		return false
	}
	_, err := loadLocation(s)
	return err == nil
}

func (s *Server) handlePatchWorkspace(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	if ws.Role != "owner" {
		httpx.WriteError(w, r, httpx.Forbidden("only the workspace owner can update it"))
		return
	}
	fields := map[string]string{}
	for k := range m {
		switch k {
		case "name", "kind", "timezone", "currency", "archived":
		default:
			fields[k] = "unknown field"
		}
	}
	name, hasName, _ := bodyString(m, "name")
	kind, hasKind, _ := bodyString(m, "kind")
	tz, hasTZ, _ := bodyString(m, "timezone")
	currency, hasCur, _ := bodyString(m, "currency")
	archived := false
	hasArch := false
	if raw, ok := m["archived"]; ok {
		hasArch = true
		_ = json.Unmarshal(raw, &archived)
	}
	if hasName && (strings.TrimSpace(name) == "" || len(name) > 200) {
		fields["name"] = "must be 1-200 chars"
	}
	if hasKind && kind != "personal" && kind != "work" && kind != "other" {
		fields["kind"] = "must be personal, work or other"
	}
	if hasTZ && !validTimezone(tz) {
		fields["timezone"] = "must be an IANA timezone"
	}
	if hasCur && !registry.ValidCurrency(currency) {
		fields["currency"] = "must be a 3-letter uppercase code"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid workspace", fields))
		return
	}
	if _, err := tx.Exec(r.Context(), `
		UPDATE workspaces SET
		  name = CASE WHEN $3 THEN $4 ELSE name END,
		  kind = CASE WHEN $5 THEN $6 ELSE kind END,
		  timezone = CASE WHEN $7 THEN $8 ELSE timezone END,
		  currency = CASE WHEN $9 THEN $10 ELSE currency END,
		  archived_at = CASE WHEN $11 THEN (CASE WHEN $12 THEN now() ELSE NULL END) ELSE archived_at END
		WHERE id=$1 AND owner_id=$2`,
		wsID, userID(r), hasName, strings.TrimSpace(name), hasKind, kind, hasTZ, tz, hasCur, currency, hasArch, archived); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	// re-read for the response
	tx2, ws2, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx2.Rollback(r.Context())
	httpx.WriteJSON(w, r, 200, ws2.JSON())
}

func parseBoolParam(v string) (bool, bool) {
	switch strings.ToLower(v) {
	case "true", "1":
		return true, true
	case "false", "0":
		return false, true
	default:
		return false, false
	}
}

func parseLimit(r *http.Request) (int, error) {
	q := r.URL.Query().Get("limit")
	if q == "" {
		return 50, nil
	}
	n, err := strconv.Atoi(q)
	if err != nil || n < 1 {
		return 0, httpx.Validation("invalid limit", map[string]string{"limit": "must be a positive integer"})
	}
	if n > 100 {
		n = 100
	}
	return n, nil
}

func loadLocation(name string) (any, error) {
	// indirect via registry helper avoided to keep api lean; use time pkg in tz.go
	return parseLocation(name)
}
