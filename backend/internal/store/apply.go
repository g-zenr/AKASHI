package store

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/registry"
)

type Mutation struct {
	MutationID  string          `json:"mutationId"`
	Op          string          `json:"op"`
	Type        string          `json:"type"`
	ID          string          `json:"id,omitempty"`
	BaseVersion *int            `json:"baseVersion,omitempty"`
	Patch       json.RawMessage `json:"patch,omitempty"`
	TargetType  string          `json:"targetType,omitempty"`
	// ServerGeneratedID marks an id chosen by the server handler (not the
	// client); it is excluded from the request hash so idempotent REST
	// replays match. Never settable from client JSON.
	ServerGeneratedID bool `json:"-"`
}

var validOps = map[string]bool{
	"create": true, "update": true, "delete": true, "restore": true,
	"complete": true, "reopen": true, "purge": true, "convert": true,
}

func mutationHash(wsID string, m Mutation) string {
	patchNorm := json.RawMessage("null")
	if len(m.Patch) > 0 {
		var v any
		if json.Unmarshal(m.Patch, &v) == nil {
			if b, err := json.Marshal(v); err == nil {
				patchNorm = b
			}
		}
	}
	payload := map[string]any{
		"ws": wsID, "op": m.Op, "type": m.Type, "id": m.ID, "targetType": m.TargetType,
	}
	if m.BaseVersion != nil {
		payload["baseVersion"] = *m.BaseVersion
	}
	b, _ := json.Marshal(payload)
	h := sha256.Sum256(append(b, patchNorm...))
	return hex.EncodeToString(h[:])
}

// Apply is the single command service for every item write (contract):
// receipt replay, workspace change_seq bump, optimistic version check,
// then item/tags/revision/activity/receipt in one transaction.
// Returns the result item JSON (or purge receipt) and whether it replayed.
func Apply(ctx context.Context, pool *pgxpool.Pool, userID, subject, issuer, wsID string, m Mutation) (json.RawMessage, bool, error) {
	if m.MutationID == "" || len(m.MutationID) > 200 {
		return nil, false, httpx.Validation("mutationId is required", map[string]string{"mutationId": "required"})
	}
	if !validOps[m.Op] {
		return nil, false, httpx.Validation("unsupported op", map[string]string{"op": "unsupported"})
	}
	clientProvidedID := m.ID != ""
	if m.Op == "create" && m.ID == "" {
		m.ID = NewUUID()
	}
	hashM := m
	if m.Op == "create" && (!clientProvidedID || m.ServerGeneratedID) {
		// Server-generated ids must not enter the request hash, or an
		// idempotent REST replay (no client id) would look like reuse.
		hashM.ID = ""
	}
	hash := mutationHash(wsID, hashM)

	tx, err := BeginTx(ctx, pool, userID, subject, issuer)
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback(ctx)

	// 1. Receipt replay.
	fetchReceipt := func() (string, json.RawMessage, error) {
		var storedHash string
		var storedResult json.RawMessage
		err := tx.QueryRow(ctx,
			`SELECT request_hash, result::text FROM mutation_receipts WHERE workspace_id=$1 AND mutation_id=$2`,
			wsID, m.MutationID).Scan(&storedHash, &storedResult)
		return storedHash, storedResult, err
	}
	replayOrConflict := func(storedHash string, storedResult json.RawMessage) (json.RawMessage, bool, error) {
		if storedHash != hash {
			return nil, false, httpx.Conflict("mutation_reused", "mutationId was already used with a different request")
		}
		return storedResult, true, nil
	}
	if storedHash, storedResult, err := fetchReceipt(); err == nil {
		return replayOrConflict(storedHash, storedResult)
	} else if err != pgx.ErrNoRows {
		return nil, false, err
	}

	// Workspace must be visible under RLS (membership proven here).
	var wsTZ string
	err = tx.QueryRow(ctx, `SELECT timezone FROM workspaces WHERE id=$1`, wsID).Scan(&wsTZ)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, httpx.NotFound("workspace not found")
		}
		return nil, false, err
	}

	// 2. Serialize writers per workspace. The bump goes through a
	// SECURITY DEFINER function (app_bump_change_seq) that re-checks
	// membership: direct UPDATE on workspaces is owner-only at the RLS
	// level, but any member writer must be able to allocate a seq, and
	// the row lock taken here serializes writers per workspace.
	var wsSeqPtr *int64
	if err := tx.QueryRow(ctx, `SELECT app_bump_change_seq($1)`, wsID).Scan(&wsSeqPtr); err != nil {
		return nil, false, err
	}
	if wsSeqPtr == nil {
		return nil, false, httpx.NotFound("workspace not found")
	}
	wsSeq := *wsSeqPtr

	// Re-check the receipt now that the workspace lock is held: a
	// concurrent duplicate that committed while we waited on the lock
	// must replay its result instead of failing on the receipt PK.
	if storedHash, storedResult, err := fetchReceipt(); err == nil {
		return replayOrConflict(storedHash, storedResult)
	} else if err != pgx.ErrNoRows {
		return nil, false, err
	}

	now := time.Now().UTC().Truncate(time.Second)
	svc := &applySvc{ctx: ctx, tx: tx, userID: userID, wsID: wsID, wsTZ: wsTZ, wsSeq: wsSeq, now: now, m: m}

	var result json.RawMessage
	switch m.Op {
	case "create":
		result, err = svc.doCreate()
	case "update":
		result, err = svc.doUpdate()
	case "delete":
		result, err = svc.doDelete()
	case "restore":
		result, err = svc.doRestore()
	case "complete":
		result, err = svc.doComplete()
	case "reopen":
		result, err = svc.doReopen()
	case "purge":
		result, err = svc.doPurge()
	case "convert":
		result, err = svc.doConvert()
	}
	if err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO mutation_receipts (workspace_id, mutation_id, request_hash, result) VALUES ($1,$2,$3,$4)`,
		wsID, m.MutationID, hash, string(result)); err != nil {
		return nil, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	return result, false, nil
}

type applySvc struct {
	ctx    context.Context
	tx     pgx.Tx
	userID string
	wsID   string
	wsTZ   string
	wsSeq  int64
	now    time.Time
	m      Mutation
}

func (s *applySvc) fetch(id string) (*Item, error) {
	it, err := scanItem(s.tx.QueryRow(s.ctx,
		`SELECT `+itemColumns+` FROM items i WHERE i.workspace_id=$1 AND i.id=$2`, s.wsID, id))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, httpx.NotFound("item not found")
		}
		return nil, err
	}
	return it, nil
}

func versionConflict(current *Item) error {
	e := httpx.Conflict("version_conflict", "item was modified; reload and retry")
	e.Item = current.JSON()
	return e
}

func (s *applySvc) checkBase(current *Item, required bool) error {
	if s.m.BaseVersion == nil {
		if required {
			return httpx.Validation("baseVersion is required", map[string]string{"version": "required"})
		}
		return nil
	}
	if *s.m.BaseVersion != current.Version {
		return versionConflict(current)
	}
	return nil
}

func (s *applySvc) activity(action string, it *Item) error {
	_, err := s.tx.Exec(s.ctx,
		`INSERT INTO activity (workspace_id, actor_id, action, item_id, item_type, at) VALUES ($1,$2,$3,$4,$5,$6)`,
		s.wsID, s.userID, action, it.ID, it.Type, s.now)
	return err
}

const maxRevisionsPerItem = 100

func (s *applySvc) revision(it *Item) error {
	def, _ := registry.ByType(it.Type)
	if def == nil || !def.Revisions {
		return nil
	}
	dataB, _ := json.Marshal(it.Data)
	if _, err := s.tx.Exec(s.ctx,
		`INSERT INTO revisions (workspace_id, item_id, version, title, body, data, actor_id, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		 ON CONFLICT (workspace_id, item_id, version) DO NOTHING`,
		s.wsID, it.ID, it.Version, it.Title, it.Body, string(dataB), s.userID, s.now); err != nil {
		return err
	}
	// Retention: keep only the newest snapshots so repeated edits cannot
	// grow storage (and revision-list responses) without bound.
	_, err := s.tx.Exec(s.ctx, `
		DELETE FROM revisions WHERE workspace_id=$1 AND item_id=$2
		  AND id NOT IN (
		    SELECT id FROM revisions WHERE workspace_id=$1 AND item_id=$2
		    ORDER BY version DESC LIMIT $3)`,
		s.wsID, it.ID, maxRevisionsPerItem)
	return err
}

// allocSeq allocates a distinct change_seq for an additional row changed
// by this mutation (spawned occurrence, purge referrer, tombstone).
// The sync cursor is a bare change_seq (`> since`), so rows sharing one
// seq could be skipped at a page boundary; every changed row therefore
// gets its own seq. Writers are serialized on the workspace row lock.
func (s *applySvc) allocSeq() (int64, error) {
	var seq *int64
	if err := s.tx.QueryRow(s.ctx, `SELECT app_bump_change_seq($1)`, s.wsID).Scan(&seq); err != nil {
		return 0, err
	}
	if seq == nil {
		return 0, httpx.NotFound("workspace not found")
	}
	s.wsSeq = *seq
	return *seq, nil
}

func (s *applySvc) replaceTags(it *Item, names []string) error {
	if _, err := s.tx.Exec(s.ctx,
		`DELETE FROM item_tags WHERE workspace_id=$1 AND item_id=$2`, s.wsID, it.ID); err != nil {
		return err
	}
	for _, name := range names {
		display, normalized := registry.NormalizeTagName(name)
		var tagID string
		err := s.tx.QueryRow(s.ctx,
			`INSERT INTO tags (workspace_id, name, normalized) VALUES ($1,$2,$3)
			 ON CONFLICT (workspace_id, normalized) DO UPDATE SET name = EXCLUDED.name
			 RETURNING id::text`, s.wsID, display, normalized).Scan(&tagID)
		if err != nil {
			return err
		}
		if _, err := s.tx.Exec(s.ctx,
			`INSERT INTO item_tags (workspace_id, item_id, tag_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
			s.wsID, it.ID, tagID); err != nil {
			return err
		}
	}
	return nil
}

func (s *applySvc) insertItem(it *Item, seq int64) error {
	dataB, _ := json.Marshal(it.Data)
	_, err := s.tx.Exec(s.ctx, `
		INSERT INTO items (id, workspace_id, type, title, body, data, status, priority,
			project_id, parent_id, start_at, end_at, start_date, due_date, amount_minor,
			currency, position, pinned, completed_at, archived_at, deleted_at,
			version, change_seq, created_at, updated_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
		it.ID, s.wsID, it.Type, it.Title, it.Body, string(dataB), it.Status, it.Priority,
		it.ProjectID, it.ParentID, it.StartAt, it.EndAt, strPtr(it.StartDate), strPtr(it.DueDate),
		it.AmountMinor, it.Currency, it.Position, it.Pinned, it.CompletedAt, it.ArchivedAt, it.DeletedAt,
		it.Version, seq, s.now, s.now)
	return err
}

func strPtr(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}

func (s *applySvc) updateItem(it *Item, seq int64) error {
	dataB, _ := json.Marshal(it.Data)
	_, err := s.tx.Exec(s.ctx, `
		UPDATE items SET type=$3, title=$4, body=$5, data=$6, status=$7, priority=$8,
			project_id=$9, parent_id=$10, start_at=$11, end_at=$12,
			start_date=$13, due_date=$14, amount_minor=$15, currency=$16,
			position=$17, pinned=$18, completed_at=$19, archived_at=$20, deleted_at=$21,
			version=$22, change_seq=$23, updated_at=$24
		WHERE workspace_id=$1 AND id=$2`,
		s.wsID, it.ID, it.Type, it.Title, it.Body, string(dataB), it.Status, it.Priority,
		it.ProjectID, it.ParentID, it.StartAt, it.EndAt, strPtr(it.StartDate), strPtr(it.DueDate),
		it.AmountMinor, it.Currency, it.Position, it.Pinned, it.CompletedAt, it.ArchivedAt, it.DeletedAt,
		it.Version, seq, s.now)
	return err
}

func (s *applySvc) validateReferences(it *Item) map[string]string {
	fields := map[string]string{}
	if it.ProjectID != nil {
		var typ string
		var deleted bool
		err := s.tx.QueryRow(s.ctx,
			`SELECT type, deleted_at IS NOT NULL FROM items WHERE workspace_id=$1 AND id=$2`,
			s.wsID, *it.ProjectID).Scan(&typ, &deleted)
		if err != nil {
			fields["projectId"] = "project not found in this workspace"
		} else if typ != "project" || deleted {
			fields["projectId"] = "projectId must reference an active project"
		} else if *it.ProjectID == it.ID {
			fields["projectId"] = "an item cannot be its own project"
		}
	}
	if it.ParentID != nil {
		if *it.ParentID == it.ID {
			fields["parentId"] = "an item cannot be its own parent"
		} else {
			var typ string
			var deleted bool
			err := s.tx.QueryRow(s.ctx,
				`SELECT type, deleted_at IS NOT NULL FROM items WHERE workspace_id=$1 AND id=$2`,
				s.wsID, *it.ParentID).Scan(&typ, &deleted)
			if err != nil {
				fields["parentId"] = "parent not found in this workspace"
			} else if deleted {
				fields["parentId"] = "parent is deleted"
			} else {
				if msg := parentTypeRule(it.Type, typ); msg != "" {
					fields["parentId"] = msg
				}
				if len(fields) == 0 || fields["parentId"] == "" {
					var cyclic bool
					err := s.tx.QueryRow(s.ctx, `
						WITH RECURSIVE anc(id) AS (
						  SELECT parent_id FROM items WHERE workspace_id=$1 AND id=$2 AND parent_id IS NOT NULL
						  UNION ALL
						  SELECT i.parent_id FROM items i JOIN anc a ON i.id = a.id
						  WHERE i.workspace_id=$1 AND i.parent_id IS NOT NULL
						) SELECT EXISTS(SELECT 1 FROM anc WHERE id=$3)`,
						s.wsID, *it.ParentID, it.ID).Scan(&cyclic)
					if err == nil && cyclic {
						fields["parentId"] = "parent cycle detected"
					}
				}
			}
		}
	}
	return fields
}

func parentTypeRule(childType, parentType string) string {
	switch childType {
	case "task":
		if parentType != "task" {
			return "task parent must be a task"
		}
	case "milestone":
		if parentType != "goal" && parentType != "project" {
			return "milestone parent must be a goal or project"
		}
	case "session":
		if parentType != "learning" {
			return "session parent must be a learning item"
		}
	}
	return ""
}

// DocumentObjectKey is the deterministic private-bucket key for a document.
func DocumentObjectKey(wsID, itemID string) string {
	return wsID + "/documents/" + itemID
}

// DocumentKeyFromItem always returns the deterministic key for the item.
// A client-writable data.objectKey must never redirect downloads,
// finalization or purge-time blob deletes at another workspace's object.
func DocumentKeyFromItem(it *Item) string {
	if it == nil {
		return ""
	}
	return DocumentObjectKey(it.WorkspaceID, it.ID)
}

// checkJournalUnique enforces one journal entry per workspace per local date.
func (s *applySvc) checkJournalUnique(it *Item) error {
	if it.Type != "journal" || it.StartDate == nil || *it.StartDate == "" {
		return nil
	}
	var exists bool
	err := s.tx.QueryRow(s.ctx, `
		SELECT EXISTS(SELECT 1 FROM items
			WHERE workspace_id=$1 AND type='journal' AND start_date=$2::date
			  AND id <> $3 AND deleted_at IS NULL)`, s.wsID, *it.StartDate, it.ID).Scan(&exists)
	if err != nil {
		return err
	}
	if exists {
		return httpx.Conflict("journal_exists", "a journal entry already exists for this date")
	}
	return nil
}

func (s *applySvc) doCreate() (json.RawMessage, error) {
	ctx := s.ctx
	def, ok := registry.ByType(s.m.Type)
	if !ok {
		return nil, httpx.Validation("unknown type", map[string]string{"type": "unknown"})
	}
	if s.m.BaseVersion != nil && *s.m.BaseVersion != 0 {
		return nil, httpx.Conflict("version_conflict", "baseVersion for create must be 0")
	}
	var existing string
	err := s.tx.QueryRow(ctx, `SELECT id::text FROM items WHERE workspace_id=$1 AND id=$2`, s.wsID, s.m.ID).Scan(&existing)
	if err == nil {
		return nil, httpx.Conflict("id_conflict", "an item with this id already exists in the workspace")
	} else if err != pgx.ErrNoRows {
		return nil, err
	}
	patch, fields := decodePatch(s.m.Patch)
	if fields != nil {
		return nil, httpx.Validation("invalid item", fields)
	}
	it := &Item{
		ID: s.m.ID, WorkspaceID: s.wsID, Type: s.m.Type,
		Data: map[string]json.RawMessage{}, Status: def.Default, Version: 1,
	}
	tagsPresent := false
	var tags []string
	if err := applyPatch(it, patch, &tagsPresent, &tags); err != nil {
		if ve, ok := err.(*httpx.APIError); ok {
			return nil, ve
		}
		return nil, err
	}
	s.normalizeDefaults(it)
	if fields := s.validateItem(it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if err := s.checkJournalUnique(it); err != nil {
		return nil, err
	}
	if fields := s.validateReferences(it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if nt, tf := NormalizeTags(tags); tf != nil {
		return nil, httpx.Validation("invalid item", tf)
	} else {
		tags = nt
	}
	if err := s.insertItem(it, s.wsSeq); err != nil {
		return nil, mapDBErr(err)
	}
	if err := s.replaceTags(it, tags); err != nil {
		return nil, err
	}
	fresh, err := s.fetch(it.ID)
	if err != nil {
		return nil, err
	}
	if err := s.revision(fresh); err != nil {
		return nil, err
	}
	if err := s.activity("create", fresh); err != nil {
		return nil, err
	}
	return fresh.JSON(), nil
}

func (s *applySvc) normalizeDefaults(it *Item) {
	it.Title = strings.TrimSpace(it.Title)
	if it.Type == "journal" {
		if it.StartDate == nil || *it.StartDate == "" {
			today := time.Now().In(locOrUTC(s.wsTZ)).Format("2006-01-02")
			it.StartDate = &today
		}
		if it.Title == "" && it.StartDate != nil {
			it.Title = *it.StartDate
		}
	}
	if it.Type == "inbox" && it.Title == "" {
		src := it.Body
		if src == "" {
			if raw, ok := it.Data["url"]; ok {
				var u string
				if json.Unmarshal(raw, &u) == nil {
					it.Title = u
				}
			}
		} else {
			it.Title = src
		}
		if it.Title == "" {
			it.Title = "Untitled capture"
		}
	}
}

func locOrUTC(name string) *time.Location {
	if loc, err := time.LoadLocation(name); err == nil {
		return loc
	}
	return time.UTC
}

func (s *applySvc) doUpdate() (json.RawMessage, error) {
	cur, err := s.fetchTyped()
	if err != nil {
		return nil, err
	}
	if cur.DeletedAt != nil {
		return nil, httpx.NotFound("item not found")
	}
	if err := s.checkBase(cur, true); err != nil {
		return nil, err
	}
	patch, fields := decodePatch(s.m.Patch)
	if fields != nil {
		return nil, httpx.Validation("invalid item", fields)
	}
	it := *cur
	it.Data = cloneData(cur.Data)
	tagsPresent := false
	var tags []string
	if err := applyPatch(&it, patch, &tagsPresent, &tags); err != nil {
		if ve, ok := err.(*httpx.APIError); ok {
			return nil, ve
		}
		return nil, err
	}
	// Completion bookkeeping when status is patched directly.
	def, _ := registry.ByType(it.Type)
	prevDone := def.IsCompletedStatus(cur.Status)
	nowDone := def.IsCompletedStatus(it.Status)
	if nowDone && !prevDone && it.CompletedAt == nil {
		it.CompletedAt = &s.now
	}
	if !nowDone && prevDone {
		it.CompletedAt = nil
	}
	it.Version = cur.Version + 1
	s.normalizeDefaults(&it)
	if fields := s.validateItem(&it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if err := s.checkJournalUnique(&it); err != nil {
		return nil, err
	}
	if fields := s.validateReferences(&it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if tagsPresent {
		if nt, tf := NormalizeTags(tags); tf != nil {
			return nil, httpx.Validation("invalid item", tf)
		} else {
			tags = nt
		}
	}
	// A PATCH straight to done on a recurring task spawns the next
	// occurrence exactly like /complete does (idempotent via the marker).
	var spawn *Item
	if it.Type == "task" && nowDone && !prevDone {
		var occKey string
		spawn, occKey = s.prepareSpawn(&it)
		if spawn != nil {
			setDataString(it.Data, spawnMarkerKey, occKey)
		}
	}
	if err := s.updateItem(&it, s.wsSeq); err != nil {
		return nil, mapDBErr(err)
	}
	if spawn != nil {
		if err := s.insertSpawn(spawn); err != nil {
			return nil, err
		}
	}
	if tagsPresent {
		if err := s.replaceTags(&it, tags); err != nil {
			return nil, err
		}
	}
	fresh, err := s.fetch(it.ID)
	if err != nil {
		return nil, err
	}
	if err := s.revision(fresh); err != nil {
		return nil, err
	}
	if err := s.activity("update", fresh); err != nil {
		return nil, err
	}
	return fresh.JSON(), nil
}

func (s *applySvc) fetchTyped() (*Item, error) {
	it, err := s.fetch(s.m.ID)
	if err != nil {
		return nil, err
	}
	if it.Type != s.m.Type {
		return nil, httpx.NotFound("item not found")
	}
	return it, nil
}

func (s *applySvc) doDelete() (json.RawMessage, error) {
	cur, err := s.fetchTyped()
	if err != nil {
		return nil, err
	}
	if err := s.checkBase(cur, true); err != nil {
		return nil, err
	}
	if cur.DeletedAt != nil {
		return cur.JSON(), nil
	}
	it := *cur
	it.DeletedAt = &s.now
	it.Version = cur.Version + 1
	if err := s.updateItem(&it, s.wsSeq); err != nil {
		return nil, err
	}
	fresh, err := s.fetch(it.ID)
	if err != nil {
		return nil, err
	}
	if err := s.activity("delete", fresh); err != nil {
		return nil, err
	}
	return fresh.JSON(), nil
}

func (s *applySvc) doRestore() (json.RawMessage, error) {
	cur, err := s.fetchTyped()
	if err != nil {
		return nil, err
	}
	if err := s.checkBase(cur, true); err != nil {
		return nil, err
	}
	if cur.DeletedAt == nil {
		return nil, httpx.Conflict("not_in_trash", "item is not in trash")
	}
	if err := s.checkJournalUnique(cur); err != nil {
		return nil, err
	}
	it := *cur
	it.DeletedAt = nil
	it.Version = cur.Version + 1
	// Restore re-validates like update: resurrecting an item whose
	// project/parent was trashed in the meantime is a clean 422, never a
	// raw trigger 500 or a silently dangling reference. Restore the
	// referenced item first, then retry.
	if fields := s.validateItem(&it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if fields := s.validateReferences(&it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if err := s.updateItem(&it, s.wsSeq); err != nil {
		return nil, mapDBErr(err)
	}
	fresh, err := s.fetch(it.ID)
	if err != nil {
		return nil, err
	}
	if err := s.revision(fresh); err != nil {
		return nil, err
	}
	if err := s.activity("restore", fresh); err != nil {
		return nil, err
	}
	return fresh.JSON(), nil
}

func (s *applySvc) doComplete() (json.RawMessage, error) {
	if s.m.Type != "task" {
		return nil, httpx.Validation("complete applies to tasks only", map[string]string{"op": "complete requires a task"})
	}
	cur, err := s.fetchTyped()
	if err != nil {
		return nil, err
	}
	if cur.DeletedAt != nil {
		return nil, httpx.NotFound("item not found")
	}
	if err := s.checkBase(cur, true); err != nil {
		return nil, err
	}
	if cur.Status == "done" && cur.CompletedAt != nil {
		return cur.JSON(), nil
	}
	// Recurring: spawn the next occurrence exactly once per anchor. The
	// marker is persisted on the source in this same transaction, so a
	// later reopen+complete (or PATCH-to-done) cannot spawn a duplicate.
	nxt, occKey := s.prepareSpawn(cur)
	it := *cur
	it.Data = cloneData(cur.Data)
	if nxt != nil {
		setDataString(it.Data, spawnMarkerKey, occKey)
	}
	it.Status = "done"
	it.CompletedAt = &s.now
	it.Version = cur.Version + 1
	if err := s.updateItem(&it, s.wsSeq); err != nil {
		return nil, err
	}
	if nxt != nil {
		if err := s.insertSpawn(nxt); err != nil {
			return nil, err
		}
	}
	fresh, err := s.fetch(it.ID)
	if err != nil {
		return nil, err
	}
	if err := s.activity("complete", fresh); err != nil {
		return nil, err
	}
	return fresh.JSON(), nil
}

func (s *applySvc) doReopen() (json.RawMessage, error) {
	if s.m.Type != "task" {
		return nil, httpx.Validation("reopen applies to tasks only", map[string]string{"op": "reopen requires a task"})
	}
	cur, err := s.fetchTyped()
	if err != nil {
		return nil, err
	}
	if cur.DeletedAt != nil {
		return nil, httpx.NotFound("item not found")
	}
	if err := s.checkBase(cur, true); err != nil {
		return nil, err
	}
	if cur.Status != "done" {
		return nil, httpx.Conflict("not_completed", "task is not completed")
	}
	it := *cur
	it.Status = registry.Types["task"].Default
	it.CompletedAt = nil
	it.Version = cur.Version + 1
	if err := s.updateItem(&it, s.wsSeq); err != nil {
		return nil, err
	}
	fresh, err := s.fetch(it.ID)
	if err != nil {
		return nil, err
	}
	if err := s.activity("reopen", fresh); err != nil {
		return nil, err
	}
	return fresh.JSON(), nil
}

func (s *applySvc) doPurge() (json.RawMessage, error) {
	cur, err := s.fetchTyped()
	if err != nil {
		return nil, err
	}
	if err := s.checkBase(cur, true); err != nil {
		return nil, err
	}
	if cur.DeletedAt == nil {
		return nil, httpx.Conflict("not_in_trash", "purge is only allowed from trash")
	}
	ctx := s.ctx
	// Nullify references with a versioned change so sync clients see them.
	// Each referrer (and the tombstone below) gets its own change_seq:
	// sharing one seq would let a paged sync client skip rows at the
	// page boundary.
	for _, col := range []string{"project_id", "parent_id"} {
		rows, err := s.tx.Query(ctx, fmt.Sprintf(
			`SELECT id::text FROM items WHERE workspace_id=$1 AND %s=$2 ORDER BY id`, col),
			s.wsID, cur.ID)
		if err != nil {
			return nil, err
		}
		var referrerIDs []string
		for rows.Next() {
			var rid string
			if err := rows.Scan(&rid); err != nil {
				rows.Close()
				return nil, err
			}
			referrerIDs = append(referrerIDs, rid)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		for _, rid := range referrerIDs {
			seq, err := s.allocSeq()
			if err != nil {
				return nil, err
			}
			if _, err := s.tx.Exec(ctx, fmt.Sprintf(
				`UPDATE items SET %s=NULL, version=version+1, change_seq=$3, updated_at=$4 WHERE workspace_id=$1 AND id=$2`,
				col), s.wsID, rid, seq, s.now); err != nil {
				return nil, err
			}
		}
	}
	tombSeq, err := s.allocSeq()
	if err != nil {
		return nil, err
	}
	objKey := ""
	if cur.Type == "document" {
		objKey = DocumentKeyFromItem(cur)
	}
	payload, _ := json.Marshal(map[string]any{
		"itemId": cur.ID, "type": cur.Type, "changeSeq": tombSeq, "objectKey": objKey,
	})
	if _, err := s.tx.Exec(ctx,
		`INSERT INTO outbox (workspace_id, kind, payload, state) VALUES ($1,'item_purged',$2,'pending')`,
		s.wsID, string(payload)); err != nil {
		return nil, err
	}
	if cur.Type == "document" && objKey != "" {
		blobPayload, _ := json.Marshal(map[string]any{
			"itemId": cur.ID, "workspaceId": s.wsID, "objectKey": objKey, "key": objKey, "changeSeq": tombSeq,
		})
		if _, err := s.tx.Exec(ctx,
			`INSERT INTO outbox (workspace_id, kind, payload, state) VALUES ($1,'blob_delete',$2,'pending')`,
			s.wsID, string(blobPayload)); err != nil {
			return nil, err
		}
	}
	if _, err := s.tx.Exec(ctx, `DELETE FROM items WHERE workspace_id=$1 AND id=$2`, s.wsID, cur.ID); err != nil {
		return nil, mapDBErr(err)
	}
	// Purge must erase content: scrub every mutation receipt captured for
	// this item (create/update/delete results embed title/body/data), so
	// neither a later replay nor a backup-bound copy resurrects it. The
	// receipts themselves stay (idempotent replay returns the scrubbed,
	// content-free result). Revisions/links/tags already cascade with
	// the item row above.
	if _, err := s.tx.Exec(ctx, `
		UPDATE mutation_receipts
		   SET result = result || '{"title":"","body":"","data":{},"purged":true}'::jsonb
		 WHERE workspace_id=$1 AND result->>'id'=$2`,
		s.wsID, cur.ID); err != nil {
		return nil, err
	}
	if err := s.activity("purge", cur); err != nil {
		return nil, err
	}
	if _, err := s.tx.Exec(ctx,
		`INSERT INTO audit_events (user_id, workspace_id, action, target, result) VALUES ($1,$2,'item.purge',$3,'ok')`,
		s.userID, s.wsID, cur.ID); err != nil {
		return nil, err
	}
	result, _ := json.Marshal(map[string]any{
		"id": cur.ID, "type": cur.Type, "workspaceId": s.wsID,
		"purged": true, "deletedAt": formatInstant(cur.DeletedAt),
	})
	return result, nil
}

func (s *applySvc) doConvert() (json.RawMessage, error) {
	cur, err := s.fetch(s.m.ID)
	if err != nil {
		return nil, err
	}
	if err := s.checkBase(cur, true); err != nil {
		return nil, err
	}
	targetDef, ok := registry.ByType(s.m.TargetType)
	if !ok || s.m.TargetType == "inbox" || s.m.TargetType == "document" {
		return nil, httpx.Validation("invalid conversion target", map[string]string{"type": "unsupported conversion target"})
	}
	if cur.Type == s.m.TargetType {
		if _, marker := cur.Data["convertedFrom"]; marker {
			return cur.JSON(), nil
		}
		return nil, httpx.Conflict("already_converted", "item already has the target type")
	}
	if cur.Type != "inbox" {
		if _, marker := cur.Data["convertedFrom"]; marker {
			return nil, httpx.Conflict("already_converted", "inbox item was already converted")
		}
		return nil, httpx.Validation("convert applies to inbox items only", map[string]string{"type": "must be inbox"})
	}
	if cur.DeletedAt != nil {
		return nil, httpx.NotFound("item not found")
	}
	it := *cur
	it.Type = s.m.TargetType
	it.Status = targetDef.Default
	it.Data = cloneData(cur.Data)
	setDataString(it.Data, "convertedFrom", "inbox")
	setDataString(it.Data, "convertedType", s.m.TargetType)
	setDataString(it.Data, "convertedId", cur.ID)
	it.Version = cur.Version + 1
	s.normalizeDefaults(&it)
	if fields := s.validateItem(&it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if err := s.checkJournalUnique(&it); err != nil {
		return nil, err
	}
	if fields := s.validateReferences(&it); len(fields) > 0 {
		return nil, httpx.Validation("invalid item", fields)
	}
	if err := s.updateItem(&it, s.wsSeq); err != nil {
		return nil, mapDBErr(err)
	}
	fresh, err := s.fetch(it.ID)
	if err != nil {
		return nil, err
	}
	if err := s.revision(fresh); err != nil {
		return nil, err
	}
	if err := s.activity("convert", fresh); err != nil {
		return nil, err
	}
	return fresh.JSON(), nil
}

// spawnMarkerKey records, on the completed source task, which next
// occurrence was already spawned from it. Completion of a recurring task
// (via /complete or a PATCH to done) spawns exactly that occurrence once;
// reopening and completing again must not spawn a duplicate.
const spawnMarkerKey = "recurrenceSpawnedFor"

func occurrenceKey(it *Item) string {
	switch {
	case it.DueDate != nil && *it.DueDate != "":
		return "due:" + *it.DueDate
	case it.StartDate != nil && *it.StartDate != "":
		return "startDate:" + *it.StartDate
	case it.StartAt != nil:
		return "startAt:" + it.StartAt.UTC().Format(time.RFC3339)
	default:
		return ""
	}
}

func spawnedFor(it *Item) string {
	if it == nil || it.Data == nil {
		return ""
	}
	raw, ok := it.Data[spawnMarkerKey]
	if !ok {
		return ""
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return ""
	}
	return s
}

// prepareSpawn computes the next occurrence to spawn from src, or nil when
// the rule does not produce one or this occurrence was already spawned.
// Dangling references (trashed/invalid project or parent) are dropped on
// the spawn instead of failing the completion. The caller persists
// occKey on the source via setDataString(src.Data, spawnMarkerKey, occKey)
// in the same transaction as the source update.
func (s *applySvc) prepareSpawn(src *Item) (*Item, string) {
	nxt := NextOccurrence(src, s.wsTZ)
	if nxt == nil {
		return nil, ""
	}
	key := occurrenceKey(nxt)
	if key == "" || spawnedFor(src) == key {
		return nil, ""
	}
	delete(nxt.Data, spawnMarkerKey)
	if fields := s.validateReferences(nxt); len(fields) > 0 {
		if _, bad := fields["projectId"]; bad {
			nxt.ProjectID = nil
		}
		if _, bad := fields["parentId"]; bad {
			nxt.ParentID = nil
		}
	}
	if fields := s.validateItem(nxt); len(fields) > 0 {
		return nil, ""
	}
	return nxt, key
}

// insertSpawn writes the next occurrence with its own change_seq.
func (s *applySvc) insertSpawn(nxt *Item) error {
	seq, err := s.allocSeq()
	if err != nil {
		return err
	}
	nxt.CreatedAt = s.now
	nxt.UpdatedAt = s.now
	if err := s.insertItem(nxt, seq); err != nil {
		return mapDBErr(err)
	}
	if err := s.replaceTags(nxt, nxt.Tags); err != nil {
		return err
	}
	return s.activity("create", nxt)
}

func setDataString(data map[string]json.RawMessage, key, val string) {
	b, _ := json.Marshal(val)
	data[key] = b
}

func cloneData(in map[string]json.RawMessage) map[string]json.RawMessage {
	out := make(map[string]json.RawMessage, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

var patchKeys = map[string]bool{
	"title": true, "body": true, "data": true, "status": true, "priority": true,
	"projectId": true, "parentId": true, "startAt": true, "endAt": true,
	"startDate": true, "dueDate": true, "amountMinor": true, "currency": true,
	"position": true, "pinned": true, "tags": true, "archivedAt": true,
}

func decodePatch(raw json.RawMessage) (map[string]json.RawMessage, map[string]string) {
	if len(raw) == 0 || string(raw) == "null" {
		return map[string]json.RawMessage{}, nil
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, map[string]string{"patch": "must be an object"}
	}
	fields := map[string]string{}
	for k := range m {
		if !patchKeys[k] {
			fields[k] = "unknown field"
		}
	}
	if len(fields) > 0 {
		return nil, fields
	}
	return m, nil
}

func applyPatch(it *Item, patch map[string]json.RawMessage, tagsPresent *bool, tags *[]string) error {
	fields := map[string]string{}
	strField := func(key string) (*string, bool) {
		raw, ok := patch[key]
		if !ok {
			return nil, false
		}
		if string(raw) == "null" {
			return nil, true
		}
		var s string
		if json.Unmarshal(raw, &s) != nil {
			fields[key] = "must be a string"
			return nil, true
		}
		return &s, true
	}
	instField := func(key string) (*time.Time, bool) {
		s, present := strField(key)
		if !present || s == nil {
			return nil, present
		}
		t, err := time.Parse(time.RFC3339Nano, *s)
		if err != nil {
			fields[key] = "must be an RFC3339 instant"
			return nil, true
		}
		u := t.UTC().Truncate(time.Second)
		return &u, true
	}
	for key := range patch {
		switch key {
		case "title":
			if s, ok := strField("title"); ok && s != nil {
				it.Title = *s
			} else if ok {
				fields["title"] = "must not be null"
			}
		case "body":
			if s, ok := strField("body"); ok {
				if s == nil {
					it.Body = ""
				} else {
					it.Body = *s
				}
			}
		case "status":
			if s, ok := strField("status"); ok && s != nil {
				it.Status = *s
			} else if ok {
				fields["status"] = "must not be null"
			}
		case "priority":
			var n int
			if json.Unmarshal(patch[key], &n) != nil {
				fields["priority"] = "must be an integer"
			} else {
				it.Priority = n
			}
		case "projectId":
			if s, ok := strField("projectId"); ok {
				it.ProjectID = s
			}
		case "parentId":
			if s, ok := strField("parentId"); ok {
				it.ParentID = s
			}
		case "startAt":
			if t, ok := instField("startAt"); ok {
				it.StartAt = t
			}
		case "endAt":
			if t, ok := instField("endAt"); ok {
				it.EndAt = t
			}
		case "archivedAt":
			if t, ok := instField("archivedAt"); ok {
				it.ArchivedAt = t
			}
		case "startDate":
			if s, ok := strField("startDate"); ok {
				it.StartDate = s
			}
		case "dueDate":
			if s, ok := strField("dueDate"); ok {
				it.DueDate = s
			}
		case "amountMinor":
			if string(patch[key]) == "null" {
				it.AmountMinor = nil
			} else {
				var n int64
				if json.Unmarshal(patch[key], &n) != nil {
					fields["amountMinor"] = "must be an integer"
				} else {
					it.AmountMinor = &n
				}
			}
		case "currency":
			if s, ok := strField("currency"); ok {
				it.Currency = s
			}
		case "position":
			if string(patch[key]) == "null" {
				it.Position = nil
			} else {
				var f float64
				if json.Unmarshal(patch[key], &f) != nil {
					fields["position"] = "must be a number"
				} else {
					it.Position = &f
				}
			}
		case "pinned":
			var b bool
			if json.Unmarshal(patch[key], &b) != nil {
				fields["pinned"] = "must be a boolean"
			} else {
				it.Pinned = b
			}
		case "data":
			if string(patch[key]) == "null" {
				it.Data = map[string]json.RawMessage{}
			} else {
				var dm map[string]json.RawMessage
				if json.Unmarshal(patch[key], &dm) != nil {
					fields["data"] = "must be an object"
				} else {
					if it.Data == nil {
						it.Data = map[string]json.RawMessage{}
					}
					for k, v := range dm {
						if string(v) == "null" {
							delete(it.Data, k)
						} else {
							it.Data[k] = v
						}
					}
				}
			}
		case "tags":
			*tagsPresent = true
			var arr []string
			if string(patch[key]) == "null" {
				*tags = []string{}
			} else if json.Unmarshal(patch[key], &arr) != nil {
				fields["tags"] = "must be an array of strings"
			} else {
				*tags = arr
			}
		}
	}
	if len(fields) > 0 {
		return httpx.Validation("invalid item", fields)
	}
	return nil
}

func (s *applySvc) validateItem(it *Item) map[string]string {
	fields := map[string]string{}
	def, ok := registry.ByType(it.Type)
	if !ok {
		fields["type"] = "unknown type"
		return fields
	}
	it.Title = strings.TrimSpace(it.Title)
	if it.Title == "" {
		fields["title"] = "title is required"
	}
	if len(it.Title) > 500 {
		fields["title"] = "must be <= 500 chars"
	}
	if len(it.Body) > 200000 {
		fields["body"] = "must be <= 200000 chars"
	}
	if !def.ValidStatus(it.Status) {
		fields["status"] = "invalid status for type " + it.Type
	}
	if it.Priority < 0 || it.Priority > 3 {
		fields["priority"] = "must be between 0 and 3"
	}
	if it.Currency != nil && !registry.ValidCurrency(*it.Currency) {
		fields["currency"] = "must be a 3-letter uppercase code"
	}
	if it.StartAt != nil && it.EndAt != nil && it.EndAt.Before(*it.StartAt) {
		fields["endAt"] = "must be >= startAt"
	}
	for _, d := range []struct {
		key string
		val *string
	}{{"startDate", it.StartDate}, {"dueDate", it.DueDate}} {
		if d.val != nil {
			if _, err := registry.ParseDate(*d.val); err != nil {
				fields[d.key] = "must be YYYY-MM-DD"
			}
		}
	}
	if it.Position != nil && (it.Position != it.Position || *it.Position > 1e308 || *it.Position < -1e308) {
		fields["position"] = "must be finite"
	}
	for k, v := range registry.ValidateData(it.Type, it.Data) {
		fields["data."+k] = v
	}
	switch it.Type {
	case "task":
		if _, _, hasRec := registry.ParseRecurrence(it.Data); hasRec {
			if it.StartAt == nil && it.DueDate == nil && it.StartDate == nil {
				fields["data.recurrence"] = "recurring tasks need a due or start date"
			}
		}
	case "event":
		if it.StartAt == nil && it.StartDate == nil {
			fields["startAt"] = "event needs a start instant or start date"
		}
		if it.EndAt != nil && it.StartAt == nil {
			fields["endAt"] = "endAt requires startAt"
		}
		if raw, ok := it.Data["endDate"]; ok && string(raw) != "null" {
			var endDate string
			if json.Unmarshal(raw, &endDate) == nil && it.StartDate != nil {
				if _, err := registry.ParseDate(endDate); err == nil && endDate < *it.StartDate {
					fields["data.endDate"] = "must be >= startDate"
				}
			}
		}
	case "document":
		if it.Status == "ready" {
			if raw, ok := it.Data["sha256"]; !ok || string(raw) == "null" {
				fields["data.sha256"] = "required for ready documents"
			}
			_, hasSize := it.Data["size"]
			_, hasSizeBytes := it.Data["sizeBytes"]
			if !hasSize && !hasSizeBytes {
				fields["data.size"] = "required for ready documents"
			}
		}
	case "bookmark":
		if _, present := it.Data["url"]; !present {
			fields["data.url"] = "url is required for bookmarks"
		}
	case "expense":
		if it.AmountMinor == nil {
			fields["amountMinor"] = "required for expenses"
		}
		if it.Currency == nil {
			fields["currency"] = "required for expenses"
		}
		if _, present := it.Data["kind"]; !present {
			fields["data.kind"] = "required for expenses"
		}
		if it.AmountMinor != nil && *it.AmountMinor < 0 && it.Data != nil {
			if raw, ok := it.Data["kind"]; ok {
				var k string
				if json.Unmarshal(raw, &k) == nil && k == "income" {
					fields["amountMinor"] = "must be >= 0 for income"
				}
			}
		}
	}
	seen := map[string]bool{}
	_ = seen
	return fields
}

// NormalizeTags validates and de-duplicates a tag list.
func NormalizeTags(names []string) ([]string, map[string]string) {
	fields := map[string]string{}
	if len(names) > 50 {
		return nil, map[string]string{"tags": "at most 50 tags"}
	}
	out := []string{}
	seen := map[string]bool{}
	for _, n := range names {
		display, normalized := registry.NormalizeTagName(n)
		if display == "" || len(display) > 100 {
			fields["tags"] = "each tag must be 1-100 chars"
			return nil, fields
		}
		if !seen[normalized] {
			seen[normalized] = true
			out = append(out, display)
		}
	}
	sort.Strings(out)
	return out, nil
}

func mapDBErr(err error) error {
	if err == nil {
		return nil
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "items_journal_date_unique"), strings.Contains(msg, "journal_exists"):
		return httpx.Conflict("journal_exists", "a journal entry already exists for this date")
	case strings.Contains(msg, "items_status_per_type"), strings.Contains(msg, "23514"):
		return httpx.Validation("invalid item", nil)
	case strings.Contains(msg, "items_project_check"), strings.Contains(msg, "project_id must reference"):
		return httpx.Validation("invalid item", map[string]string{"projectId": "must reference a project in this workspace"})
	case strings.Contains(msg, "items_project_fk"), strings.Contains(msg, "items_parent_fk"):
		return httpx.Validation("invalid item", map[string]string{"projectId": "reference not found in this workspace"})
	case strings.Contains(msg, "links_unique_edge"):
		return httpx.Conflict("link_exists", "link already exists")
	case strings.Contains(msg, "links_not_self"):
		return httpx.Validation("invalid link", map[string]string{"targetId": "source and target must differ"})
	default:
		return err
	}
}

// MapDBErr exported for handlers using the same rule set.
func MapDBErr(err error) error { return mapDBErr(err) }
