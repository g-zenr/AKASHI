package api

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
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

type graphNode struct {
	ID       string  `json:"id"`
	Type     string  `json:"type"`
	Title    string  `json:"title"`
	Status   string  `json:"status"`
	ParentID *string `json:"parentId,omitempty"`
}

type graphEdge struct {
	ID       string  `json:"id"`
	Source   string  `json:"source"`
	Target   string  `json:"target"`
	SourceID string  `json:"sourceId"`
	TargetID string  `json:"targetId"`
	Relation string  `json:"relation"`
	Label    *string `json:"label"`
}

func (s *Server) handleGraph(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	q := r.URL.Query()
	depth := 1
	if dv := q.Get("depth"); dv != "" {
		n, err := strconv.Atoi(dv)
		if err != nil || n < 0 || n > 3 {
			httpx.WriteError(w, r, httpx.Validation("invalid depth", map[string]string{"depth": "must be between 0 and 3"}))
			return
		}
		depth = n
	}
	typeFilter := q.Get("type")
	if typeFilter != "" {
		if _, ok := registry.ByType(typeFilter); !ok {
			httpx.WriteError(w, r, httpx.Validation("invalid type", map[string]string{"type": "unknown type"}))
			return
		}
	}
	relationFilter := q.Get("relation")
	if relationFilter != "" && !validRelations[relationFilter] {
		httpx.WriteError(w, r, httpx.Validation("invalid relation", map[string]string{"relation": "unsupported relation"}))
		return
	}
	root := q.Get("root")
	if root != "" && !validUUID(root) {
		httpx.WriteError(w, r, httpx.Validation("invalid root", map[string]string{"root": "must be a uuid"}))
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())

	const maxNodes, maxEdges = 200, 500
	nodes := map[string]*graphNode{}
	order := []string{}
	truncated := false
	addNode := func(n *graphNode) bool {
		if _, exists := nodes[n.ID]; exists {
			return true
		}
		if len(nodes) >= maxNodes {
			truncated = true
			return false
		}
		nodes[n.ID] = n
		order = append(order, n.ID)
		return true
	}
	loadNode := func(id string) (*graphNode, error) {
		var n graphNode
		err := tx.QueryRow(r.Context(),
			`SELECT id::text, type, title, status, parent_id::text FROM items WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`,
			wsID, id).Scan(&n.ID, &n.Type, &n.Title, &n.Status, &n.ParentID)
		if err != nil {
			return nil, err
		}
		return &n, nil
	}

	if root != "" {
		n, err := loadNode(root)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				httpx.WriteError(w, r, httpx.NotFound("root item not found"))
				return
			}
			httpx.WriteError(w, r, err)
			return
		}
		addNode(n)
		frontier := []string{root}
		for d := 0; d < depth && len(frontier) > 0; d++ {
			next := []string{}
			for _, fid := range frontier {
				if len(nodes) >= maxNodes {
					truncated = true
					break
				}
				// Cap the neighbor fetch at the remaining node budget
				// (+1 to detect truncation) instead of materializing a
				// hub item's entire adjacency list.
				budget := maxNodes - len(nodes) + 1
				rows, err := tx.Query(r.Context(), `
					SELECT nid FROM (
						SELECT target_id::text AS nid FROM links WHERE workspace_id=$1 AND source_id=$2
						UNION
						SELECT source_id::text AS nid FROM links WHERE workspace_id=$1 AND target_id=$2
					) s LIMIT $3`,
					wsID, fid, budget)
				if err != nil {
					httpx.WriteError(w, r, err)
					return
				}
				var neigh []string
				for rows.Next() {
					var nid string
					if err := rows.Scan(&nid); err != nil {
						rows.Close()
						httpx.WriteError(w, r, err)
						return
					}
					neigh = append(neigh, nid)
				}
				rows.Close()
				// Batch-load unseen neighbors in one query instead of
				// one round-trip per node (WP12; same order/semantics).
				var todo []string
				for _, nid := range neigh {
					if _, seen := nodes[nid]; !seen {
						todo = append(todo, nid)
					}
				}
				loaded := map[string]*graphNode{}
				if len(todo) > 0 {
					nrows, err := tx.Query(r.Context(), `
						SELECT id::text, type, title, status, parent_id::text FROM items
						WHERE workspace_id=$1 AND id = ANY($2::uuid[]) AND deleted_at IS NULL`, wsID, todo)
					if err != nil {
						httpx.WriteError(w, r, err)
						return
					}
					for nrows.Next() {
						var n graphNode
						if err := nrows.Scan(&n.ID, &n.Type, &n.Title, &n.Status, &n.ParentID); err != nil {
							nrows.Close()
							httpx.WriteError(w, r, err)
							return
						}
						nn := n
						loaded[nn.ID] = &nn
					}
					nrows.Close()
					if err := nrows.Err(); err != nil {
						httpx.WriteError(w, r, err)
						return
					}
				}
				for _, nid := range neigh {
					if _, seen := nodes[nid]; seen {
						continue
					}
					if len(nodes) >= maxNodes {
						truncated = true
						break
					}
					nn, ok := loaded[nid]
					if !ok {
						continue
					}
					if typeFilter != "" && nn.Type != typeFilter {
						continue
					}
					if addNode(nn) {
						next = append(next, nid)
					}
				}
			}
			frontier = next
		}
	} else {
		rows, err := tx.Query(r.Context(), `
			SELECT id::text, type, title, status, parent_id::text FROM items
			WHERE workspace_id=$1 AND deleted_at IS NULL AND ($2='' OR type=$2)
			ORDER BY updated_at DESC, id LIMIT $3`, wsID, typeFilter, maxNodes+1)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		for rows.Next() {
			var n graphNode
			if err := rows.Scan(&n.ID, &n.Type, &n.Title, &n.Status, &n.ParentID); err != nil {
				rows.Close()
				httpx.WriteError(w, r, err)
				return
			}
			nn := n
			if !addNode(&nn) {
				break
			}
		}
		rows.Close()
		if len(nodes) >= maxNodes {
			truncated = true
		}
	}

	// Edges among included nodes.
	edges := []graphEdge{}
	if len(nodes) > 0 {
		ids := make([]string, 0, len(order))
		ids = append(ids, order...)
		rows, err := tx.Query(r.Context(), `
			SELECT id::text, source_id::text, target_id::text, relation, label FROM links
			WHERE workspace_id=$1 AND source_id = ANY($2) AND target_id = ANY($2)
			  AND ($3='' OR relation=$3)
			ORDER BY source_id, target_id, relation LIMIT $4`, wsID, ids, relationFilter, maxEdges+1)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		defer rows.Close()
		for rows.Next() {
			var e graphEdge
			if err := rows.Scan(&e.ID, &e.SourceID, &e.TargetID, &e.Relation, &e.Label); err != nil {
				httpx.WriteError(w, r, err)
				return
			}
			e.Source = e.SourceID
			e.Target = e.TargetID
			if len(edges) >= maxEdges {
				truncated = true
				break
			}
			edges = append(edges, e)
		}
	}
	nodeList := make([]graphNode, 0, len(order))
	for _, id := range order {
		nodeList = append(nodeList, *nodes[id])
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"nodes": nodeList, "edges": edges, "truncated": truncated})
}

type searchCursor struct {
	Rank    float64 `json:"r"`
	Updated string  `json:"u"`
	ID      string  `json:"id"`
}

func (s *Server) handleSearch(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	q := r.URL.Query()
	queryText := strings.TrimSpace(q.Get("q"))
	if queryText == "" {
		httpx.WriteError(w, r, httpx.Validation("q is required", map[string]string{"q": "required"}))
		return
	}
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	typeFilter := q.Get("type")
	if typeFilter != "" {
		if _, ok := registry.ByType(typeFilter); !ok {
			httpx.WriteError(w, r, httpx.Validation("invalid type", map[string]string{"type": "unknown type"}))
			return
		}
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	args := []any{wsID, queryText}
	where := []string{"i.workspace_id=$1", "i.deleted_at IS NULL", "i.search @@ plainto_tsquery('simple', $2)"}
	nextArg := func(v any) string {
		args = append(args, v)
		return "$" + strconv.Itoa(len(args))
	}
	if typeFilter != "" {
		where = append(where, fmt.Sprintf("i.type=%s", nextArg(typeFilter)))
	}
	if tv := q.Get("tag"); tv != "" {
		_, normalized := registry.NormalizeTagName(tv)
		where = append(where, fmt.Sprintf(`EXISTS (SELECT 1 FROM item_tags it JOIN tags t ON t.id=it.tag_id AND t.workspace_id=it.workspace_id
			WHERE it.workspace_id=i.workspace_id AND it.item_id=i.id AND t.normalized=%s)`, nextArg(normalized)))
	}
	var cur *searchCursor
	if cs := q.Get("cursor"); cs != "" {
		b, err := base64.RawURLEncoding.DecodeString(cs)
		if err != nil {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		var c searchCursor
		if err := json.Unmarshal(b, &c); err != nil || !validUUID(c.ID) || c.Updated == "" {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		cur = &c
		_ = cur
		rArg := nextArg(c.Rank)
		uArg := nextArg(c.Updated)
		idArg := nextArg(c.ID)
		where = append(where, fmt.Sprintf(`(
			ts_rank(i.search, plainto_tsquery('simple', $2)) < %s::float8
			OR (ts_rank(i.search, plainto_tsquery('simple', $2)) = %s::float8 AND i.updated_at < %s::timestamptz)
			OR (ts_rank(i.search, plainto_tsquery('simple', $2)) = %s::float8 AND i.updated_at = %s::timestamptz AND i.id::text > %s)
		)`, rArg, rArg, uArg, rArg, uArg, idArg))
	}
	limitArg := nextArg(limit + 1)
	query := fmt.Sprintf(`
		SELECT %s,
		  ts_rank(i.search, plainto_tsquery('simple', $2)) AS rank,
		  COALESCE(NULLIF(ts_headline('simple', i.body, plainto_tsquery('simple', $2), 'MaxWords=25,MinWords=8'), ''),
		           NULLIF(ts_headline('simple', i.title, plainto_tsquery('simple', $2), 'MaxWords=25,MinWords=8'), ''), i.title) AS excerpt,
		  i.updated_at::text AS updated_text
		FROM items i WHERE %s
		ORDER BY rank DESC, i.updated_at DESC, i.id ASC
		LIMIT %s`, itemColumnsForAlias(), strings.Join(where, " AND "), limitArg)
	rows, err := tx.Query(r.Context(), query, args...)
	if err != nil {
		s.log.Error("search query failed", "error", logging.RedactAny(err))
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	defer rows.Close()
	type hit struct {
		it      *store.Item
		rank    float64
		excerpt string
		updated string
	}
	var all []hit
	for rows.Next() {
		it, rank, excerpt, updated, err := scanSearchRow(rows)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		all = append(all, hit{it, rank, excerpt, updated})
	}
	var nextCursor *string
	hits := all
	if len(all) > limit {
		hits = all[:limit]
		last := all[limit-1]
		b, _ := json.Marshal(searchCursor{Rank: last.rank, Updated: last.updated, ID: last.it.ID})
		enc := base64.RawURLEncoding.EncodeToString(b)
		nextCursor = &enc
	}
	{
		batch := make([]*store.Item, 0, len(hits))
		for _, h := range hits {
			batch = append(batch, h.it)
		}
		if err := s.decorateGoalProgress(r.Context(), tx, wsID, batch); err != nil {
			httpx.WriteError(w, r, err)
			return
		}
	}
	results := make([]map[string]any, 0, len(hits))
	for _, h := range hits {
		results = append(results, map[string]any{
			"item": json.RawMessage(h.it.JSON()), "excerpt": h.excerpt, "rank": h.rank,
		})
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"results": results, "nextCursor": nextCursor})
}

func (s *Server) handleDashboard(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	loc := locOrUTC(ws.Timezone)
	now := time.Now().In(loc)
	todayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, loc)
	todayStr := todayStart.Format("2006-01-02")
	upcomingEnd := todayStart.AddDate(0, 0, 7)

	collect := func(cond string, args []any) ([]json.RawMessage, error) {
		// $2 (today) is referenced unconditionally so its type is inferred
		// even for buckets (projects/pinned) that do not filter on it.
		rows, err := tx.Query(r.Context(), fmt.Sprintf(`
			SELECT `+itemColumnsForAlias()+` FROM items i
			WHERE i.workspace_id=$1 AND $2::date IS NOT NULL AND i.deleted_at IS NULL AND i.archived_at IS NULL AND (%s)
			ORDER BY COALESCE(i.due_date, i.start_date, (i.start_at AT TIME ZONE $3)::date) NULLS LAST,
			         i.start_at NULLS LAST, i.updated_at DESC, i.id
			LIMIT 50`, cond), append([]any{wsID, todayStr}, args...)...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := []json.RawMessage{}
		for rows.Next() {
			it, err := store.ScanItemRow(rows)
			if err != nil {
				return nil, err
			}
			out = append(out, it.JSON())
		}
		return out, rows.Err()
	}
	fail := func(err error) bool {
		if err == nil {
			return false
		}
		s.log.Error("dashboard query failed", "error", logging.RedactAny(err))
		httpx.WriteError(w, r, httpx.Internal())
		return true
	}
	// BD-01: today/overdue/upcoming are task buckets (master plan F01
	// "local-date tasks"); dated items of other types belong to their
	// own collections, and a complete/reopen control on them would call
	// the task endpoints. Restrict all three buckets to type='task'.
	notCompleted := `i.type='task' AND i.status NOT IN ('done','completed','cancelled','achieved','missed','superseded','rejected','failed','abandoned')`
	dateExpr := `COALESCE(i.due_date, i.start_date)`
	// Instant branches use UTC ranges derived from the workspace-local
	// day boundaries instead of (start_at AT TIME ZONE tz)::date per row,
	// so items_ws_start_idx / items_ws_task_date_expr_idx apply (WP12).
	// Equivalent: local date of start_at == today  <=>  start_at in
	// [local midnight today, local midnight tomorrow) as instants.
	todayStartUTC := todayStart.UTC().Format(time.RFC3339)
	tomorrowStartUTC := todayStart.AddDate(0, 0, 1).UTC().Format(time.RFC3339)
	upcomingEndUTC := todayStart.AddDate(0, 0, 8).UTC().Format(time.RFC3339)
	// Per-bucket arg lists: every parameter must be referenced in its
	// query or Postgres cannot infer its type (42P18).
	todayArgs := []any{ws.Timezone, todayStartUTC, tomorrowStartUTC}
	today, err := collect(fmt.Sprintf(`%s AND (%s = $2::date OR (i.start_at >= $4::timestamptz AND i.start_at < $5::timestamptz))`,
		notCompleted, dateExpr), todayArgs)
	if fail(err) {
		return
	}
	overdue, err := collect(fmt.Sprintf(`%s AND ((%s IS NOT NULL AND %s < $2::date) OR i.start_at < $4::timestamptz)`,
		notCompleted, dateExpr, dateExpr), []any{ws.Timezone, todayStartUTC})
	if fail(err) {
		return
	}
	upcomingArgs := []any{ws.Timezone, upcomingEnd.Format("2006-01-02"), tomorrowStartUTC, upcomingEndUTC}
	upcoming, err := collect(fmt.Sprintf(`%s AND ((%s > $2::date AND %s <= $4::date) OR (i.start_at >= $5::timestamptz AND i.start_at < $6::timestamptz))`,
		notCompleted, dateExpr, dateExpr), upcomingArgs)
	if fail(err) {
		return
	}

	var inboxCount int64
	_ = tx.QueryRow(r.Context(),
		`SELECT COUNT(*) FROM items WHERE workspace_id=$1 AND type='inbox' AND deleted_at IS NULL AND archived_at IS NULL`, wsID).Scan(&inboxCount)

	activeProjects, err := collect(`i.type='project' AND i.status IN ('planning','active','on_hold')`, []any{ws.Timezone})
	if fail(err) {
		return
	}
	pinnedNotes, err := collect(`i.type='note' AND i.pinned`, []any{ws.Timezone})
	if fail(err) {
		return
	}

	httpx.WriteJSON(w, r, 200, map[string]any{
		"today": today, "overdue": overdue, "upcoming": upcoming,
		"inboxCount": inboxCount, "activeProjects": activeProjects, "pinnedNotes": pinnedNotes,
		"timezone": ws.Timezone, "date": todayStr,
	})
}

func (s *Server) handleActivity(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	q := r.URL.Query()
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	typeFilter := q.Get("type")
	if typeFilter != "" {
		if _, ok := registry.ByType(typeFilter); !ok {
			httpx.WriteError(w, r, httpx.Validation("invalid type", map[string]string{"type": "unknown type"}))
			return
		}
	}
	fromS, toS := normalizeQueryDate(q.Get("from")), normalizeQueryDate(q.Get("to"))
	fields := map[string]string{}
	if fromS != "" {
		if _, err := registry.ParseDate(fromS); err != nil {
			fields["from"] = "must be YYYY-MM-DD"
		}
	}
	if toS != "" {
		if _, err := registry.ParseDate(toS); err != nil {
			fields["to"] = "must be YYYY-MM-DD"
		}
	}
	if len(fields) == 0 && fromS != "" && toS != "" && fromS > toS {
		fields["from"] = "must be <= to"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid activity filter", fields))
		return
	}
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	args := []any{wsID}
	where := []string{"a.workspace_id=$1"}
	if av := q.Get("action"); av != "" {
		args = append(args, av)
		where = append(where, "a.action=$"+strconv.Itoa(len(args)))
	}
	if typeFilter != "" {
		args = append(args, typeFilter)
		where = append(where, "a.item_type=$"+strconv.Itoa(len(args)))
	}
	if iv := q.Get("itemId"); iv != "" {
		if !validUUID(iv) {
			httpx.WriteError(w, r, httpx.Validation("invalid itemId", map[string]string{"itemId": "must be a uuid"}))
			return
		}
		args = append(args, iv)
		where = append(where, "a.item_id::text=$"+strconv.Itoa(len(args)))
	}
	tzLit := "'" + strings.ReplaceAll(ws.Timezone, "'", "''") + "'"
	if fromS != "" {
		args = append(args, fromS)
		where = append(where, "(a.at AT TIME ZONE "+tzLit+")::date >= $"+strconv.Itoa(len(args))+"::date")
	}
	if toS != "" {
		args = append(args, toS)
		where = append(where, "(a.at AT TIME ZONE "+tzLit+")::date <= $"+strconv.Itoa(len(args))+"::date")
	}
	var curAt, curID string
	if cs := q.Get("cursor"); cs != "" {
		b, err := base64.RawURLEncoding.DecodeString(cs)
		if err != nil {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		var c struct {
			At string `json:"at"`
			ID string `json:"id"`
		}
		if json.Unmarshal(b, &c) != nil || !validUUID(c.ID) {
			httpx.WriteError(w, r, httpx.Validation("invalid cursor", map[string]string{"cursor": "invalid"}))
			return
		}
		curAt, curID = c.At, c.ID
		args = append(args, curAt, curID)
		where = append(where, fmt.Sprintf("(a.at, a.id::text) < ($%d::timestamptz, $%d)", len(args)-1, len(args)))
	}
	args = append(args, limit+1)
	query := `SELECT a.id::text, a.workspace_id::text, a.actor_id::text, a.action, a.item_id::text, a.item_type, a.at, a.at::text AS at_text,
	  COALESCE(i.title,'') AS title,
	  ((i.id IS NULL AND a.item_id IS NOT NULL) OR i.deleted_at IS NOT NULL) AS deleted_flag,
	  i.parent_id::text AS parent_id
		FROM activity a LEFT JOIN items i ON i.workspace_id=a.workspace_id AND i.id=a.item_id
		WHERE ` + strings.Join(where, " AND ") + ` ORDER BY a.at DESC, a.id DESC LIMIT $` + strconv.Itoa(len(args))
	rows, err := tx.Query(r.Context(), query, args...)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer rows.Close()
	var all []*activityRow
	for rows.Next() {
		var a activityRow
		var atText string
		if err := rows.Scan(&a.ID, &a.WorkspaceID, &a.ActorID, &a.Action, &a.ItemID, &a.ItemType, &a.At, &atText, &a.Title, &a.Deleted, &a.ParentID); err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		a.atText = atText
		all = append(all, &a)
	}
	var nextCursor *string
	out := all
	if len(all) > limit {
		out = all[:limit]
		b, _ := json.Marshal(map[string]string{"at": out[len(out)-1].atText, "id": out[len(out)-1].ID})
		enc := base64.RawURLEncoding.EncodeToString(b)
		nextCursor = &enc
	}
	items := make([]activityRow, 0, len(out))
	for _, a := range out {
		items = append(items, *a)
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"items": items, "nextCursor": nextCursor})
}

type activityRow struct {
	ID          string  `json:"id"`
	WorkspaceID string  `json:"workspaceId"`
	ActorID     *string `json:"actorId"`
	Action      string  `json:"action"`
	ItemID      *string `json:"itemId"`
	ItemType    *string `json:"itemType"`
	Title       string  `json:"title"`
	Deleted     bool    `json:"deleted"`
	ParentID    *string `json:"parentId,omitempty"`
	At          any     `json:"at"`
	atText      string
}

func (s *Server) handleSyncMutations(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	if !validUUID(wsID) {
		httpx.WriteError(w, r, httpx.NotFound("workspace not found"))
		return
	}
	var body struct {
		Mutations []store.Mutation `json:"mutations"`
	}
	decErr := decodeStrict(r, &body)
	if decErr != nil {
		httpx.WriteError(w, r, decErr)
		return
	}
	if len(body.Mutations) > 100 {
		httpx.WriteError(w, r, httpx.Validation("too many mutations", map[string]string{"mutations": "at most 100 per batch"}))
		return
	}
	type resultEntry struct {
		MutationID string          `json:"mutationId"`
		Status     string          `json:"status"`
		Item       json.RawMessage `json:"item,omitempty"`
		Error      *syncErr        `json:"error,omitempty"`
	}
	results := []resultEntry{}
	for _, m := range body.Mutations {
		entry := resultEntry{MutationID: m.MutationID}
		if verr := validateSyncMutation(m); verr != nil {
			entry.Status = "error"
			entry.Error = verr
			results = append(results, entry)
			continue
		}
		res, replayed, err := store.Apply(r.Context(), s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, m)
		if err != nil {
			var apiErr *httpx.APIError
			if errors.As(err, &apiErr) {
				entry.Status = "error"
				se := &syncErr{Code: apiErr.Code, Message: apiErr.Message, Fields: apiErr.Fields}
				if apiErr.Item != nil {
					entry.Item = apiErr.Item
				}
				entry.Error = se
			} else {
				s.log.Error("sync mutation failed", "error", logging.RedactAny(err))
				entry.Status = "error"
				entry.Error = &syncErr{Code: "internal_error", Message: "internal error"}
			}
			results = append(results, entry)
			continue
		}
		entry.Status = "applied"
		if replayed {
			entry.Status = "replayed"
		}
		entry.Item = res
		results = append(results, entry)
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"results": results})
}

type syncErr struct {
	Code    string            `json:"code"`
	Message string            `json:"message"`
	Fields  map[string]string `json:"fields,omitempty"`
}

func validateSyncMutation(m store.Mutation) *syncErr {
	fail := func(code, msg string, fields map[string]string) *syncErr {
		return &syncErr{Code: code, Message: msg, Fields: fields}
	}
	if m.MutationID == "" {
		return fail("validation_failed", "mutationId is required", map[string]string{"mutationId": "required"})
	}
	switch m.Op {
	case "create", "update", "delete", "restore", "complete", "reopen":
	default:
		return fail("validation_failed", "unsupported op for sync", map[string]string{"op": "unsupported for sync"})
	}
	if _, ok := registry.ByType(m.Type); !ok {
		return fail("validation_failed", "unknown type", map[string]string{"type": "unknown"})
	}
	if m.Op != "create" && !validUUID(m.ID) {
		return fail("validation_failed", "id must be a uuid", map[string]string{"id": "must be a uuid"})
	}
	if m.Op != "create" && m.BaseVersion == nil {
		return fail("validation_failed", "baseVersion is required", map[string]string{"baseVersion": "required"})
	}
	if m.Op == "create" && m.ID != "" && !validUUID(m.ID) {
		return fail("validation_failed", "id must be a uuid", map[string]string{"id": "must be a uuid"})
	}
	return nil
}

func decodeStrict(r *http.Request, v any) error {
	return httpxDecodeStrict(r, v)
}

func (s *Server) handleSyncChanges(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	q := r.URL.Query()
	since := int64(0)
	if sv := q.Get("since"); sv != "" {
		n, err := strconv.ParseInt(sv, 10, 64)
		if err != nil || n < 0 {
			httpx.WriteError(w, r, httpx.Validation("invalid since", map[string]string{"since": "must be a non-negative integer"}))
			return
		}
		since = n
	}
	limit, err := parseLimit(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())

	type change struct {
		seq  int64
		item *store.Item
		raw  json.RawMessage
	}
	var itemChanges []change
	rows, err := tx.Query(r.Context(), `
		SELECT `+itemColumnsForAlias()+`, change_seq FROM items i
		WHERE i.workspace_id=$1 AND i.change_seq > $2
		ORDER BY i.change_seq ASC, i.id ASC LIMIT $3`, wsID, since, limit+1)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	for rows.Next() {
		it, seq, err := scanItemWithSeq(rows)
		if err != nil {
			rows.Close()
			httpx.WriteError(w, r, err)
			return
		}
		itemChanges = append(itemChanges, change{seq: seq, item: it})
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	// Purge tombstones live in the outbox (item row is gone).
	var tombChanges []change
	prows, err := tx.Query(r.Context(), `
		SELECT (payload->>'changeSeq')::bigint, payload->>'itemId', payload->>'type', created_at
		FROM outbox WHERE workspace_id=$1 AND kind='item_purged' AND (payload->>'changeSeq')::bigint > $2
		ORDER BY (payload->>'changeSeq')::bigint ASC LIMIT $3`, wsID, since, limit+1)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	for prows.Next() {
		var seq int64
		var itemID, typ string
		var created any
		if err := prows.Scan(&seq, &itemID, &typ, &created); err != nil {
			prows.Close()
			httpx.WriteError(w, r, err)
			return
		}
		tomb := &store.Item{ID: itemID, WorkspaceID: wsID, Type: typ, Version: 0, ChangeSeq: seq}
		if t, ok := created.(time.Time); ok {
			tomb.DeletedAt = &t
		}
		tombChanges = append(tombChanges, change{seq: seq, item: tomb})
	}
	prows.Close()

	merged := append(append([]change{}, itemChanges...), tombChanges...)
	// sort by seq
	for i := 1; i < len(merged); i++ {
		for j := i; j > 0 && merged[j].seq < merged[j-1].seq; j-- {
			merged[j], merged[j-1] = merged[j-1], merged[j]
		}
	}
	var nextSince int64 = since
	out := []map[string]any{}
	for _, c := range merged {
		if len(out) >= limit {
			break
		}
		out = append(out, map[string]any{"changeSeq": c.seq, "item": json.RawMessage(c.item.JSON())})
		nextSince = c.seq
	}
	httpx.WriteJSON(w, r, 200, map[string]any{"changes": out, "nextSince": nextSince})
}
