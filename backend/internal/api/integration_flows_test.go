//go:build integration

package api

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"akashi/backend/internal/store"
)

func TestCrossWorkspaceDenialEveryRoute(t *testing.T) {
	wsA := makeWorkspace(t, ownerToken, "Isolation A")
	wsAID := wsA["id"].(string)
	proj := createItem(t, ownerToken, wsAID, "projects", map[string]any{"title": "Secret Project"})
	taskA := createItem(t, ownerToken, wsAID, "tasks", map[string]any{"title": "Secret Task", "projectId": proj["id"]})
	noteA := createItem(t, ownerToken, wsAID, "notes", map[string]any{"title": "Secret Note", "body": "classified quokka"})
	_ = createItem(t, ownerToken, wsAID, "inbox", map[string]any{"title": "Secret Inbox"})

	base := "/api/v1/workspaces/" + wsAID
	cases := []struct {
		name, method, path, body string
	}{
		{"list tasks", "GET", base + "/tasks", ""},
		{"get task", "GET", base + "/tasks/" + taskA["id"].(string), ""},
		{"create task", "POST", base + "/tasks", `{"title":"evil"}`},
		{"patch task", "PATCH", base + "/tasks/" + taskA["id"].(string), `{"title":"evil","version":1}`},
		{"delete task", "DELETE", base + "/tasks/" + taskA["id"].(string) + "?version=1", ""},
		{"restore task", "POST", base + "/tasks/" + taskA["id"].(string) + "/restore", `{}`},
		{"purge task", "POST", base + "/tasks/" + taskA["id"].(string) + "/purge", `{}`},
		{"complete task", "POST", base + "/tasks/" + taskA["id"].(string) + "/complete", `{}`},
		{"reopen task", "POST", base + "/tasks/" + taskA["id"].(string) + "/reopen", `{}`},
		{"patch workspace", "PATCH", "/api/v1/workspaces/" + wsAID, `{"name":"evil"}`},
		{"list links", "GET", base + "/links", ""},
		{"create link", "POST", base + "/links", fmt.Sprintf(`{"sourceId":%q,"targetId":%q,"relation":"related"}`, taskA["id"], proj["id"])},
		{"item links", "GET", base + "/items/" + taskA["id"].(string) + "/links", ""},
		{"tags", "GET", base + "/tags", ""},
		{"graph", "GET", base + "/graph", ""},
		{"search", "GET", base + "/search?q=quokka", ""},
		{"dashboard", "GET", base + "/dashboard", ""},
		{"activity", "GET", base + "/activity", ""},
		{"sync changes", "GET", base + "/sync/changes", ""},
		{"note revisions", "GET", base + "/notes/" + noteA["id"].(string) + "/revisions", ""},
		{"inbox convert", "POST", base + "/inbox/" + noteA["id"].(string) + "/convert", `{"type":"note"}`},
	}
	for _, tc := range cases {
		var body any
		if tc.body != "" {
			body = tc.body
		}
		r := request(t, tc.method, tc.path, secondToken, body, nil)
		if r.status != 404 {
			t.Errorf("%s: got %d want 404 (%s)", tc.name, r.status, r.body)
		}
	}
	// Sync mutations against a foreign workspace: per-mutation error, no write.
	mut := map[string]any{"mutations": []any{map[string]any{
		"mutationId": store.NewUUID(), "op": "create", "type": "task", "baseVersion": 0,
		"id": store.NewUUID(), "patch": map[string]any{"title": "evil sync"},
	}}}
	r := request(t, "POST", base+"/sync/mutations", secondToken, mut, nil)
	if r.status != 200 {
		t.Fatalf("sync mutations foreign ws: %d %s", r.status, r.body)
	}
	results := r.json(t)["results"].([]any)
	if len(results) == 1 {
		entry := results[0].(map[string]any)
		if entry["status"] != "error" {
			t.Fatalf("foreign sync mutation not rejected: %v", entry)
		}
	}
	// Nothing leaked into B's own workspace either.
	if items := listItems(t, secondToken, secondWorkspaceID, "notes", "q=quokka"); len(items) != 0 {
		t.Fatalf("search leaked across users: %v", items)
	}
	// Unknown ids are 404 (no existence oracle).
	r = request(t, "GET", "/api/v1/workspaces/"+secondWorkspaceID+"/tasks/"+store.NewUUID(), ownerToken, nil, nil)
	if r.status != 404 {
		t.Fatalf("foreign get by owner on B ws: %d", r.status)
	}
}

func TestMemberRoleCanReadWriteButNotPatchWorkspace(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Member WS")
	wsID := ws["id"].(string)
	ctx := context.Background()
	if _, err := testOwnerPool.Exec(ctx,
		`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'member') ON CONFLICT DO NOTHING`,
		wsID, secondInternalID); err != nil {
		t.Fatal(err)
	}
	// Member can read+create items.
	created := createItem(t, secondToken, wsID, "tasks", map[string]any{"title": "Member task"})
	_ = created
	if items := listItems(t, secondToken, wsID, "tasks", ""); len(items) != 1 {
		t.Fatalf("member list: %v", items)
	}
	// But cannot patch workspace settings (owner only).
	r := request(t, "PATCH", "/api/v1/workspaces/"+wsID, secondToken, map[string]any{"name": "Renamed"}, nil)
	if r.status != 403 {
		t.Fatalf("member patch workspace: %d %s", r.status, r.body)
	}
}

func TestItemLifecycleAndVersioning(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Lifecycle")
	wsID := ws["id"].(string)
	proj := createItem(t, ownerToken, wsID, "projects", map[string]any{"title": "P1", "status": "active"})
	task := createItem(t, ownerToken, wsID, "tasks", map[string]any{
		"title": "Lifecycle task", "projectId": proj["id"], "priority": 2, "tags": []string{"Alpha", "beta"},
	})
	if task["version"].(float64) != 1 {
		t.Fatalf("version = %v", task["version"])
	}
	tags := task["tags"].([]any)
	if len(tags) != 2 {
		t.Fatalf("tags = %v", tags)
	}
	// Cross-workspace project reference rejected.
	ws2 := makeWorkspace(t, ownerToken, "Lifecycle 2")
	r := request(t, "POST", "/api/v1/workspaces/"+ws2["id"].(string)+"/tasks", ownerToken,
		map[string]any{"title": "x", "projectId": proj["id"]}, nil)
	if r.status != 422 {
		t.Fatalf("cross-ws project: %d %s", r.status, r.body)
	}
	// Invalid status rejected.
	r = request(t, "POST", "/api/v1/workspaces/"+wsID+"/tasks", ownerToken,
		map[string]any{"title": "x", "status": "bogus"}, nil)
	if r.status != 422 {
		t.Fatalf("bad status: %d %s", r.status, r.body)
	}
	// PATCH requires version.
	r = request(t, "PATCH", fmt.Sprintf("%s/tasks/%s", wsPath(ws, ""), task["id"]), ownerToken,
		map[string]any{"title": "no version"}, nil)
	if r.status != 422 {
		t.Fatalf("patch without version: %d %s", r.status, r.body)
	}
	// Stale version conflicts and returns the current item.
	r = request(t, "PATCH", fmt.Sprintf("%s/tasks/%s", wsPath(ws, ""), task["id"]), ownerToken,
		map[string]any{"title": "stale", "version": 99}, nil)
	if r.status != 409 || r.errCode(t) != "version_conflict" {
		t.Fatalf("stale patch: %d %s", r.status, r.body)
	}
	if !strings.Contains(string(r.body), `"title":"Lifecycle task"`) {
		t.Fatalf("conflict should carry current item: %s", r.body)
	}
	// Correct patch.
	r = request(t, "PATCH", fmt.Sprintf("%s/tasks/%s", wsPath(ws, ""), task["id"]), ownerToken,
		map[string]any{"title": "Lifecycle task v2", "version": 1}, nil)
	if r.status != 200 {
		t.Fatalf("patch: %d %s", r.status, r.body)
	}
	patched := r.json(t)
	if patched["version"].(float64) != 2 || patched["title"] != "Lifecycle task v2" {
		t.Fatalf("patched: %v", patched)
	}
	// Soft delete -> trash -> restore -> delete -> purge.
	r = request(t, "DELETE", fmt.Sprintf("%s/tasks/%s?version=2", wsPath(ws, ""), task["id"]), ownerToken, nil, nil)
	if r.status != 200 || r.json(t)["deletedAt"] == nil {
		t.Fatalf("delete: %d %s", r.status, r.body)
	}
	if items := listItems(t, ownerToken, wsID, "tasks", ""); len(items) != 0 {
		t.Fatalf("deleted visible in default list: %v", items)
	}
	if items := listItems(t, ownerToken, wsID, "tasks", "trash=true"); len(items) != 1 {
		t.Fatalf("trash list: %v", items)
	}
	r = request(t, "POST", fmt.Sprintf("%s/tasks/%s/restore", wsPath(ws, ""), task["id"]), ownerToken, map[string]any{"version": 3}, nil)
	if r.status != 200 || r.json(t)["deletedAt"] != nil {
		t.Fatalf("restore: %d %s", r.status, r.body)
	}
	ver := int(r.json(t)["version"].(float64))
	r = request(t, "POST", fmt.Sprintf("%s/tasks/%s/purge", wsPath(ws, ""), task["id"]), ownerToken, map[string]any{"version": ver}, nil)
	if r.status != 409 {
		t.Fatalf("purge outside trash: %d %s", r.status, r.body)
	}
	r = request(t, "DELETE", fmt.Sprintf("%s/tasks/%s?version=%d", wsPath(ws, ""), task["id"], ver), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("re-delete: %d %s", r.status, r.body)
	}
	r = request(t, "POST", fmt.Sprintf("%s/tasks/%s/purge", wsPath(ws, ""), task["id"]), ownerToken, map[string]any{"version": ver + 1}, nil)
	if r.status != 200 || r.json(t)["purged"] != true {
		t.Fatalf("purge: %d %s", r.status, r.body)
	}
	r = request(t, "GET", fmt.Sprintf("%s/tasks/%s", wsPath(ws, ""), task["id"]), ownerToken, nil, nil)
	if r.status != 404 {
		t.Fatalf("purged get: %d", r.status)
	}
}

func TestPaginationFiltersSort(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Paging")
	wsID := ws["id"].(string)
	for i := 1; i <= 7; i++ {
		createItem(t, ownerToken, wsID, "tasks", map[string]any{
			"title": fmt.Sprintf("Paged %d", i), "priority": i % 4,
			"dueDate": fmt.Sprintf("2026-02-%02d", i), "tags": []string{"pg"},
			"pinned": i == 3,
		})
	}
	// Walk keyset cursor.
	seen := map[string]bool{}
	cursor := ""
	for page := 0; page < 5; page++ {
		path := fmt.Sprintf("/api/v1/workspaces/%s/tasks?limit=3", wsID)
		if cursor != "" {
			path += "&cursor=" + cursor
		}
		r := request(t, "GET", path, ownerToken, nil, nil)
		if r.status != 200 {
			t.Fatalf("page: %d %s", r.status, r.body)
		}
		m := r.json(t)
		for _, it := range m["items"].([]any) {
			id := it.(map[string]any)["id"].(string)
			if seen[id] {
				t.Fatalf("duplicate across pages: %s", id)
			}
			seen[id] = true
		}
		if m["nextCursor"] == nil {
			break
		}
		cursor = m["nextCursor"].(string)
	}
	if len(seen) != 7 {
		t.Fatalf("walked %d items", len(seen))
	}
	if items := listItems(t, ownerToken, wsID, "tasks", "tag=PG"); len(items) != 7 {
		t.Fatalf("tag filter: %d", len(items))
	}
	if items := listItems(t, ownerToken, wsID, "tasks", "pinned=true"); len(items) != 1 {
		t.Fatalf("pinned filter: %v", items)
	}
	if items := listItems(t, ownerToken, wsID, "tasks", "q=Paged+3"); len(items) != 1 {
		t.Fatalf("q filter: %v", items)
	}
	if items := listItems(t, ownerToken, wsID, "tasks", "from=2026-02-03&to=2026-02-04"); len(items) != 2 {
		t.Fatalf("range filter: %d", len(items))
	}
	if items := listItems(t, ownerToken, wsID, "tasks", "status=todo"); len(items) != 7 {
		t.Fatalf("status filter: %d", len(items))
	}
	sorted := listItems(t, ownerToken, wsID, "tasks", "sort=priority&limit=100")
	prev := -1.0
	for _, it := range sorted {
		p := it["priority"].(float64)
		if p < prev {
			t.Fatalf("priority sort broken: %v", sorted)
		}
		prev = p
	}
	r := request(t, "GET", "/api/v1/workspaces/"+wsID+"/tasks?sort=bogus", ownerToken, nil, nil)
	if r.status != 422 {
		t.Fatalf("bad sort: %d", r.status)
	}
	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/tasks?status=bogus", ownerToken, nil, nil)
	if r.status != 422 {
		t.Fatalf("bad status filter: %d", r.status)
	}
}

func TestIdempotencyAndMutationReuse(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Idem")
	wsID := ws["id"].(string)
	body := map[string]any{"title": "Once only"}
	r1 := request(t, "POST", "/api/v1/workspaces/"+wsID+"/tasks", ownerToken, body,
		map[string]string{"Idempotency-Key": "idem-key-1"})
	if r1.status != 201 {
		t.Fatalf("first: %d %s", r1.status, r1.body)
	}
	r2 := request(t, "POST", "/api/v1/workspaces/"+wsID+"/tasks", ownerToken, body,
		map[string]string{"Idempotency-Key": "idem-key-1"})
	if r2.status != 200 || r2.header.Get("Idempotency-Replayed") != "true" {
		t.Fatalf("replay: %d %s", r2.status, r2.body)
	}
	if r1.json(t)["id"] != r2.json(t)["id"] {
		t.Fatal("replay returned different item")
	}
	r3 := request(t, "POST", "/api/v1/workspaces/"+wsID+"/tasks", ownerToken,
		map[string]any{"title": "Different"}, map[string]string{"Idempotency-Key": "idem-key-1"})
	if r3.status != 409 || r3.errCode(t) != "mutation_reused" {
		t.Fatalf("reuse: %d %s", r3.status, r3.body)
	}
	if items := listItems(t, ownerToken, wsID, "tasks", ""); len(items) != 1 {
		t.Fatalf("duplicate created: %v", items)
	}
}

func TestSyncMutationsChangesAndConflicts(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Sync WS")
	wsID := ws["id"].(string)
	base := "/api/v1/workspaces/" + wsID
	taskID := store.NewUUID()
	mutCreate := map[string]any{
		"mutationId": store.NewUUID(), "op": "create", "type": "task", "id": taskID,
		"baseVersion": 0, "patch": map[string]any{"title": "Synced task"},
	}
	payload := map[string]any{"mutations": []any{mutCreate, mutCreate}}
	r := request(t, "POST", base+"/sync/mutations", ownerToken, payload, nil)
	if r.status != 200 {
		t.Fatalf("sync batch: %d %s", r.status, r.body)
	}
	results := r.json(t)["results"].([]any)
	if results[0].(map[string]any)["status"] != "applied" || results[1].(map[string]any)["status"] != "replayed" {
		t.Fatalf("sync replay results: %v", results)
	}
	// Stale baseVersion -> version_conflict carrying current item.
	stale := map[string]any{"mutations": []any{map[string]any{
		"mutationId": store.NewUUID(), "op": "update", "type": "task", "id": taskID,
		"baseVersion": 99, "patch": map[string]any{"title": "stale"},
	}}}
	r = request(t, "POST", base+"/sync/mutations", ownerToken, stale, nil)
	entry := r.json(t)["results"].([]any)[0].(map[string]any)
	if entry["status"] != "error" {
		t.Fatalf("stale entry: %v", entry)
	}
	// Changes feed from 0.
	r = request(t, "GET", base+"/sync/changes?since=0", ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("changes: %d %s", r.status, r.body)
	}
	changes := r.json(t)["changes"].([]any)
	if len(changes) != 1 {
		t.Fatalf("changes = %v", changes)
	}
	since := int(r.json(t)["nextSince"].(float64))
	// Correct update then delete then purge; feed must show tombstones.
	upd := map[string]any{"mutations": []any{map[string]any{
		"mutationId": store.NewUUID(), "op": "update", "type": "task", "id": taskID,
		"baseVersion": 1, "patch": map[string]any{"title": "Synced v2"},
	}}}
	r = request(t, "POST", base+"/sync/mutations", ownerToken, upd, nil)
	if e := r.json(t)["results"].([]any)[0].(map[string]any); e["status"] != "applied" {
		t.Fatalf("update: %v", e)
	}
	del := map[string]any{"mutations": []any{map[string]any{
		"mutationId": store.NewUUID(), "op": "delete", "type": "task", "id": taskID, "baseVersion": 2,
	}}}
	r = request(t, "POST", base+"/sync/mutations", ownerToken, del, nil)
	if e := r.json(t)["results"].([]any)[0].(map[string]any); e["status"] != "applied" {
		t.Fatalf("delete: %v", e)
	}
	r = request(t, "GET", fmt.Sprintf("%s/sync/changes?since=%d", base, since), ownerToken, nil, nil)
	changes = r.json(t)["changes"].([]any)
	// The feed returns each changed item once, at its latest state/seq.
	if len(changes) != 1 {
		t.Fatalf("changes after update+delete = %v", changes)
	}
	last := changes[0].(map[string]any)["item"].(map[string]any)
	if last["deletedAt"] == nil {
		t.Fatalf("delete tombstone missing deletedAt: %v", last)
	}
	// Purge via REST, then re-read feed from before the purge.
	r = request(t, "POST", base+"/tasks/"+taskID+"/purge", ownerToken, map[string]any{"version": 3}, nil)
	if r.status != 200 {
		t.Fatalf("purge: %d %s", r.status, r.body)
	}
	r = request(t, "GET", fmt.Sprintf("%s/sync/changes?since=%d", base, since), ownerToken, nil, nil)
	changes = r.json(t)["changes"].([]any)
	foundPurge := false
	for _, c := range changes {
		it := c.(map[string]any)["item"].(map[string]any)
		if it["id"] == taskID && it["deletedAt"] != nil {
			foundPurge = true
		}
	}
	if !foundPurge {
		t.Fatalf("purge tombstone missing in changes: %v", changes)
	}
	// Batch size limit.
	big := map[string]any{"mutations": make([]any, 101)}
	r = request(t, "POST", base+"/sync/mutations", ownerToken, big, nil)
	if r.status != 422 {
		t.Fatalf("oversized batch: %d", r.status)
	}
}

func TestRecurringTaskCompletesOnce(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Recur")
	wsID := ws["id"].(string)
	task := createItem(t, ownerToken, wsID, "tasks", map[string]any{
		"title": "Weekly report", "dueDate": "2026-01-05",
		"data": map[string]any{"recurrence": map[string]any{"rrule": "FREQ=WEEKLY", "timezone": "Asia/Manila"}},
	})
	base := fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s", wsID, task["id"])
	r := request(t, "POST", base+"/complete", ownerToken, map[string]any{"version": 1}, nil)
	if r.status != 200 || r.json(t)["status"] != "done" || r.json(t)["completedAt"] == nil {
		t.Fatalf("complete: %d %s", r.status, r.body)
	}
	ver := int(r.json(t)["version"].(float64))
	items := listItems(t, ownerToken, wsID, "tasks", "")
	if len(items) != 2 {
		t.Fatalf("expected next occurrence, got %d tasks", len(items))
	}
	for _, it := range items {
		if it["id"] != task["id"] && it["dueDate"] != "2026-01-12" {
			t.Fatalf("next occurrence dueDate wrong: %v", it)
		}
	}
	// Completing again must not spawn another occurrence.
	r = request(t, "POST", base+"/complete", ownerToken, map[string]any{"version": ver}, nil)
	if r.status != 200 {
		t.Fatalf("re-complete: %d %s", r.status, r.body)
	}
	if items := listItems(t, ownerToken, wsID, "tasks", ""); len(items) != 2 {
		t.Fatalf("duplicate occurrence created: %d tasks", len(items))
	}
	// Reopen clears completion.
	r = request(t, "POST", base+"/reopen", ownerToken, map[string]any{"version": ver}, nil)
	if r.status != 200 || r.json(t)["status"] != "todo" || r.json(t)["completedAt"] != nil {
		t.Fatalf("reopen: %d %s", r.status, r.body)
	}
	// Recurrence without a date is rejected at create.
	r = request(t, "POST", "/api/v1/workspaces/"+wsID+"/tasks", ownerToken, map[string]any{
		"title": "No date recur",
		"data":  map[string]any{"recurrence": map[string]any{"rrule": "FREQ=DAILY"}},
	}, nil)
	if r.status != 422 {
		t.Fatalf("dateless recurrence: %d %s", r.status, r.body)
	}
}

func TestParentAndDependencyCycles(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Cycles")
	wsID := ws["id"].(string)
	mk := func(title string) map[string]any {
		return createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": title})
	}
	a, b, c := mk("A"), mk("B"), mk("C")
	patch := func(id string, body map[string]any) *resp {
		return request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s", wsID, id), ownerToken, body, nil)
	}
	// A under B, B under C.
	if r := patch(a["id"].(string), map[string]any{"parentId": b["id"], "version": 1}); r.status != 200 {
		t.Fatalf("A parent B: %d %s", r.status, r.body)
	}
	if r := patch(b["id"].(string), map[string]any{"parentId": c["id"], "version": 1}); r.status != 200 {
		t.Fatalf("B parent C: %d %s", r.status, r.body)
	}
	// C under A closes a cycle.
	r := patch(c["id"].(string), map[string]any{"parentId": a["id"], "version": 1})
	if r.status != 422 {
		t.Fatalf("parent cycle: %d %s", r.status, r.body)
	}
	// Self-parent.
	r = patch(a["id"].(string), map[string]any{"parentId": a["id"], "version": 2})
	if r.status != 422 {
		t.Fatalf("self parent: %d %s", r.status, r.body)
	}
	// Dependency cycle via links: A->B->C, then C->A must fail.
	link := func(src, dst string) *resp {
		return request(t, "POST", "/api/v1/workspaces/"+wsID+"/links", ownerToken, map[string]any{
			"sourceId": src, "targetId": dst, "relation": "depends_on",
		}, nil)
	}
	if r := link(a["id"].(string), b["id"].(string)); r.status != 201 {
		t.Fatalf("link A->B: %d %s", r.status, r.body)
	}
	if r := link(b["id"].(string), c["id"].(string)); r.status != 201 {
		t.Fatalf("link B->C: %d %s", r.status, r.body)
	}
	r = link(c["id"].(string), a["id"].(string))
	if r.status != 422 || r.errCode(t) != "dependency_cycle" {
		t.Fatalf("dep cycle: %d %s", r.status, r.body)
	}
	// Duplicate link and self link.
	r = link(a["id"].(string), b["id"].(string))
	if r.status != 409 {
		t.Fatalf("dup link: %d %s", r.status, r.body)
	}
	r = link(a["id"].(string), a["id"].(string))
	if r.status != 422 {
		t.Fatalf("self link: %d %s", r.status, r.body)
	}
}

func TestInboxConvert(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Convert")
	wsID := ws["id"].(string)
	inbox := createItem(t, ownerToken, wsID, "inbox", map[string]any{"body": "call the plumber about the leak"})
	if inbox["title"] == "" {
		t.Fatal("inbox title should default from body")
	}
	r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/inbox/%s/convert", wsID, inbox["id"]),
		ownerToken, map[string]any{"type": "note", "version": 1}, nil)
	if r.status != 200 || r.json(t)["type"] != "note" {
		t.Fatalf("convert: %d %s", r.status, r.body)
	}
	ver := r.json(t)["version"]
	// Idempotent: converting again to the same type returns the same item.
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/inbox/%s/convert", wsID, inbox["id"]),
		ownerToken, map[string]any{"type": "note", "version": ver}, nil)
	if r.status != 200 || r.json(t)["version"] != ver {
		t.Fatalf("convert again: %d %s", r.status, r.body)
	}
	// Converting to a different type conflicts.
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/inbox/%s/convert", wsID, inbox["id"]),
		ownerToken, map[string]any{"type": "task", "version": ver}, nil)
	if r.status != 409 {
		t.Fatalf("reconvert different: %d %s", r.status, r.body)
	}
	// Bookmark conversion requires a url in data.
	inbox2 := createItem(t, ownerToken, wsID, "inbox", map[string]any{"title": "read later"})
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/inbox/%s/convert", wsID, inbox2["id"]),
		ownerToken, map[string]any{"type": "bookmark", "version": 1}, nil)
	if r.status != 422 {
		t.Fatalf("bookmark without url: %d %s", r.status, r.body)
	}
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/inbox/%s/convert", wsID, inbox2["id"]),
		ownerToken, map[string]any{"type": "bogus", "version": 1}, nil)
	if r.status != 422 {
		t.Fatalf("bogus convert target: %d %s", r.status, r.body)
	}
}

func TestNoteRevisionsAndRestore(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Revisions")
	wsID := ws["id"].(string)
	note := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "Doc", "body": "version one"})
	r := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s", wsID, note["id"]), ownerToken,
		map[string]any{"body": "version two", "version": 1}, nil)
	if r.status != 200 {
		t.Fatalf("patch note: %d %s", r.status, r.body)
	}
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/revisions", wsID, note["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("revisions: %d %s", r.status, r.body)
	}
	revs := r.json(t)["revisions"].([]any)
	if len(revs) != 2 {
		t.Fatalf("revisions = %v", revs)
	}
	v1 := revs[1].(map[string]any)
	if v1["body"] != "version one" {
		t.Fatalf("oldest revision body = %v", v1)
	}
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/revisions/%s/restore", wsID, note["id"], v1["id"]),
		ownerToken, map[string]any{}, nil)
	if r.status != 200 || r.json(t)["body"] != "version one" {
		t.Fatalf("restore revision: %d %s", r.status, r.body)
	}
	// Restore created a new revision (3 total).
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/revisions", wsID, note["id"]), ownerToken, nil, nil)
	if got := len(r.json(t)["revisions"].([]any)); got != 3 {
		t.Fatalf("revisions after restore = %d", got)
	}
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/revisions/%s/restore", wsID, note["id"], store.NewUUID()),
		ownerToken, map[string]any{}, nil)
	if r.status != 404 {
		t.Fatalf("bogus revision: %d %s", r.status, r.body)
	}
}

func TestLinksBacklinksTagsGraph(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Graph WS")
	wsID := ws["id"].(string)
	proj := createItem(t, ownerToken, wsID, "projects", map[string]any{"title": "Graph Project"})
	note := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "Graph Note", "tags": []string{"Research"}})
	task := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Graph Task"})
	for _, tc := range []struct{ src, dst map[string]any }{{proj, note}, {note, task}} {
		r := request(t, "POST", "/api/v1/workspaces/"+wsID+"/links", ownerToken, map[string]any{
			"sourceId": tc.src["id"], "targetId": tc.dst["id"], "relation": "related",
		}, nil)
		if r.status != 201 {
			t.Fatalf("link: %d %s", r.status, r.body)
		}
	}
	r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/items/%s/links", wsID, note["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("item links: %d %s", r.status, r.body)
	}
	m := r.json(t)
	if len(m["outgoing"].([]any)) != 1 || len(m["incoming"].([]any)) != 1 {
		t.Fatalf("backlinks wrong: %v", m)
	}
	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/tags", ownerToken, nil, nil)
	tags := r.json(t)["tags"].([]any)
	found := false
	for _, tg := range tags {
		tm := tg.(map[string]any)
		if tm["normalized"] == "research" && tm["count"].(float64) == 1 {
			found = true
		}
	}
	if !found {
		t.Fatalf("tags = %v", tags)
	}
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/graph?root=%s&depth=2", wsID, proj["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("graph: %d %s", r.status, r.body)
	}
	g := r.json(t)
	if len(g["nodes"].([]any)) != 3 || len(g["edges"].([]any)) != 2 || g["truncated"] != false {
		t.Fatalf("graph = %v", g)
	}
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/graph?depth=9", wsID), ownerToken, nil, nil)
	if r.status != 422 {
		t.Fatalf("depth over bound: %d", r.status)
	}
	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/graph", ownerToken, nil, nil)
	if r.status != 200 || len(r.json(t)["nodes"].([]any)) != 3 {
		t.Fatalf("unrooted graph: %d %s", r.status, r.body)
	}
}

func TestSearchDashboardActivityPremium(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "SearchDash")
	wsID := ws["id"].(string)
	proj := createItem(t, ownerToken, wsID, "projects", map[string]any{"title": "Dash Project", "status": "active"})
	createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "Quokka facts", "body": "The quokka smiles a lot", "pinned": true})
	createItem(t, ownerToken, wsID, "inbox", map[string]any{"title": "triage me"})
	loc, _ := time.LoadLocation("Asia/Manila")
	today := time.Now().In(loc).Format("2006-01-02")
	yesterday := time.Now().In(loc).AddDate(0, 0, -1).Format("2006-01-02")
	in3 := time.Now().In(loc).AddDate(0, 0, 3).Format("2006-01-02")
	createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Due today", "dueDate": today})
	createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Overdue one", "dueDate": yesterday})
	createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "Upcoming one", "dueDate": in3})
	// BD-01: dated non-task items must not enter the task buckets.
	createItem(t, ownerToken, wsID, "events", map[string]any{"title": "Event today", "startDate": today})
	createItem(t, ownerToken, wsID, "events", map[string]any{"title": "Event overdue", "startDate": yesterday})
	createItem(t, ownerToken, wsID, "events", map[string]any{"title": "Event upcoming", "startDate": in3})
	noonLocal := time.Date(time.Now().In(loc).Year(), time.Now().In(loc).Month(), time.Now().In(loc).Day(), 12, 0, 0, 0, loc)
	createItem(t, ownerToken, wsID, "events", map[string]any{"title": "Timed event today", "startAt": noonLocal.UTC().Format(time.RFC3339)})
	_ = proj

	r := request(t, "GET", "/api/v1/workspaces/"+wsID+"/search?q=quokka", ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("search: %d %s", r.status, r.body)
	}
	results := r.json(t)["results"].([]any)
	if len(results) != 1 {
		t.Fatalf("search results = %v", results)
	}
	first := results[0].(map[string]any)
	if first["excerpt"] == "" || first["item"] == nil {
		t.Fatalf("search hit shape: %v", first)
	}
	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/search", ownerToken, nil, nil)
	if r.status != 422 {
		t.Fatalf("search without q: %d", r.status)
	}

	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/dashboard", ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("dashboard: %d %s", r.status, r.body)
	}
	d := r.json(t)
	if d["inboxCount"].(float64) != 1 {
		t.Fatalf("inboxCount = %v", d["inboxCount"])
	}
	titles := func(key string) []string {
		out := []string{}
		for _, it := range d[key].([]any) {
			out = append(out, it.(map[string]any)["title"].(string))
		}
		return out
	}
	if !contains(titles("today"), "Due today") || !contains(titles("overdue"), "Overdue one") || !contains(titles("upcoming"), "Upcoming one") {
		t.Fatalf("dashboard buckets: today=%v overdue=%v upcoming=%v", titles("today"), titles("overdue"), titles("upcoming"))
	}
	for _, leak := range []string{"Event today", "Timed event today"} {
		if contains(titles("today"), leak) {
			t.Fatalf("BD-01: non-task %q in today bucket: %v", leak, titles("today"))
		}
	}
	if contains(titles("overdue"), "Event overdue") {
		t.Fatalf("BD-01: non-task in overdue bucket: %v", titles("overdue"))
	}
	if contains(titles("upcoming"), "Event upcoming") {
		t.Fatalf("BD-01: non-task in upcoming bucket: %v", titles("upcoming"))
	}
	if !contains(titles("activeProjects"), "Dash Project") || !contains(titles("pinnedNotes"), "Quokka facts") {
		t.Fatalf("dashboard lists wrong: %v", d)
	}

	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/activity?limit=5", ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("activity: %d %s", r.status, r.body)
	}
	acts := r.json(t)["items"].([]any)
	if len(acts) == 0 {
		t.Fatal("activity feed empty")
	}
	for _, a := range acts {
		am := a.(map[string]any)
		// Activity must never carry item content.
		if _, ok := am["body"]; ok {
			t.Fatalf("activity leaked body: %v", am)
		}
	}
}

func contains(ss []string, want string) bool {
	for _, s := range ss {
		if s == want {
			return true
		}
	}
	return false
}

func TestRLSNegativeAsAppRole(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "RLS WS")
	wsID := ws["id"].(string)
	createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "RLS task"})
	ctx := context.Background()
	ownerID := ownerInternalIDFor(t)

	// As user B (app role, GUC bound to B): A's rows invisible, writes denied.
	tx, err := testAppPool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.subject', $2, true)`, secondInternalID, secondSub); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM items WHERE workspace_id=$1`, wsID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("RLS leaked %d rows to non-member", n)
	}
	var wsCount int
	_ = tx.QueryRow(ctx, `SELECT COUNT(*) FROM workspaces WHERE id=$1`, wsID).Scan(&wsCount)
	if wsCount != 0 {
		t.Fatal("RLS leaked workspace row")
	}
	_, err = tx.Exec(ctx, `INSERT INTO items (workspace_id, type, title, status) VALUES ($1,'task','evil','todo')`, wsID)
	if err == nil {
		t.Fatal("RLS allowed non-member insert")
	}
	tx.Rollback(ctx)
	// UPDATE as non-member (fresh tx; the insert above aborted its tx).
	tx, err = testAppPool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.subject', $2, true)`, secondInternalID, secondSub); err != nil {
		t.Fatal(err)
	}
	ct, err := tx.Exec(ctx, `UPDATE items SET title='evil' WHERE workspace_id=$1`, wsID)
	if err != nil {
		t.Fatal(err)
	}
	if ct.RowsAffected() != 0 {
		t.Fatal("RLS allowed non-member update")
	}
	tx.Rollback(ctx)

	// As the member: rows visible.
	tx2, err := testAppPool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx2.Rollback(ctx)
	_, _ = tx2.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.subject', $2, true)`, ownerID, ownerSub)
	_ = tx2.QueryRow(ctx, `SELECT COUNT(*) FROM items WHERE workspace_id=$1`, wsID).Scan(&n)
	if n != 1 {
		t.Fatalf("member should see 1 row, saw %d", n)
	}
	tx2.Rollback(ctx)

	// Without any GUC: nothing visible.
	tx3, err := testAppPool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx3.Rollback(ctx)
	_ = tx3.QueryRow(ctx, `SELECT COUNT(*) FROM items WHERE workspace_id=$1`, wsID).Scan(&n)
	if n != 0 {
		t.Fatalf("no-identity tx saw %d rows", n)
	}
}

func TestBodyLimitAndSecurityHeaders(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Limits")
	wsID := ws["id"].(string)
	big := strings.Repeat("x", (1<<20)+10)
	r := request(t, "POST", "/api/v1/workspaces/"+wsID+"/tasks", ownerToken,
		map[string]any{"title": big}, nil)
	if r.status != 413 && r.status != 422 {
		t.Fatalf("oversized body: %d %s", r.status, string(r.body[:min(200, len(r.body))]))
	}
	me := request(t, "GET", "/api/v1/me", ownerToken, nil, nil)
	if me.header.Get("Content-Security-Policy") == "" || me.header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("security headers missing: %v", me.header)
	}
	if me.header.Get("Cache-Control") != "no-store" {
		t.Fatalf("api cache header = %q", me.header.Get("Cache-Control"))
	}
	// Proxy: /auth/v1/settings through the API server must reach GoTrue.
	r = request(t, "GET", "/auth/v1/settings", "", nil, nil)
	if r.status != 200 {
		t.Fatalf("auth proxy settings: %d %s", r.status, r.body)
	}
	// Signup through the proxy must stay disabled (GoTrue 422).
	r = request(t, "POST", "/auth/v1/signup", "", map[string]any{
		"email": "evil@akashi.local", "password": "evil-pass-12345", // gitleaks:allow synthetic test password, signup must fail
	}, nil)
	if r.status != 422 {
		t.Fatalf("signup via proxy: %d %s", r.status, r.body)
	}
}

var _ = store.NewUUID

func TestMetricsProtectedAndExportAudited(t *testing.T) {
	if r := request(t, "GET", "/metrics", "", nil, nil); r.status != 401 {
		t.Fatalf("metrics unauthenticated: %d %s", r.status, r.body)
	}
	if r := request(t, "GET", "/metrics", secondToken, nil, nil); r.status != 403 {
		t.Fatalf("metrics as non-owner: %d %s", r.status, r.body)
	}
	r := request(t, "GET", "/metrics", ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("metrics as owner: %d %s", r.status, r.body)
	}
	body := string(r.body)
	for _, want := range []string{
		"akashi_http_requests_total",
		"akashi_http_request_duration_seconds_count",
		"akashi_db_pool_total_conn",
		"akashi_outbox_pending",
		"akashi_process_uptime_seconds",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics missing %q:\n%s", want, body)
		}
	}

	ws := makeWorkspace(t, ownerToken, "Audit Export")
	wsID := ws["id"].(string)
	r = request(t, "POST", "/api/v1/workspaces/"+wsID+"/exports", ownerToken, map[string]any{}, nil)
	if r.status != 200 {
		t.Fatalf("export: %d %s", r.status, r.body)
	}
	var n int
	err := testOwnerPool.QueryRow(context.Background(),
		`SELECT COUNT(*) FROM audit_events WHERE workspace_id=$1 AND action='workspace.export' AND result='ok'`, wsID).Scan(&n)
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("workspace.export audit rows = %d, want 1", n)
	}
}
