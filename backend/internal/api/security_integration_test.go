//go:build integration

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"akashi/backend/internal/store"
)

func recurTaskBody(title, due string) map[string]any {
	return map[string]any{
		"title": title, "dueDate": due,
		"data": map[string]any{"recurrence": map[string]any{"rrule": "FREQ=WEEKLY", "timezone": "Asia/Manila"}},
	}
}

func itemVersion(t *testing.T, token, wsID, collection, id string) int {
	t.Helper()
	return int(getItem(t, token, wsID, collection, id)["version"].(float64))
}

func trashedVersion(t *testing.T, token, wsID, collection, id string) int {
	t.Helper()
	r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/%s/%s?trash=true", wsID, collection, id), token, nil, nil)
	if r.status != 200 {
		t.Fatalf("get trashed: %d %s", r.status, r.body)
	}
	return int(r.json(t)["version"].(float64))
}

func workspaceSeq(t *testing.T, wsID string) int64 {
	t.Helper()
	var seq int64
	if err := testOwnerPool.QueryRow(context.Background(),
		`SELECT change_seq FROM workspaces WHERE id=$1`, wsID).Scan(&seq); err != nil {
		t.Fatal(err)
	}
	return seq
}

// collectSyncChanges pages sync/changes with limit=1 to exhaustion and
// returns every delivered change keyed by item id.
func collectSyncChanges(t *testing.T, token, wsID string, since int64) []map[string]any {
	t.Helper()
	var out []map[string]any
	for page := 0; page < 50; page++ {
		r := request(t, "GET",
			fmt.Sprintf("/api/v1/workspaces/%s/sync/changes?since=%d&limit=1", wsID, since), token, nil, nil)
		if r.status != 200 {
			t.Fatalf("sync changes page %d: %d %s", page, r.status, r.body)
		}
		m := r.json(t)
		changes, _ := m["changes"].([]any)
		if len(changes) == 0 {
			break
		}
		for _, c := range changes {
			out = append(out, c.(map[string]any))
		}
		next := int64(m["nextSince"].(float64))
		if next <= since {
			break
		}
		since = next
	}
	return out
}

func changeItemIDs(changes []map[string]any) map[string]bool {
	ids := map[string]bool{}
	for _, c := range changes {
		if it, ok := c["item"].(map[string]any); ok {
			if id, ok := it["id"].(string); ok {
				ids[id] = true
			}
		}
	}
	return ids
}

// Finding 1: complete+spawn share one change_seq at HEAD; paging with
// limit=1 must still deliver both rows.
func TestSecuritySyncPagingRecurringComplete(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Sync Recur")
	wsID := ws["id"].(string)
	task := createItem(t, ownerToken, wsID, "tasks", recurTaskBody("Weekly sync", "2026-12-20"))
	r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/complete", wsID, task["id"]),
		ownerToken, map[string]any{"version": 1}, nil)
	if r.status != 200 {
		t.Fatalf("complete: %d %s", r.status, r.body)
	}
	var spawnedID string
	for _, it := range listItems(t, ownerToken, wsID, "tasks", "") {
		if it["id"] != task["id"] {
			spawnedID = it["id"].(string)
		}
	}
	if spawnedID == "" {
		t.Fatal("no spawned occurrence")
	}
	ids := changeItemIDs(collectSyncChanges(t, ownerToken, wsID, 0))
	if !ids[task["id"].(string)] {
		t.Fatalf("completed task missing from sync feed: %v", ids)
	}
	if !ids[spawnedID] {
		t.Fatalf("spawned occurrence %s lost by sync paging: %v", spawnedID, ids)
	}
}

// Finding 1: purge tombstone + nullified referrers share one seq at HEAD.
func TestSecuritySyncPagingPurgeReferrers(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Sync Purge")
	wsID := ws["id"].(string)
	proj := createItem(t, ownerToken, wsID, "projects", map[string]any{"title": "Purge P"})
	c1 := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Child 1", "projectId": proj["id"]})
	c2 := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Child 2", "projectId": proj["id"]})
	since := workspaceSeq(t, wsID)
	r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/projects/%s?version=1", wsID, proj["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("delete project: %d %s", r.status, r.body)
	}
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/projects/%s/purge", wsID, proj["id"]),
		ownerToken, map[string]any{"version": 2}, nil)
	if r.status != 200 {
		t.Fatalf("purge project: %d %s", r.status, r.body)
	}
	ids := changeItemIDs(collectSyncChanges(t, ownerToken, wsID, since))
	for _, want := range []string{proj["id"].(string), c1["id"].(string), c2["id"].(string)} {
		if !ids[want] {
			t.Fatalf("purge-affected item %s lost by sync paging: %v", want, ids)
		}
	}
}

// Finding 8: simple ops and convert require baseVersion.
func TestSecuritySimpleOpsRequireVersion(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Version")
	wsID := ws["id"].(string)
	task := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Versioned"})
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/reopen", wsID, task["id"]), ownerToken, map[string]any{}, nil); r.status != 422 {
		t.Fatalf("reopen without version: %d %s", r.status, r.body)
	}
	r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s?version=1", wsID, task["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("delete: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/restore", wsID, task["id"]), ownerToken, map[string]any{}, nil); r.status != 422 {
		t.Fatalf("restore without version: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/restore", wsID, task["id"]), ownerToken, map[string]any{"version": 2}, nil); r.status != 200 {
		t.Fatalf("restore with version: %d %s", r.status, r.body)
	}
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s?version=3", wsID, task["id"]), ownerToken, nil, nil); r.status != 200 {
		t.Fatalf("re-delete: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/purge", wsID, task["id"]), ownerToken, map[string]any{}, nil); r.status != 422 {
		t.Fatalf("purge without version: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/purge", wsID, task["id"]), ownerToken, map[string]any{"version": 4}, nil); r.status != 200 {
		t.Fatalf("purge with version: %d %s", r.status, r.body)
	}
	inbox := createItem(t, ownerToken, wsID, "inbox", map[string]any{"title": "Convert me"})
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/inbox/%s/convert", wsID, inbox["id"]),
		ownerToken, map[string]any{"type": "note"}, nil); r.status != 422 {
		t.Fatalf("convert without version: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/inbox/%s/convert", wsID, inbox["id"]),
		ownerToken, map[string]any{"type": "note", "version": 1}, nil); r.status != 200 {
		t.Fatalf("convert with version: %d %s", r.status, r.body)
	}
}

// Finding 8: reopen+complete must not spawn a duplicate occurrence, and
// PATCH-to-done must spawn exactly once.
func TestSecurityRecurrenceSpawnIdempotent(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Recur Idem")
	wsID := ws["id"].(string)
	countSpawned := func(due string) int {
		n := 0
		for _, it := range listItems(t, ownerToken, wsID, "tasks", "") {
			if it["dueDate"] == due {
				n++
			}
		}
		return n
	}
	task := createItem(t, ownerToken, wsID, "tasks", recurTaskBody("Idempotent weekly", "2026-12-20"))
	base := fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s", wsID, task["id"])
	if r := request(t, "POST", base+"/complete", ownerToken, map[string]any{}, nil); r.status != 422 {
		t.Fatalf("complete without version: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", base+"/complete", ownerToken, map[string]any{"version": 1}, nil); r.status != 200 {
		t.Fatalf("complete: %d %s", r.status, r.body)
	}
	if got := countSpawned("2026-12-27"); got != 1 {
		t.Fatalf("spawned after complete = %d, want 1", got)
	}
	ver := itemVersion(t, ownerToken, wsID, "tasks", task["id"].(string))
	if r := request(t, "POST", base+"/reopen", ownerToken, map[string]any{"version": ver}, nil); r.status != 200 {
		t.Fatalf("reopen: %d %s", r.status, r.body)
	}
	ver = itemVersion(t, ownerToken, wsID, "tasks", task["id"].(string))
	if r := request(t, "POST", base+"/complete", ownerToken, map[string]any{"version": ver}, nil); r.status != 200 {
		t.Fatalf("re-complete: %d %s", r.status, r.body)
	}
	if got := countSpawned("2026-12-27"); got != 1 {
		t.Fatalf("duplicate spawn after reopen+complete = %d, want 1", got)
	}

	ws2 := makeWorkspace(t, ownerToken, "Sec Patch Done")
	ws2ID := ws2["id"].(string)
	t2 := createItem(t, ownerToken, ws2ID, "tasks", recurTaskBody("Patch done weekly", "2027-01-03"))
	if r := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s", ws2ID, t2["id"]),
		ownerToken, map[string]any{"status": "done", "version": 1}, nil); r.status != 200 {
		t.Fatalf("patch done: %d %s", r.status, r.body)
	}
	spawned := 0
	for _, it := range listItems(t, ownerToken, ws2ID, "tasks", "") {
		if it["dueDate"] == "2027-01-10" {
			spawned++
		}
	}
	if spawned != 1 {
		t.Fatalf("PATCH-to-done spawned %d, want 1", spawned)
	}
	ver = itemVersion(t, ownerToken, ws2ID, "tasks", t2["id"].(string))
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/complete", ws2ID, t2["id"]),
		ownerToken, map[string]any{"version": ver}, nil); r.status != 200 {
		t.Fatalf("complete after patch-done: %d %s", r.status, r.body)
	}
	spawned = 0
	for _, it := range listItems(t, ownerToken, ws2ID, "tasks", "") {
		if it["dueDate"] == "2027-01-10" {
			spawned++
		}
	}
	if spawned != 1 {
		t.Fatalf("complete after patch-done spawned total %d, want 1", spawned)
	}
}

// Finding 9: restore must not resurrect references to deleted items, and
// spawning must not fail or copy dangling references.
func TestSecurityRestoreAndSpawnDanglingReferences(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Dangling")
	wsID := ws["id"].(string)
	// Parent variant.
	parent := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Parent"})
	child := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Child", "parentId": parent["id"]})
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s?version=1", wsID, child["id"]), ownerToken, nil, nil); r.status != 200 {
		t.Fatalf("delete child: %d %s", r.status, r.body)
	}
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s?version=1", wsID, parent["id"]), ownerToken, nil, nil); r.status != 200 {
		t.Fatalf("delete parent: %d %s", r.status, r.body)
	}
	r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/restore", wsID, child["id"]),
		ownerToken, map[string]any{"version": 2}, nil)
	if r.status != 422 {
		t.Fatalf("restore child under trashed parent: %d %s, want 422", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/restore", wsID, parent["id"]),
		ownerToken, map[string]any{"version": 2}, nil); r.status != 200 {
		t.Fatalf("restore parent: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/restore", wsID, child["id"]),
		ownerToken, map[string]any{"version": 2}, nil); r.status != 200 {
		t.Fatalf("restore child after parent: %d %s", r.status, r.body)
	}
	// Project variant: clean 422, never a raw 500.
	proj := createItem(t, ownerToken, wsID, "projects", map[string]any{"title": "Dangling P"})
	ptask := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "P task", "projectId": proj["id"]})
	_ = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s?version=1", wsID, ptask["id"]), ownerToken, nil, nil)
	_ = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/projects/%s?version=1", wsID, proj["id"]), ownerToken, nil, nil)
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/restore", wsID, ptask["id"]),
		ownerToken, map[string]any{"version": 2}, nil)
	if r.status != 422 {
		t.Fatalf("restore under trashed project: %d %s, want 422", r.status, r.body)
	}
	// Spawn with trashed project: completion succeeds, spawn drops project.
	proj2 := createItem(t, ownerToken, wsID, "projects", map[string]any{"title": "Spawn P"})
	rec := createItem(t, ownerToken, wsID, "tasks", map[string]any{
		"title": "Spawn task", "dueDate": "2026-12-20", "projectId": proj2["id"],
		"data": map[string]any{"recurrence": map[string]any{"rrule": "FREQ=WEEKLY", "timezone": "Asia/Manila"}},
	})
	_ = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/projects/%s?version=1", wsID, proj2["id"]), ownerToken, nil, nil)
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/complete", wsID, rec["id"]),
		ownerToken, map[string]any{"version": 1}, nil); r.status != 200 {
		t.Fatalf("complete with trashed project: %d %s", r.status, r.body)
	}
	found := false
	for _, it := range listItems(t, ownerToken, wsID, "tasks", "") {
		if it["dueDate"] == "2026-12-27" && it["id"] != rec["id"] {
			found = true
			if it["projectId"] != nil {
				t.Fatalf("spawned occurrence kept trashed projectId: %v", it["projectId"])
			}
		}
	}
	if !found {
		t.Fatal("spawned occurrence missing after complete with trashed project")
	}
}

// Finding 7: purge scrubs content from mutation receipts.
func TestSecurityPurgeScrubsMutationReceipts(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Purge Scrub")
	wsID := ws["id"].(string)
	key := "sec-purge-" + store.NewUUID()
	body := map[string]any{"title": "SecretTitleXYZ", "body": "SECRET-BODY-XYZ"}
	r := request(t, "POST", "/api/v1/workspaces/"+wsID+"/notes", ownerToken, body,
		map[string]string{"Idempotency-Key": key})
	if r.status != 201 {
		t.Fatalf("create: %d %s", r.status, r.body)
	}
	id := r.json(t)["id"].(string)
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s?version=1", wsID, id), ownerToken, nil, nil); r.status != 200 {
		t.Fatalf("delete: %d %s", r.status, r.body)
	}
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/purge", wsID, id),
		ownerToken, map[string]any{"version": 2}, nil); r.status != 200 {
		t.Fatalf("purge: %d %s", r.status, r.body)
	}
	var leaked int
	if err := testOwnerPool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM mutation_receipts WHERE workspace_id=$1 AND result::text LIKE '%SECRET-BODY-XYZ%'`,
		wsID).Scan(&leaked); err != nil {
		t.Fatal(err)
	}
	if leaked != 0 {
		t.Fatalf("purge left %d receipt(s) containing purged body", leaked)
	}
	r = request(t, "POST", "/api/v1/workspaces/"+wsID+"/notes", ownerToken, body,
		map[string]string{"Idempotency-Key": key})
	if strings.Contains(string(r.body), "SECRET-BODY-XYZ") || strings.Contains(string(r.body), "SecretTitleXYZ") {
		t.Fatalf("replay after purge returned purged content: %d %s", r.status, r.body)
	}
}

// Finding 3: RLS backstop as akashi_app.
func TestSecurityRLSAsAppRole(t *testing.T) {
	ctx := context.Background()
	ws := makeWorkspace(t, ownerToken, "Sec RLS")
	wsID := ws["id"].(string)
	foreign := makeWorkspace(t, ownerToken, "Sec RLS Foreign")
	if _, err := testOwnerPool.Exec(ctx,
		`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'member') ON CONFLICT DO NOTHING`,
		wsID, secondInternalID); err != nil {
		t.Fatal(err)
	}
	issuer := os.Getenv("AUTH_ISSUER")
	// Member must not be able to take ownership of the workspace at SQL level.
	tx, err := testAppPool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `SELECT set_config('app.user_id',$1,true), set_config('app.subject',$2,true), set_config('app.issuer',$3,true)`,
		secondInternalID, secondSub, issuer); err != nil {
		t.Fatal(err)
	}
	tag, err := tx.Exec(ctx, `UPDATE workspaces SET owner_id=$1 WHERE id=$2`, secondInternalID, wsID)
	if err != nil {
		t.Fatalf("member workspace update errored instead of filtering: %v", err)
	}
	if tag.RowsAffected() != 0 {
		t.Fatalf("member updated workspace owner at SQL level (%d rows)", tag.RowsAffected())
	}
	tx.Rollback(ctx)
	// Member must not be able to join a foreign workspace as owner.
	tx, err = testAppPool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = tx.Exec(ctx, `SELECT set_config('app.user_id',$1,true), set_config('app.subject',$2,true), set_config('app.issuer',$3,true)`,
		secondInternalID, secondSub, issuer)
	if _, err := tx.Exec(ctx,
		`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner')`,
		foreign["id"], secondInternalID); err == nil {
		t.Fatal("member self-joined foreign workspace as owner at SQL level")
	}
	tx.Rollback(ctx)
	// A second issuer reusing a subject must see no user row.
	tx, err = testAppPool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = tx.Exec(ctx, `SELECT set_config('app.user_id',$1,true), set_config('app.subject',$2,true), set_config('app.issuer',$3,true)`,
		store.NewUUID(), secondSub, "https://foreign-issuer.example")
	var n int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM users WHERE subject=$1`, secondSub).Scan(&n); err != nil {
		t.Fatal(err)
	}
	tx.Rollback(ctx)
	if n != 0 {
		t.Fatalf("foreign-issuer session saw %d user row(s) for subject", n)
	}
	// Member writes through the API still work (seq bump path).
	createItem(t, secondToken, wsID, "tasks", map[string]any{"title": "Member write after RLS"})
}

// Finding 4 at HTTP level (real signing key).
func TestSecurityRoleClaimsRejectedHTTP(t *testing.T) {
	if realSigningKey == nil {
		t.Skip("no real signing key in test env")
	}
	now := time.Now()
	base := jwt.MapClaims{
		"iss": os.Getenv("AUTH_ISSUER"), "aud": "authenticated", "sub": ownerSub,
		"exp": now.Add(time.Hour).Unix(), "iat": now.Unix(), "email": ownerEmail,
	}
	clone := func(extra map[string]any) jwt.MapClaims {
		m := jwt.MapClaims{}
		for k, v := range base {
			m[k] = v
		}
		for k, v := range extra {
			m[k] = v
		}
		return m
	}
	for name, claims := range map[string]jwt.MapClaims{
		"service_role with sub": clone(map[string]any{"role": "service_role"}),
		"anonymous":             clone(map[string]any{"role": "authenticated", "is_anonymous": true}),
		"unverified email":      clone(map[string]any{"role": "authenticated", "email_verified": false}),
	} {
		if r := request(t, "GET", "/api/v1/me", signReal(claims), nil, nil); r.status != 401 {
			t.Fatalf("%s: got %d, want 401 (%s)", name, r.status, r.body)
		}
	}
	if r := request(t, "GET", "/api/v1/me", signReal(clone(map[string]any{"role": "authenticated"})), nil, nil); r.status != 200 {
		t.Fatalf("authenticated role: %d %s", r.status, r.body)
	}
}

// Finding 10a: concurrent identical creates replay instead of 500.
func TestSecurityConcurrentDuplicateCreate(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Concurrent")
	wsID := ws["id"].(string)
	for attempt := 0; attempt < 5; attempt++ {
		key := store.NewUUID()
		type outcome struct {
			status int
			id     string
		}
		start := make(chan struct{})
		results := make(chan outcome, 2)
		do := func() {
			<-start
			req, err := http.NewRequest("POST",
				testServerURL+"/api/v1/workspaces/"+wsID+"/tasks",
				strings.NewReader(`{"title":"ConcurrentDup"}`))
			if err != nil {
				results <- outcome{status: -1}
				return
			}
			req.Header.Set("Authorization", "Bearer "+ownerToken)
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Idempotency-Key", key)
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				results <- outcome{status: -1}
				return
			}
			defer res.Body.Close()
			b, _ := io.ReadAll(res.Body)
			var m map[string]any
			_ = json.Unmarshal(b, &m)
			id, _ := m["id"].(string)
			results <- outcome{status: res.StatusCode, id: id}
		}
		go do()
		go do()
		close(start)
		o1, o2 := <-results, <-results
		if o1.status < 200 || o1.status >= 300 || o2.status < 200 || o2.status >= 300 {
			t.Fatalf("attempt %d: concurrent duplicate statuses %d/%d, want both 2xx", attempt, o1.status, o2.status)
		}
		if o1.id == "" || o1.id != o2.id {
			t.Fatalf("attempt %d: concurrent duplicates returned ids %q/%q", attempt, o1.id, o2.id)
		}
	}
}

// Finding 10c: concurrent first-time provisioning for the same subject.
func TestSecurityConcurrentFirstLoginProvisioning(t *testing.T) {
	ctx := context.Background()
	issuer := os.Getenv("AUTH_ISSUER")
	subject := store.NewUUID()
	type outcome struct {
		id      string
		created bool
		err     error
	}
	start := make(chan struct{})
	results := make(chan outcome, 8)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			u, created, err := store.EnsureUser(ctx, testAppPool, issuer, subject, ownerEmail, ownerEmail)
			id := ""
			if u != nil {
				id = u.ID
			}
			results <- outcome{id: id, created: created, err: err}
		}()
	}
	close(start)
	wg.Wait()
	close(results)
	createdCount := 0
	var wantID string
	for o := range results {
		if o.err != nil {
			t.Fatalf("concurrent EnsureUser failed: %v", o.err)
		}
		if wantID == "" {
			wantID = o.id
		} else if o.id != wantID {
			t.Fatalf("concurrent EnsureUser returned differing ids %q vs %q", wantID, o.id)
		}
		if o.created {
			createdCount++
		}
	}
	if createdCount != 1 {
		t.Fatalf("provisioned %d times, want exactly 1", createdCount)
	}
}

// Finding 10: link writes serialize on the workspace row and bump seq.
func TestSecurityLinkWritesBumpChangeSeq(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Link Seq")
	wsID := ws["id"].(string)
	a := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "Link A"})
	b := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "Link B"})
	before := workspaceSeq(t, wsID)
	r := request(t, "POST", "/api/v1/workspaces/"+wsID+"/links", ownerToken, map[string]any{
		"sourceId": a["id"], "targetId": b["id"], "relation": "related",
	}, nil)
	if r.status != 201 {
		t.Fatalf("create link: %d %s", r.status, r.body)
	}
	linkID := r.json(t)["id"].(string)
	if got := workspaceSeq(t, wsID); got <= before {
		t.Fatalf("link create did not bump change_seq (%d -> %d)", before, got)
	}
	mid := workspaceSeq(t, wsID)
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/links/%s", wsID, linkID), ownerToken, nil, nil); r.status != 204 {
		t.Fatalf("delete link: %d %s", r.status, r.body)
	}
	if got := workspaceSeq(t, wsID); got <= mid {
		t.Fatalf("link delete did not bump change_seq (%d -> %d)", mid, got)
	}
}

// Finding 6: revisions list bounded+paginated, retention capped.
func TestSecurityRevisionsBoundedAndPruned(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Revisions")
	wsID := ws["id"].(string)
	note := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "RevDoc", "body": "v1"})
	ver := 1
	for i := 0; i < 105; i++ {
		r := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s", wsID, note["id"]),
			ownerToken, map[string]any{"title": fmt.Sprintf("RevDoc %d", i), "version": ver}, nil)
		if r.status != 200 {
			t.Fatalf("patch %d: %d %s", i, r.status, r.body)
		}
		ver = int(r.json(t)["version"].(float64))
	}
	var count int
	if err := testOwnerPool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM revisions WHERE workspace_id=$1 AND item_id=$2`, wsID, note["id"]).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count > 100 {
		t.Fatalf("revision retention: %d rows kept, want <= 100", count)
	}
	r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/revisions?limit=5", wsID, note["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("list revisions: %d %s", r.status, r.body)
	}
	m := r.json(t)
	revs, _ := m["revisions"].([]any)
	if len(revs) != 5 {
		t.Fatalf("revisions page = %d, want 5", len(revs))
	}
	cursor, _ := m["nextCursor"].(string)
	if cursor == "" {
		t.Fatal("revisions page missing nextCursor")
	}
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/revisions?limit=5&cursor=%s", wsID, note["id"], cursor), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("list revisions page2: %d %s", r.status, r.body)
	}
	revs2, _ := r.json(t)["revisions"].([]any)
	if len(revs2) != 5 {
		t.Fatalf("revisions page2 = %d, want 5", len(revs2))
	}
	page1First := revs[0].(map[string]any)["version"].(float64)
	page2First := revs2[0].(map[string]any)["version"].(float64)
	if !(page2First < page1First) {
		t.Fatalf("page2 not older than page1: %v vs %v", page2First, page1First)
	}
}

// Finding 6: links / item-links / tags bounded.
func TestSecurityLinksAndTagsBounded(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec Bounded")
	wsID := ws["id"].(string)
	hub := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "Hub"})
	for i := 0; i < 12; i++ {
		tgt := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": fmt.Sprintf("Leaf %d", i)})
		r := request(t, "POST", "/api/v1/workspaces/"+wsID+"/links", ownerToken, map[string]any{
			"sourceId": hub["id"], "targetId": tgt["id"], "relation": "related",
		}, nil)
		if r.status != 201 {
			t.Fatalf("link %d: %d %s", i, r.status, r.body)
		}
	}
	r := request(t, "GET", "/api/v1/workspaces/"+wsID+"/links?limit=5", ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("list links: %d %s", r.status, r.body)
	}
	m := r.json(t)
	if links, _ := m["links"].([]any); len(links) != 5 {
		t.Fatalf("links page = %d, want 5", len(links))
	}
	if cursor, _ := m["nextCursor"].(string); cursor == "" {
		t.Fatal("links page missing nextCursor")
	}
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/items/%s/links?limit=5", wsID, hub["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("item links: %d %s", r.status, r.body)
	}
	if out, _ := r.json(t)["outgoing"].([]any); len(out) != 5 {
		t.Fatalf("item outgoing = %d, want 5 (bounded)", len(out))
	}
	for j := 0; j < 3; j++ {
		tags := []string{}
		for i := 0; i < 50; i++ {
			tags = append(tags, fmt.Sprintf("sec-tag-%d-%d", j, i))
		}
		createItem(t, ownerToken, wsID, "notes", map[string]any{"title": fmt.Sprintf("Tagged %d", j), "tags": tags})
	}
	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/tags?limit=5", ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("list tags: %d %s", r.status, r.body)
	}
	m = r.json(t)
	if tags, _ := m["tags"].([]any); len(tags) != 5 {
		t.Fatalf("tags page = %d, want 5", len(tags))
	}
	if cursor, _ := m["nextCursor"].(string); cursor == "" {
		t.Fatal("tags page missing nextCursor")
	}
}

// Newer code (documents): a client-supplied data.objectKey must not
// redirect downloads (or purge-time blob deletes) to other objects.
func TestSecurityDocumentObjectKeyIgnored(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sec DocKey")
	wsID := ws["id"].(string)
	ra := uploadDoc(t, ownerToken, wsID, "a.txt", []byte("alpha-content\n"), nil, nil)
	if ra.status != 201 {
		t.Fatalf("upload A: %d %s", ra.status, ra.body)
	}
	rb := uploadDoc(t, ownerToken, wsID, "b.txt", []byte("bravo-content\n"), nil, nil)
	if rb.status != 201 {
		t.Fatalf("upload B: %d %s", rb.status, rb.body)
	}
	idA, idB := ra.json(t)["id"].(string), rb.json(t)["id"].(string)
	verA := int(ra.json(t)["version"].(float64))
	foreignKey := store.DocumentObjectKey(wsID, idB)
	r := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s", wsID, idA),
		ownerToken, map[string]any{"version": verA, "data": map[string]any{"objectKey": foreignKey}}, nil)
	if r.status != 200 {
		t.Fatalf("patch objectKey: %d %s", r.status, r.body)
	}
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/download", wsID, idA), ownerToken, nil, nil)
	if r.status != 200 || string(r.body) != "alpha-content\n" {
		t.Fatalf("download A after objectKey patch: %d %q, want A's own bytes", r.status, r.body)
	}
}

// Newer code (outbox): the worker must refuse blob deletes whose key does
// not belong to the row's workspace.
func TestSecurityOutboxWorkerRejectsForeignKey(t *testing.T) {
	ctx := context.Background()
	ws := makeWorkspace(t, ownerToken, "Sec Outbox")
	wsID := ws["id"].(string)
	foreignKey := store.NewUUID() + "/documents/" + store.NewUUID()
	payload := mustJSON(map[string]any{
		"workspaceId": wsID, "objectKey": foreignKey, "key": foreignKey, "itemId": store.NewUUID(),
	})
	var rowID string
	if err := testOwnerPool.QueryRow(ctx,
		`INSERT INTO outbox (workspace_id, kind, payload, state) VALUES ($1,'blob_delete',$2,'pending') RETURNING id::text`,
		wsID, payload).Scan(&rowID); err != nil {
		t.Fatal(err)
	}
	var called []string
	deleter := func(ctx context.Context, key string) error {
		called = append(called, key)
		return nil
	}
	if _, err := store.ProcessOutboxOnce(ctx, testAppPool, deleter, 50); err != nil {
		t.Fatal(err)
	}
	for _, k := range called {
		if k == foreignKey {
			t.Fatalf("worker deleted foreign object key %q", k)
		}
	}
	var state string
	if err := testOwnerPool.QueryRow(ctx, `SELECT state FROM outbox WHERE id=$1`, rowID).Scan(&state); err != nil {
		t.Fatal(err)
	}
	if state != "failed" {
		t.Fatalf("foreign-key outbox row state = %q, want failed (dead letter)", state)
	}
}
