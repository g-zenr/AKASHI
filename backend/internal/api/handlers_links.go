package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/registry"
	"akashi/backend/internal/store"
)

// bumpWorkspaceSeq serializes link writes on the workspace row (and bumps
// change_seq) via the same SECURITY DEFINER function Apply uses, so the
// depends_on cycle check and the insert/delete cannot interleave with a
// concurrent writer.
func bumpWorkspaceSeq(ctx context.Context, tx pgx.Tx, wsID string) error {
	var seq *int64
	return tx.QueryRow(ctx, `SELECT app_bump_change_seq($1)`, wsID).Scan(&seq)
}

type linkCursor struct {
	CreatedAt string `json:"c"`
	ID        string `json:"id"`
}

func encodeLinkCursor(c linkCursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeLinkCursor(s string) (*linkCursor, error) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	var c linkCursor
	if err := json.Unmarshal(b, &c); err != nil || !validUUID(c.ID) || c.CreatedAt == "" {
		return nil, fmt.Errorf("invalid cursor")
	}
	return &c, nil
}

func linkCursorOf(l *linkRow) linkCursor {
	created := ""
	switch v := l.CreatedAt.(type) {
	case time.Time:
		created = v.UTC().Format(time.RFC3339Nano)
	default:
		created = fmt.Sprint(v)
	}
	return linkCursor{CreatedAt: created, ID: l.ID}
}

var validRelations = map[string]bool{
	"related": true, "references": true, "depends_on": true, "supersedes": true, "attachment": true,
}

type linkRow struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	SourceID    string  `json:"sourceId"`
	TargetID    string  `json:"targetId"`
	Relation    string  `json:"relation"`
	Label       *string `json:"label"`
	CreatedAt   any     `json:"createdAt"`
}

func scanLink(row interface {
	Scan(...any) error
}) (*linkRow, error) {
	var l linkRow
	var created any
	err := row.Scan(&l.ID, &l.WorkspaceID, &l.SourceID, &l.TargetID, &l.Relation, &l.Label, &created)
	if err != nil {
		return nil, err
	}
	l.CreatedAt = created
	return &l, nil
}

const linkColumns = `id::text, workspace_id::text, source_id::text, target_id::text, relation, label, created_at`

func (s *Server) handleCreateLink(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	sourceID, _, _ := bodyString(m, "sourceId")
	targetID, _, _ := bodyString(m, "targetId")
	relation, _, _ := bodyString(m, "relation")
	label, hasLabel, _ := bodyString(m, "label")
	fields := map[string]string{}
	for k := range m {
		switch k {
		case "sourceId", "targetId", "relation", "label":
		default:
			fields[k] = "unknown field"
		}
	}
	if !validUUID(sourceID) {
		fields["sourceId"] = "must be a uuid"
	}
	if !validUUID(targetID) {
		fields["targetId"] = "must be a uuid"
	}
	if !validRelations[relation] {
		fields["relation"] = "must be related, references, depends_on, supersedes or attachment"
	}
	if hasLabel && label != "" && len(label) > 200 {
		fields["label"] = "must be <= 200 chars"
	}
	if sourceID == targetID && sourceID != "" {
		fields["targetId"] = "source and target must differ"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid link", fields))
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	if err := bumpWorkspaceSeq(r.Context(), tx, wsID); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	// Both endpoints must exist (non-deleted) in this workspace.
	for _, pair := range []struct{ id, key string }{{sourceID, "sourceId"}, {targetID, "targetId"}} {
		var exists bool
		_ = tx.QueryRow(r.Context(),
			`SELECT EXISTS(SELECT 1 FROM items WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL)`,
			wsID, pair.id).Scan(&exists)
		if !exists {
			httpx.WriteError(w, r, httpx.Validation("invalid link", map[string]string{pair.key: "item not found in this workspace"}))
			return
		}
	}
	if relation == "depends_on" {
		var cyclic bool
		// Would target (transitively) depend on source?
		err := tx.QueryRow(r.Context(), `
			WITH RECURSIVE reach(id) AS (
			  SELECT target_id FROM links WHERE workspace_id=$1 AND relation='depends_on' AND source_id=$2
			  UNION
			  SELECT l.target_id FROM links l JOIN reach r ON l.source_id=r.id
			  WHERE l.workspace_id=$1 AND l.relation='depends_on'
			) SELECT EXISTS(SELECT 1 FROM reach WHERE id=$3)`, wsID, targetID, sourceID).Scan(&cyclic)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		if cyclic {
			httpx.WriteError(w, r, &httpx.APIError{Status: 422, Code: "dependency_cycle", Message: "dependency cycle detected",
				Fields: map[string]string{"relation": "would create a dependency cycle"}})
			return
		}
	}
	var labelPtr *string
	if hasLabel && label != "" {
		labelPtr = &label
	}
	l, err := scanLink(tx.QueryRow(r.Context(),
		`INSERT INTO links (workspace_id, source_id, target_id, relation, label) VALUES ($1,$2,$3,$4,$5) RETURNING `+linkColumns,
		wsID, sourceID, targetID, relation, labelPtr))
	if err != nil {
		httpx.WriteError(w, r, store.MapDBErr(err))
		return
	}
	srcType := ""
	_ = tx.QueryRow(r.Context(), `SELECT type FROM items WHERE workspace_id=$1 AND id=$2`, wsID, sourceID).Scan(&srcType)
	if srcType != "" {
		_, _ = tx.Exec(r.Context(),
			`INSERT INTO activity (workspace_id, actor_id, action, item_id, item_type) VALUES ($1,$2,'link.create',$3,$4)`,
			wsID, userID(r), sourceID, srcType)
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, r, store.MapDBErr(err))
		return
	}
	httpx.WriteJSON(w, r, 201, l)
}

func (s *Server) handleListLinks(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	q := r.URL.Query()
	args := []any{wsID}
	where := []string{"workspace_id=$1"}
	add := func(cond string, v any) {
		args = append(args, v)
		where = append(where, cond+func() string { return "" }())
		_ = v
	}
	_ = add
	filter := func(param, col string) error {
		v := q.Get(param)
		if v == "" {
			return nil
		}
		if param == "relation" {
			if !validRelations[v] {
				return httpx.Validation("invalid relation", map[string]string{"relation": "unsupported relation"})
			}
		} else if !validUUID(v) {
			return httpx.Validation("invalid filter", map[string]string{param: "must be a uuid"})
		}
		args = append(args, v)
		where = append(where, col+"=$"+itoa(len(args)))
		return nil
	}
	if err := filter("sourceId", "source_id::text"); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := filter("targetId", "target_id::text"); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := filter("relation", "relation"); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if cs := q.Get("cursor"); cs != "" {
		cur, derr := decodeLinkCursor(cs)
		if derr != nil {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		args = append(args, cur.CreatedAt, cur.ID)
		where = append(where, fmt.Sprintf("(created_at, id::text) > ($%d::timestamptz, $%d)", len(args)-1, len(args)))
	}
	args = append(args, limit+1)
	rows, err := tx.Query(r.Context(),
		`SELECT `+linkColumns+` FROM links WHERE `+strings.Join(where, " AND ")+` ORDER BY created_at, id LIMIT $`+itoa(len(args)), args...)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer rows.Close()
	out := []*linkRow{}
	for rows.Next() {
		l, err := scanLink(rows)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		out = append(out, l)
	}
	var nextCursor *string
	if len(out) > limit {
		out = out[:limit]
		enc := encodeLinkCursor(linkCursorOf(out[len(out)-1]))
		nextCursor = &enc
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"links": out, "nextCursor": nextCursor})
}

func (s *Server) handleDeleteLink(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("link not found"))
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	if err := bumpWorkspaceSeq(r.Context(), tx, wsID); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	ct, err := tx.Exec(r.Context(), `DELETE FROM links WHERE workspace_id=$1 AND id=$2`, wsID, id)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if ct.RowsAffected() == 0 {
		httpx.WriteError(w, r, httpx.NotFound("link not found"))
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	w.WriteHeader(204)
}

func (s *Server) handleItemLinks(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	var exists bool
	_ = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM items WHERE workspace_id=$1 AND id=$2)`, wsID, id).Scan(&exists)
	if !exists {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	q := r.URL.Query()
	collect := func(cond, cursorParam string) ([]*linkRow, *string, error) {
		args := []any{wsID, id}
		where := "workspace_id=$1 AND " + cond
		if cs := q.Get(cursorParam); cs != "" {
			cur, derr := decodeLinkCursor(cs)
			if derr != nil {
				return nil, nil, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"})
			}
			args = append(args, cur.CreatedAt, cur.ID)
			where += fmt.Sprintf(" AND (created_at, id::text) > ($%d::timestamptz, $%d)", len(args)-1, len(args))
		}
		args = append(args, limit+1)
		rows, err := tx.Query(r.Context(),
			`SELECT `+linkColumns+` FROM links WHERE `+where+` ORDER BY created_at, id LIMIT $`+itoa(len(args)), args...)
		if err != nil {
			return nil, nil, err
		}
		defer rows.Close()
		out := []*linkRow{}
		for rows.Next() {
			l, err := scanLink(rows)
			if err != nil {
				return nil, nil, err
			}
			out = append(out, l)
		}
		if err := rows.Err(); err != nil {
			return nil, nil, err
		}
		var next *string
		if len(out) > limit {
			out = out[:limit]
			enc := encodeLinkCursor(linkCursorOf(out[len(out)-1]))
			next = &enc
		}
		return out, next, nil
	}
	outgoing, outgoingCursor, err := collect("source_id=$2", "outgoingCursor")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	incoming, incomingCursor, err := collect("target_id=$2", "incomingCursor")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, 200, map[string]any{
		"outgoing": outgoing, "incoming": incoming,
		"outgoingNextCursor": outgoingCursor, "incomingNextCursor": incomingCursor,
	})
}

func (s *Server) handleListTags(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	args := []any{wsID}
	where := "t.workspace_id=$1"
	if cs := r.URL.Query().Get("cursor"); cs != "" {
		raw, derr := base64.RawURLEncoding.DecodeString(cs)
		if derr != nil {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		var cur struct {
			Normalized string `json:"n"`
		}
		if json.Unmarshal(raw, &cur) != nil || cur.Normalized == "" {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		args = append(args, cur.Normalized)
		where += fmt.Sprintf(" AND t.normalized > $%d", len(args))
	}
	args = append(args, limit+1)
	rows, err := tx.Query(r.Context(), `
		SELECT t.id::text, t.name, t.normalized, COUNT(it.item_id)
		FROM tags t LEFT JOIN item_tags it ON it.tag_id=t.id AND it.workspace_id=t.workspace_id
		WHERE `+where+`
		GROUP BY t.id, t.name, t.normalized
		ORDER BY t.normalized LIMIT $`+itoa(len(args)), args...)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer rows.Close()
	type tagOut struct {
		ID         string `json:"id"`
		Name       string `json:"name"`
		Normalized string `json:"normalized"`
		Count      int64  `json:"count"`
	}
	out := []tagOut{}
	for rows.Next() {
		var t tagOut
		if err := rows.Scan(&t.ID, &t.Name, &t.Normalized, &t.Count); err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		out = append(out, t)
	}
	var nextCursor *string
	if len(out) > limit {
		out = out[:limit]
		b, _ := json.Marshal(map[string]string{"n": out[len(out)-1].Normalized})
		enc := base64.RawURLEncoding.EncodeToString(b)
		nextCursor = &enc
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"tags": out, "nextCursor": nextCursor})
}

func (s *Server) handleListRevisions(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	var exists bool
	_ = tx.QueryRow(r.Context(),
		`SELECT EXISTS(SELECT 1 FROM items WHERE workspace_id=$1 AND id=$2 AND type='note')`, wsID, id).Scan(&exists)
	if !exists {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	args := []any{wsID, id}
	where := "workspace_id=$1 AND item_id=$2"
	if cs := r.URL.Query().Get("cursor"); cs != "" {
		raw, derr := base64.RawURLEncoding.DecodeString(cs)
		if derr != nil {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		var cur struct {
			Version int `json:"v"`
		}
		if json.Unmarshal(raw, &cur) != nil || cur.Version <= 0 {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		args = append(args, cur.Version)
		where += fmt.Sprintf(" AND version < $%d", len(args))
	}
	args = append(args, limit+1)
	rows, err := tx.Query(r.Context(), `
		SELECT id::text, version, title, body, data::text, actor_id::text, created_at
		FROM revisions WHERE `+where+` ORDER BY version DESC LIMIT $`+itoa(len(args)), args...)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var revID, title, body, dataText string
		var version int
		var actor *string
		var created any
		if err := rows.Scan(&revID, &version, &title, &body, &dataText, &actor, &created); err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		var data json.RawMessage = json.RawMessage(dataText)
		out = append(out, map[string]any{
			"id": revID, "itemId": id, "version": version, "title": title,
			"body": body, "data": data, "actorId": actor, "createdAt": created,
		})
	}
	var nextCursor *string
	if len(out) > limit {
		out = out[:limit]
		lastVersion, _ := out[len(out)-1]["version"].(int)
		b, _ := json.Marshal(map[string]int{"v": lastVersion})
		enc := base64.RawURLEncoding.EncodeToString(b)
		nextCursor = &enc
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"revisions": out, "nextCursor": nextCursor})
}

func (s *Server) handleRestoreRevision(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	revID := r.PathValue("rev")
	if !validUUID(id) || !validUUID(revID) {
		httpx.WriteError(w, r, httpx.NotFound("revision not found"))
		return
	}
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	version := extractVersion(r, m)
	// Read the target revision inside Apply's transaction is not possible,
	// so resolve its content first (RLS-scoped read), then Apply an update.
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	var title, body, dataText string
	err = tx.QueryRow(r.Context(),
		`SELECT title, body, data::text FROM revisions WHERE workspace_id=$1 AND item_id=$2 AND id=$3`,
		wsID, id, revID).Scan(&title, &body, &dataText)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.WriteError(w, r, httpx.NotFound("revision not found"))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	var curVersion int
	_ = tx.QueryRow(r.Context(),
		`SELECT version FROM items WHERE workspace_id=$1 AND id=$2 AND type='note'`, wsID, id).Scan(&curVersion)
	patch := map[string]any{"title": title, "body": body}
	var dataRaw json.RawMessage
	if json.Unmarshal([]byte(dataText), &dataRaw) == nil {
		patch["data"] = dataRaw
	}
	// Restore replaces data wholesale: encode via a synthetic patch where
	// data is the full object (Apply shallow-merges; to approximate replace
	// we then rely on revision snapshot. For correctness, first read live
	// data keys and null-out keys absent from the revision.)
	var liveDataText string
	_ = tx.QueryRow(r.Context(), `SELECT data::text FROM items WHERE workspace_id=$1 AND id=$2`, wsID, id).Scan(&liveDataText)
	var revData, liveData map[string]json.RawMessage
	_ = json.Unmarshal([]byte(dataText), &revData)
	_ = json.Unmarshal([]byte(liveDataText), &liveData)
	merged := map[string]json.RawMessage{}
	for k := range liveData {
		if _, ok := revData[k]; !ok {
			merged[k] = json.RawMessage("null")
		}
	}
	for k, v := range revData {
		merged[k] = v
	}
	if len(merged) > 0 {
		mb, _ := json.Marshal(merged)
		patch["data"] = json.RawMessage(mb)
	}
	patchB, _ := json.Marshal(patch)
	if version == nil {
		version = &curVersion
		if curVersion == 0 {
			version = nil
		}
	}
	mut := store.Mutation{
		MutationID:  mutationID(r, m),
		Op:          "update",
		Type:        "note",
		ID:          id,
		BaseVersion: version,
		Patch:       patchB,
	}
	result, replayed, err := store.Apply(r.Context(), s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, mut)
	if err != nil {
		s.writeHandlerError(w, r, err)
		return
	}
	if replayed {
		w.Header().Set("Idempotency-Replayed", "true")
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(200)
	_, _ = w.Write(result)
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b []byte
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	if neg {
		b = append([]byte{'-'}, b...)
	}
	return string(b)
}

var _ = registry.ByType
