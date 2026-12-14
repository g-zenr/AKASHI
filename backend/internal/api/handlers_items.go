package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/logging"
	"akashi/backend/internal/registry"
	"akashi/backend/internal/store"
)

func parseLocation(name string) (any, error) {
	return time.LoadLocation(name)
}

func resolveCollection(r *http.Request) (*registry.TypeDef, error) {
	c := r.PathValue("collection")
	if c == "" && strings.HasSuffix(r.URL.Path, "/documents") {
		c = "documents"
	}
	def, ok := registry.ByCollection(c)
	if !ok {
		return nil, httpx.NotFound("collection not found")
	}
	return def, nil
}

func (s *Server) handleCreateItem(w http.ResponseWriter, r *http.Request) {
	def, err := resolveCollection(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	wsID := r.PathValue("ws")
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	patch := map[string]json.RawMessage{}
	var itemID string
	for k, v := range m {
		switch k {
		case "id":
			var sID string
			if json.Unmarshal(v, &sID) == nil {
				itemID = sID
			}
		case "mutationId":
			// consumed by mutationID()
		default:
			patch[k] = v
		}
	}
	if itemID != "" && !validUUID(itemID) {
		httpx.WriteError(w, r, httpx.Validation("invalid item", map[string]string{"id": "must be a uuid"}))
		return
	}
	patchB, _ := json.Marshal(patch)
	mut := store.Mutation{
		MutationID: mutationID(r, m),
		Op:         "create",
		Type:       def.Type,
		ID:         itemID,
		Patch:      patchB,
	}
	result, replayed, err := store.Apply(r.Context(), s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, mut)
	if err != nil {
		s.writeHandlerError(w, r, err)
		return
	}
	status := 201
	if replayed {
		status = 200
		w.Header().Set("Idempotency-Replayed", "true")
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(result)
}

func (s *Server) writeHandlerError(w http.ResponseWriter, r *http.Request, err error) {
	var apiErr *httpx.APIError
	if errors.As(err, &apiErr) {
		httpx.WriteError(w, r, apiErr)
		return
	}
	s.log.Error("handler error", "error", logging.RedactAny(err), "path", r.URL.Path)
	httpx.WriteError(w, r, httpx.Internal())
}

func (s *Server) handlePatchItem(w http.ResponseWriter, r *http.Request) {
	def, err := resolveCollection(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	version := extractVersion(r, m)
	if version == nil {
		httpx.WriteError(w, r, httpx.Validation("version is required", map[string]string{"version": "required"}))
		return
	}
	patch := map[string]json.RawMessage{}
	for k, v := range m {
		if k == "version" || k == "mutationId" || k == "id" {
			continue
		}
		patch[k] = v
	}
	patchB, _ := json.Marshal(patch)
	mut := store.Mutation{
		MutationID:  mutationID(r, m),
		Op:          "update",
		Type:        def.Type,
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

func (s *Server) handleDeleteItem(w http.ResponseWriter, r *http.Request) {
	def, err := resolveCollection(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	version := extractVersion(r, m)
	if version == nil {
		httpx.WriteError(w, r, httpx.Validation("version is required", map[string]string{"version": "required"}))
		return
	}
	mut := store.Mutation{
		MutationID:  mutationID(r, m),
		Op:          "delete",
		Type:        def.Type,
		ID:          id,
		BaseVersion: version,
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

func (s *Server) handleRestoreItem(w http.ResponseWriter, r *http.Request) {
	s.itemSimpleOp(w, r, "restore")
}

func (s *Server) handlePurgeItem(w http.ResponseWriter, r *http.Request) {
	s.itemSimpleOp(w, r, "purge")
}

func (s *Server) handleComplete(w http.ResponseWriter, r *http.Request) {
	s.itemSimpleOp(w, r, "complete")
}

func (s *Server) handleReopen(w http.ResponseWriter, r *http.Request) {
	s.itemSimpleOp(w, r, "reopen")
}

// itemSimpleOp handles restore/purge/complete/reopen with optional version.
func (s *Server) itemSimpleOp(w http.ResponseWriter, r *http.Request, op string) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	typ := opType(op)
	if op == "complete" || op == "reopen" {
		typ = "task"
	} else {
		def, err := resolveCollection(r)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		typ = def.Type
	}
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	mut := store.Mutation{
		MutationID:  mutationID(r, m),
		Op:          op,
		Type:        typ,
		ID:          id,
		BaseVersion: extractVersion(r, m),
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

func opType(op string) string {
	switch op {
	case "restore":
		return ""
	default:
		return ""
	}
}

func (s *Server) handleConvert(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("item not found"))
		return
	}
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	target, present, _ := bodyString(m, "type")
	if !present || target == "" {
		httpx.WriteError(w, r, httpx.Validation("type is required", map[string]string{"type": "required"}))
		return
	}
	mut := store.Mutation{
		MutationID:  mutationID(r, m),
		Op:          "convert",
		Type:        "inbox",
		ID:          id,
		TargetType:  target,
		BaseVersion: extractVersion(r, m),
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

func (s *Server) handleGetItem(w http.ResponseWriter, r *http.Request) {
	def, err := resolveCollection(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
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
	trash := r.URL.Query().Get("trash") == "true"
	q := `SELECT ` + itemColumnsForAlias() + ` FROM items i WHERE i.workspace_id=$1 AND i.type=$2 AND i.id=$3`
	if !trash {
		q += ` AND i.deleted_at IS NULL`
	}
	it, err := store.ScanItemRow(tx.QueryRow(r.Context(), q, wsID, def.Type, id))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			httpx.WriteError(w, r, httpx.NotFound("item not found"))
			return
		}
		httpx.WriteError(w, r, err)
		return
	}
	if err := s.decorateGoalProgress(r.Context(), tx, wsID, []*store.Item{it}); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(200)
	_, _ = w.Write(it.JSON())
}

// decorateGoalProgress rewrites data.progress for goals that have
// milestones: progress is done/total milestones (achieved / all
// non-deleted, non-archived milestones) rounded to a whole percent.
// Goals without milestones keep their stored data.progress.
func (s *Server) decorateGoalProgress(ctx context.Context, tx pgx.Tx, wsID string, items []*store.Item) error {
	var goalIDs []string
	for _, it := range items {
		if it != nil && it.Type == "goal" {
			goalIDs = append(goalIDs, it.ID)
		}
	}
	if len(goalIDs) == 0 {
		return nil
	}
	rows, err := tx.Query(ctx, `
		SELECT parent_id::text, COUNT(*), COUNT(*) FILTER (WHERE status='achieved')
		FROM items WHERE workspace_id=$1 AND type='milestone'
		  AND parent_id::text = ANY($2) AND deleted_at IS NULL AND archived_at IS NULL
		GROUP BY parent_id`, wsID, goalIDs)
	if err != nil {
		return err
	}
	defer rows.Close()
	progress := map[string]int64{}
	for rows.Next() {
		var pid string
		var total, done int64
		if err := rows.Scan(&pid, &total, &done); err != nil {
			return err
		}
		if total > 0 {
			progress[pid] = int64(math.Round(float64(done) * 100 / float64(total)))
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, it := range items {
		if it == nil || it.Type != "goal" {
			continue
		}
		if p, ok := progress[it.ID]; ok {
			if it.Data == nil {
				it.Data = map[string]json.RawMessage{}
			}
			b, _ := json.Marshal(p)
			it.Data["progress"] = b
		}
	}
	return nil
}

// itemColumnsForAlias is kept in sync with store.itemColumns.
func itemColumnsForAlias() string {
	return `
  i.id::text, i.workspace_id::text, i.type, i.title, i.body, i.data::text, i.status, i.priority,
  i.project_id::text, i.parent_id::text,
  i.start_at, i.end_at,
  i.start_date::text, i.due_date::text,
  i.amount_minor, i.currency, i.position, i.pinned,
  i.completed_at, i.archived_at, i.deleted_at,
  i.version, i.change_seq, i.created_at, i.updated_at,
  COALESCE((SELECT array_agg(t.name ORDER BY t.normalized)
            FROM item_tags it JOIN tags t ON t.id = it.tag_id AND t.workspace_id = it.workspace_id
            WHERE it.workspace_id = i.workspace_id AND it.item_id = i.id), ARRAY[]::text[])`
}

type sortSpec struct {
	name      string
	expr      string
	cast      string
	direction string // ASC|DESC
	nullable  bool
}

var sortSpecs = map[string]sortSpec{
	"createdAt":  {"createdAt", "i.created_at", "timestamptz", "ASC", false},
	"-createdAt": {"-createdAt", "i.created_at", "timestamptz", "DESC", false},
	"updatedAt":  {"updatedAt", "i.updated_at", "timestamptz", "ASC", false},
	"-updatedAt": {"-updatedAt", "i.updated_at", "timestamptz", "DESC", false},
	"title":      {"title", "i.title", "text", "ASC", false},
	"-title":     {"-title", "i.title", "text", "DESC", false},
	"dueDate":    {"dueDate", "COALESCE(i.start_at, i.due_date::timestamptz, i.start_date::timestamptz)", "timestamptz", "ASC", true},
	"-dueDate":   {"-dueDate", "COALESCE(i.start_at, i.due_date::timestamptz, i.start_date::timestamptz)", "timestamptz", "DESC", true},
	"priority":   {"priority", "i.priority::bigint", "bigint", "ASC", false},
	"-priority":  {"-priority", "i.priority::bigint", "bigint", "DESC", false},
	"position":   {"position", "i.position", "double precision", "ASC", true},
	"-position":  {"-position", "i.position", "double precision", "DESC", true},
}

type listCursor struct {
	Sort string  `json:"s"`
	Key  *string `json:"k"`
	ID   string  `json:"id"`
}

func encodeCursor(c listCursor) string {
	b, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(b)
}

func decodeCursor(s string) (*listCursor, error) {
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return nil, err
	}
	var c listCursor
	if err := json.Unmarshal(b, &c); err != nil {
		return nil, err
	}
	return &c, nil
}

func (s *Server) handleListItems(w http.ResponseWriter, r *http.Request) {
	def, err := resolveCollection(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	wsID := r.PathValue("ws")
	q := r.URL.Query()
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	sortName := q.Get("sort")
	if sortName == "" {
		sortName = "-updatedAt"
	}
	spec, ok := sortSpecs[sortName]
	if !ok {
		httpx.WriteError(w, r, httpx.Validation("invalid sort", map[string]string{"sort": "unsupported sort"}))
		return
	}
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())

	args := []any{wsID, def.Type}
	where := []string{"i.workspace_id=$1", "i.type=$2"}
	nextArg := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}
	// trash / archived
	trashParam := q.Get("trash")
	trash := false
	if trashParam != "" {
		b, okB := parseBoolParam(trashParam)
		if !okB {
			httpx.WriteError(w, r, httpx.Validation("invalid trash", map[string]string{"trash": "must be true or false"}))
			return
		}
		trash = b
	}
	if trash {
		where = append(where, "i.deleted_at IS NOT NULL")
	} else {
		where = append(where, "i.deleted_at IS NULL")
	}
	if archParam := q.Get("archived"); archParam != "" {
		b, okB := parseBoolParam(archParam)
		if !okB {
			httpx.WriteError(w, r, httpx.Validation("invalid archived", map[string]string{"archived": "must be true or false"}))
			return
		}
		if b {
			where = append(where, "i.archived_at IS NOT NULL")
		} else {
			where = append(where, "i.archived_at IS NULL")
		}
	} else if !trash {
		where = append(where, "i.archived_at IS NULL")
	}
	if qv := strings.TrimSpace(q.Get("q")); qv != "" {
		where = append(where, fmt.Sprintf("i.search @@ plainto_tsquery('simple', %s)", nextArg(qv)))
	}
	if sv := q.Get("status"); sv != "" {
		parts := strings.Split(sv, ",")
		for _, p := range parts {
			p = strings.TrimSpace(p)
			if !def.ValidStatus(p) {
				httpx.WriteError(w, r, httpx.Validation("invalid status", map[string]string{"status": "invalid status for this collection"}))
				return
			}
		}
		where = append(where, fmt.Sprintf("i.status = ANY(%s)", nextArg(parts)))
	}
	refFilter := func(key, col string) bool {
		v := q.Get(key)
		if v == "" {
			return true
		}
		if v == "null" {
			where = append(where, fmt.Sprintf("i.%s IS NULL", col))
			return true
		}
		if !validUUID(v) {
			httpx.WriteError(w, r, httpx.Validation("invalid filter", map[string]string{key: "must be a uuid or null"}))
			return false
		}
		where = append(where, fmt.Sprintf("i.%s::text = %s", col, nextArg(v)))
		return true
	}
	if !refFilter("projectId", "project_id") || !refFilter("parentId", "parent_id") {
		return
	}
	if tv := q.Get("tag"); tv != "" {
		_, normalized := registry.NormalizeTagName(tv)
		where = append(where, fmt.Sprintf(`EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id=it.tag_id AND t.workspace_id=it.workspace_id
			WHERE it.workspace_id=i.workspace_id AND it.item_id=i.id AND t.normalized=%s)`, nextArg(normalized)))
	}
	if pv := q.Get("pinned"); pv != "" {
		b, okB := parseBoolParam(pv)
		if !okB {
			httpx.WriteError(w, r, httpx.Validation("invalid pinned", map[string]string{"pinned": "must be true or false"}))
			return
		}
		where = append(where, fmt.Sprintf("i.pinned=%s", nextArg(b)))
	}
	fromS, toS := q.Get("from"), q.Get("to")
	var fromDate, toDate string
	if fromS != "" {
		if _, err := registry.ParseDate(fromS); err != nil {
			httpx.WriteError(w, r, httpx.Validation("invalid from", map[string]string{"from": "must be YYYY-MM-DD"}))
			return
		}
		fromDate = fromS
	}
	if toS != "" {
		if _, err := registry.ParseDate(toS); err != nil {
			httpx.WriteError(w, r, httpx.Validation("invalid to", map[string]string{"to": "must be YYYY-MM-DD"}))
			return
		}
		toDate = toS
	}
	if fromDate != "" && toDate != "" && fromDate > toDate {
		httpx.WriteError(w, r, httpx.Validation("invalid range", map[string]string{"from": "must be <= to"}))
		return
	}
	if fromDate != "" || toDate != "" {
		var conds []string
		f := nextArg(nil)
		args[len(args)-1] = fromDate
		t := nextArg(nil)
		args[len(args)-1] = toDate
		tzArg := nextArg(ws.Timezone)
		between := func(expr string) string {
			if fromDate != "" && toDate != "" {
				return fmt.Sprintf("(%s >= %s::date AND %s <= %s::date)", expr, f, expr, t)
			} else if fromDate != "" {
				return fmt.Sprintf("%s >= %s::date", expr, f)
			}
			return fmt.Sprintf("%s <= %s::date", expr, t)
		}
		_ = tzArg
		conds = append(conds,
			between("i.due_date"),
			between("i.start_date"),
			between(fmt.Sprintf("(i.start_at AT TIME ZONE %s)::date", tzArg)),
		)
		where = append(where, "("+strings.Join(conds, " OR ")+")")
	}
	// Keyset cursor predicate.
	if curS := q.Get("cursor"); curS != "" {
		cur, err := decodeCursor(curS)
		if err != nil || cur.Sort != sortName || !validUUID(cur.ID) {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		if cur.Key == nil && spec.nullable {
			where = append(where, fmt.Sprintf("(%s IS NULL AND i.id::text > %s)", spec.expr, nextArg(cur.ID)))
		} else if cur.Key != nil {
			vArg := nextArg(*cur.Key)
			idArg := nextArg(cur.ID)
			op := ">"
			if spec.direction == "DESC" {
				op = "<"
			}
			cond := fmt.Sprintf("(%s %s %s::%s OR (%s = %s::%s AND i.id::text > %s)", spec.expr, op, vArg, spec.cast, spec.expr, vArg, spec.cast, idArg)
			if spec.nullable {
				cond += fmt.Sprintf(" OR %s IS NULL)", spec.expr)
			} else {
				cond += ")"
			}
			where = append(where, cond)
		} else {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
	}
	order := fmt.Sprintf("%s %s NULLS LAST, i.id ASC", spec.expr, spec.direction)
	limitArg := nextArg(limit + 1)
	query := fmt.Sprintf(`
		SELECT %s, (%s)::text AS _sortkey
		FROM items i WHERE %s ORDER BY %s LIMIT %s`,
		itemColumnsForAlias(), spec.expr, strings.Join(where, " AND "), order, limitArg)
	rows, err := tx.Query(r.Context(), query, args...)
	if err != nil {
		s.log.Error("list query failed", "error", logging.RedactAny(err))
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	defer rows.Close()
	type rowItem struct {
		it  *store.Item
		key *string
	}
	var all []rowItem
	for rows.Next() {
		it, key, err := store.ScanItemRowWithKey(rows)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		all = append(all, rowItem{it, key})
	}
	if err := rows.Err(); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var nextCursor *string
	items := all
	if len(all) > limit {
		items = all[:limit]
		last := all[limit-1]
		enc := encodeCursor(listCursor{Sort: sortName, Key: last.key, ID: last.it.ID})
		nextCursor = &enc
	}
	batch := make([]*store.Item, 0, len(items))
	for _, ri := range items {
		batch = append(batch, ri.it)
	}
	if err := s.decorateGoalProgress(r.Context(), tx, wsID, batch); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	out := make([]json.RawMessage, 0, len(items))
	for _, ri := range items {
		out = append(out, ri.it.JSON())
	}
	// Validate tags on the way out is unnecessary; emit raw items.
	resp := map[string]any{"items": out, "nextCursor": nextCursor}
	httpx.WriteJSON(w, r, 200, resp)
	_ = strconv.Itoa
}
