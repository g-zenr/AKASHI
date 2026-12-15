//go:build integration

package api

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"sort"
	"strings"
	"testing"
	"time"

	"akashi/backend/internal/storage"
	"akashi/backend/internal/store"
)

func multipartRequest(t *testing.T, method, path, token string, headers map[string]string, fields map[string]string, fileField, fileName string, content []byte) *resp {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if fileField != "" {
		fw, err := mw.CreateFormFile(fileField, fileName)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fw.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	for k, v := range fields {
		if err := mw.WriteField(k, v); err != nil {
			t.Fatal(err)
		}
	}
	if err := mw.Close(); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequest(method, testServerURL+path, &buf)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return &resp{status: res.StatusCode, header: res.Header, body: b}
}

func uploadDoc(t *testing.T, token, wsID, fileName string, content []byte, fields map[string]string, headers map[string]string) *resp {
	t.Helper()
	if fields == nil {
		fields = map[string]string{}
	}
	return multipartRequest(t, "POST", "/api/v1/workspaces/"+wsID+"/documents", token, headers, fields, "file", fileName, content)
}

func calendarEntries(t *testing.T, r *resp) []map[string]any {
	t.Helper()
	if r.status != 200 {
		t.Fatalf("calendar: %d %s", r.status, r.body)
	}
	raw := r.json(t)["entries"].([]any)
	out := []map[string]any{}
	for _, e := range raw {
		out = append(out, e.(map[string]any))
	}
	return out
}

func TestCalendarRecurrenceDSTExceptionsIntegration(t *testing.T) {
	r := request(t, "POST", "/api/v1/workspaces", ownerToken, map[string]any{
		"name": "Calendar WS", "timezone": "America/New_York", "currency": "USD",
	}, nil)
	if r.status != 201 {
		t.Fatalf("ws: %d %s", r.status, r.body)
	}
	wsID := r.json(t)["id"].(string)
	ev := createItem(t, ownerToken, wsID, "events", map[string]any{
		"title": "NY standup", "status": "scheduled",
		"startAt": "2026-03-01T14:00:00Z", "endAt": "2026-03-01T15:00:00Z",
		"data": map[string]any{
			"timezone":   "America/New_York",
			"recurrence": map[string]any{"rrule": "FREQ=WEEKLY", "timezone": "America/New_York"},
		},
	})
	// Exception patch: exdate Mar 22, override Mar 15 (title + time).
	rec := map[string]any{
		"rrule": "FREQ=WEEKLY", "timezone": "America/New_York",
		"exdates":   []string{"2026-03-22"},
		"overrides": map[string]any{"2026-03-15": map[string]any{"title": "Late standup", "startAt": "2026-03-15T14:30:00Z", "endAt": "2026-03-15T15:30:00Z"}},
	}
	r = request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/events/%s", wsID, ev["id"]), ownerToken,
		map[string]any{"version": 1, "data": map[string]any{"recurrence": rec}}, nil)
	if r.status != 200 {
		t.Fatalf("exception patch: %d %s", r.status, r.body)
	}
	createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "DST task", "dueDate": "2026-03-08"})
	entries := calendarEntries(t, request(t, "GET",
		"/api/v1/workspaces/"+wsID+"/calendar?from=2026-03-01&to=2026-03-31", ownerToken, nil, nil))
	evEntries := []map[string]any{}
	var taskEntry map[string]any
	for _, e := range entries {
		if e["itemId"] == ev["id"] {
			evEntries = append(evEntries, e)
		}
		if e["type"] == "task" {
			taskEntry = e
		}
	}
	if len(evEntries) != 4 {
		t.Fatalf("event entries = %d (%v)", len(evEntries), evEntries)
	}
	byOcc := map[string]map[string]any{}
	for _, e := range evEntries {
		byOcc[e["occurrence"].(string)] = e
		if e["recurring"] != true || e["allDay"] != false {
			t.Fatalf("entry meta: %v", e)
		}
	}
	if byOcc["2026-03-01"]["startAt"] != "2026-03-01T14:00:00Z" {
		t.Fatalf("Mar1: %v", byOcc["2026-03-01"])
	}
	// DST spring-forward Mar 8 2026: 09:00 EDT = 13:00Z.
	if byOcc["2026-03-08"]["startAt"] != "2026-03-08T13:00:00Z" {
		t.Fatalf("Mar8 DST: %v", byOcc["2026-03-08"])
	}
	if byOcc["2026-03-15"]["title"] != "Late standup" || byOcc["2026-03-15"]["startAt"] != "2026-03-15T14:30:00Z" {
		t.Fatalf("Mar15 override: %v", byOcc["2026-03-15"])
	}
	if _, present := byOcc["2026-03-22"]; present {
		t.Fatal("exdated occurrence present")
	}
	if taskEntry == nil || taskEntry["occurrence"] != "2026-03-08" || taskEntry["type"] != "task" {
		t.Fatalf("task entry: %v", taskEntry)
	}

	// All-day recurring event with an exdate.
	allDay := createItem(t, ownerToken, wsID, "events", map[string]any{
		"title": "Weekly holiday", "startDate": "2026-01-05",
		"data": map[string]any{
			"endDate":    "2026-01-05",
			"recurrence": map[string]any{"rrule": "FREQ=WEEKLY", "exdates": []string{"2026-01-19"}},
		},
	})
	entries = calendarEntries(t, request(t, "GET",
		"/api/v1/workspaces/"+wsID+"/calendar?from=2026-01-01&to=2026-01-31", ownerToken, nil, nil))
	var occs []string
	for _, e := range entries {
		if e["itemId"] == allDay["id"] {
			occs = append(occs, e["occurrence"].(string))
			if e["allDay"] != true || e["startDate"] != e["occurrence"] {
				t.Fatalf("allday entry: %v", e)
			}
		}
	}
	if strings.Join(occs, ",") != "2026-01-05,2026-01-12,2026-01-26" {
		t.Fatalf("allday occurrences = %v", occs)
	}

	for _, tc := range []struct{ name, path string }{
		{"missing to", "/api/v1/workspaces/" + wsID + "/calendar?from=2026-03-01"},
		{"from after to", "/api/v1/workspaces/" + wsID + "/calendar?from=2026-03-31&to=2026-03-01"},
		{"bad date", "/api/v1/workspaces/" + wsID + "/calendar?from=2026-13-01&to=2026-03-01"},
		{"range too long", "/api/v1/workspaces/" + wsID + "/calendar?from=2026-01-01&to=2027-06-01"},
	} {
		r := request(t, "GET", tc.path, ownerToken, nil, nil)
		if r.status != 422 {
			t.Errorf("%s: got %d want 422 (%s)", tc.name, r.status, r.body)
		}
	}
	r = request(t, "GET", "/api/v1/workspaces/"+wsID+"/calendar?from=2026-03-01&to=2026-03-31", secondToken, nil, nil)
	if r.status != 404 {
		t.Fatalf("cross-user calendar: %d", r.status)
	}
}

func TestHabitLogsIntegration(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Habits WS")
	wsID := ws["id"].(string)
	habit := createItem(t, ownerToken, wsID, "habits", map[string]any{
		"title": "Walk", "data": map[string]any{"frequency": "daily"},
	})
	hid := habit["id"].(string)
	loc, _ := time.LoadLocation("Asia/Manila")
	today := time.Now().In(loc)
	d0 := today.Format("2006-01-02")
	d1 := today.AddDate(0, 0, -1).Format("2006-01-02")
	d2 := today.AddDate(0, 0, -2).Format("2006-01-02")
	d3 := today.AddDate(0, 0, -3).Format("2006-01-02")
	put := func(date, state string) *resp {
		return request(t, "PUT", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/%s", wsID, hid, date),
			ownerToken, map[string]any{"state": state}, nil)
	}
	for _, tc := range []struct{ date, state string }{{d3, "done"}, {d2, "skip"}, {d1, "done"}, {d0, "done"}} {
		r := put(tc.date, tc.state)
		if r.status != 200 {
			t.Fatalf("put %s %s: %d %s", tc.date, tc.state, r.status, r.body)
		}
	}
	r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs?from=%s&to=%s", wsID, hid, d3, d0), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("get logs: %d %s", r.status, r.body)
	}
	payload := r.json(t)
	if payload["streak"].(float64) != 3 || payload["longestStreak"].(float64) != 3 {
		t.Fatalf("streaks = %v want 3/3", payload)
	}
	if len(payload["logs"].([]any)) != 4 {
		t.Fatalf("logs = %v", payload["logs"])
	}
	// Clearing today's log: streak anchors at yesterday (done, skip, done).
	r = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/%s", wsID, hid, d0), ownerToken, nil, nil)
	if r.status != 200 || r.json(t)["streak"].(float64) != 2 {
		t.Fatalf("after clear: %d %s", r.status, r.body)
	}
	// Idempotent delete of a missing log.
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/%s", wsID, hid, d0), ownerToken, nil, nil); r.status != 200 {
		t.Fatalf("re-delete: %d %s", r.status, r.body)
	}
	// Validation and isolation.
	if r := put(d0, "maybe"); r.status != 422 {
		t.Fatalf("bad state: %d %s", r.status, r.body)
	}
	if r := request(t, "PUT", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/2026-13-40", wsID, hid), ownerToken, map[string]any{"state": "done"}, nil); r.status != 422 {
		t.Fatalf("bad date: %d", r.status)
	}
	if r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs?from=bad&to=%s", wsID, hid, d0), ownerToken, nil, nil); r.status != 422 {
		t.Fatalf("bad from: %d", r.status)
	}
	if r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs", wsID, store.NewUUID()), ownerToken, nil, nil); r.status != 404 {
		t.Fatalf("unknown habit: %d", r.status)
	}
	if r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs", wsID, hid), secondToken, nil, nil); r.status != 404 {
		t.Fatalf("cross-user logs: %d", r.status)
	}
	if r := request(t, "PUT", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/%s", wsID, hid, d0), secondToken, map[string]any{"state": "done"}, nil); r.status != 404 {
		t.Fatalf("cross-user put: %d", r.status)
	}
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/%s", wsID, hid, d0), secondToken, nil, nil); r.status != 404 {
		t.Fatalf("cross-user delete: %d", r.status)
	}
	// A task id is not a habit.
	task := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "not a habit"})
	if r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs", wsID, task["id"]), ownerToken, nil, nil); r.status != 404 {
		t.Fatalf("task logs: %d", r.status)
	}
}

var pngBytes = append([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, bytes.Repeat([]byte{0}, 64)...)
var pdfBytes = []byte("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n")

func TestDocumentsLifecycleStorageWorkerIntegration(t *testing.T) {
	if testSrv == nil || testSrv.storage == nil {
		t.Fatal("document storage is not configured in the integration harness")
	}
	ws := makeWorkspace(t, ownerToken, "Docs WS")
	wsID := ws["id"].(string)
	proj := createItem(t, ownerToken, wsID, "projects", map[string]any{"title": "Doc Project"})
	content := []byte("hello documents\nsecond line\n")
	sum := sha256.Sum256(content)
	r := uploadDoc(t, ownerToken, wsID, "hello.txt", content,
		map[string]string{"title": "Hello Doc", "projectId": proj["id"].(string)}, nil)
	if r.status != 201 {
		t.Fatalf("upload: %d %s", r.status, r.body)
	}
	doc := r.json(t)
	if doc["status"] != "ready" || doc["type"] != "document" {
		t.Fatalf("doc shape: %v", doc)
	}
	data := doc["data"].(map[string]any)
	if data["filename"] != "hello.txt" || data["contentType"] != "text/plain" ||
		data["size"].(float64) != float64(len(content)) || data["sha256"] != hex.EncodeToString(sum[:]) {
		t.Fatalf("doc data: %v", data)
	}
	docID := doc["id"].(string)
	// Idempotent replay with the same Idempotency-Key.
	content2 := []byte("replay me\n")
	r = uploadDoc(t, ownerToken, wsID, "replay.txt", content2, map[string]string{"title": "Replay Doc"},
		map[string]string{"Idempotency-Key": "doc-idem-2"})
	if r.status != 201 {
		t.Fatalf("replay first: %d %s", r.status, r.body)
	}
	replayID := r.json(t)["id"].(string)
	r = uploadDoc(t, ownerToken, wsID, "replay.txt", content2, map[string]string{"title": "Replay Doc"},
		map[string]string{"Idempotency-Key": "doc-idem-2"})
	if r.status != 200 || r.json(t)["id"] != replayID || r.header.Get("Idempotency-Replayed") != "true" {
		t.Fatalf("replay second: %d %s headers=%v", r.status, r.body, r.header)
	}
	if items := listItems(t, ownerToken, wsID, "documents", ""); len(items) != 2 {
		t.Fatalf("document list count = %d (%v)", len(items), items)
	}
	// Download: forced attachment with exact bytes.
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/download", wsID, docID), ownerToken, nil, nil)
	if r.status != 200 || string(r.body) != string(content) {
		t.Fatalf("download: %d %q", r.status, r.body)
	}
	if disp := r.header.Get("Content-Disposition"); !strings.Contains(disp, "attachment") || !strings.Contains(disp, "hello.txt") {
		t.Fatalf("disposition = %q", disp)
	}
	// Type sniffing rejections keep the list unchanged.
	for _, tc := range []struct {
		name    string
		content []byte
	}{
		{"evil.png", pdfBytes},
		{"evil.pdf", []byte("just text\n")},
		{"evil.txt", []byte("<!DOCTYPE html><html><script>alert(1)</script></html>")},
		{"archive.zip", []byte("PK\x03\x04junk")},
		{"empty.txt", []byte{}},
	} {
		resp := uploadDoc(t, ownerToken, wsID, tc.name, tc.content, nil, nil)
		if resp.status != 422 || resp.errCode(t) != "file_type_not_allowed" {
			t.Errorf("%s: got %d (%s)", tc.name, resp.status, resp.body)
		}
	}
	// PNG happy path.
	r = uploadDoc(t, ownerToken, wsID, "img.png", pngBytes, nil, nil)
	if r.status != 201 || r.json(t)["data"].(map[string]any)["contentType"] != "image/png" {
		t.Fatalf("png upload: %d %s", r.status, r.body)
	}
	// Oversize -> 413.
	big := bytes.Repeat([]byte("a"), (25<<20)+1)
	r = uploadDoc(t, ownerToken, wsID, "big.txt", big, nil, nil)
	if r.status != 413 || r.errCode(t) != "file_too_large" {
		t.Fatalf("oversize: %d %s", r.status, r.body[:min(200, len(r.body))])
	}
	// Missing file and bad project.
	r = multipartRequest(t, "POST", "/api/v1/workspaces/"+wsID+"/documents", ownerToken, nil,
		map[string]string{"title": "no file"}, "", "", nil)
	if r.status != 422 {
		t.Fatalf("missing file: %d %s", r.status, r.body)
	}
	r = uploadDoc(t, ownerToken, wsID, "x.txt", []byte("x\n"), map[string]string{"projectId": store.NewUUID()}, nil)
	if r.status != 422 {
		t.Fatalf("bad project: %d %s", r.status, r.body)
	}
	// Cross-user denial on every document route.
	cross := []struct{ method, path string }{
		{"GET", "/api/v1/workspaces/" + wsID + "/documents"},
		{"GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s", wsID, docID)},
		{"GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/download", wsID, docID)},
		{"POST", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/finalize", wsID, docID)},
	}
	for _, tc := range cross {
		var body any
		if tc.method == "POST" {
			body = map[string]any{}
		}
		if rr := request(t, tc.method, tc.path, secondToken, body, nil); rr.status != 404 {
			t.Errorf("cross %s %s: %d", tc.method, tc.path, rr.status)
		}
	}
	if rr := uploadDoc(t, secondToken, wsID, "evil.txt", []byte("evil\n"), nil, nil); rr.status != 404 {
		t.Fatalf("cross upload: %d %s", rr.status, rr.body)
	}
	// Trash blocks download; restore re-enables it.
	ver := int(doc["version"].(float64))
	r = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s?version=%d", wsID, docID, ver), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("doc delete: %d %s", r.status, r.body)
	}
	if r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/download", wsID, docID), ownerToken, nil, nil); r.status != 404 {
		t.Fatalf("trashed download: %d", r.status)
	}
	delVer := int(r.json(t)["version"].(float64))
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/restore", wsID, docID), ownerToken, map[string]any{"version": delVer}, nil)
	if r.status != 200 {
		t.Fatalf("doc restore: %d %s", r.status, r.body)
	}
	if r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/download", wsID, docID), ownerToken, nil, nil); r.status != 200 {
		t.Fatalf("restored download: %d", r.status)
	}
	// Purge enqueues blob deletion; the worker deletes the blob.
	r = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s?version=%d", wsID, docID, int(r.json(t)["version"].(float64))), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("re-delete: %d %s", r.status, r.body)
	}
	r = request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/purge", wsID, docID), ownerToken, map[string]any{"version": int(r.json(t)["version"].(float64))}, nil)
	if r.status != 200 {
		t.Fatalf("purge: %d %s", r.status, r.body)
	}
	ctx := context.Background()
	var objKey, state string
	if err := testOwnerPool.QueryRow(ctx, `
		SELECT payload->>'objectKey', state FROM outbox
		WHERE workspace_id=$1 AND kind='blob_delete' ORDER BY created_at DESC LIMIT 1`, wsID).Scan(&objKey, &state); err != nil {
		t.Fatalf("outbox row: %v", err)
	}
	if objKey != store.DocumentObjectKey(wsID, docID) {
		t.Fatalf("objectKey = %q", objKey)
	}
	processed, err := store.ProcessOutboxOnce(ctx, testAppPool, testSrv.storage.DeleteObject, 10)
	if err != nil || processed < 1 {
		t.Fatalf("worker process = %d err=%v", processed, err)
	}
	if _, _, err := testSrv.storage.GetObject(ctx, objKey); !storage.IsNotFound(err) {
		t.Fatalf("blob after worker = %v want not found", err)
	}
	_ = testOwnerPool.QueryRow(ctx, `SELECT state FROM outbox WHERE workspace_id=$1 AND kind='blob_delete' AND payload->>'objectKey'=$2`, wsID, objKey).Scan(&state)
	if state != "done" {
		t.Fatalf("outbox state = %q want done", state)
	}

	// Bounded retries to a dead letter with a failing deleter.
	r = uploadDoc(t, ownerToken, wsID, "dead.txt", []byte("dead letter\n"), nil, nil)
	if r.status != 201 {
		t.Fatalf("dead upload: %d %s", r.status, r.body)
	}
	deadID := r.json(t)["id"].(string)
	deadVer := int(r.json(t)["version"].(float64))
	_ = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s?version=%d", wsID, deadID, deadVer), ownerToken, nil, nil)
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/purge", wsID, deadID), ownerToken, map[string]any{"version": deadVer + 1}, nil); r.status != 200 {
		t.Fatalf("dead purge: %d %s", r.status, r.body)
	}
	failDel := func(ctx context.Context, key string) error { return fmt.Errorf("storage down") }
	for i := 0; i < store.MaxOutboxAttempts; i++ {
		if _, err := store.ProcessOutboxOnce(ctx, testAppPool, failDel, 50); err != nil {
			t.Fatalf("failing worker pass %d: %v", i, err)
		}
		if _, err := testOwnerPool.Exec(ctx, `UPDATE outbox SET next_attempt_at=now() WHERE workspace_id=$1 AND kind='blob_delete' AND state='pending'`, wsID); err != nil {
			t.Fatal(err)
		}
	}
	var finalState string
	var attempts int
	if err := testOwnerPool.QueryRow(ctx, `
		SELECT state, attempts FROM outbox WHERE workspace_id=$1 AND kind='blob_delete'
			AND payload->>'objectKey'=$2 ORDER BY created_at DESC LIMIT 1`,
		wsID, store.DocumentObjectKey(wsID, deadID)).Scan(&finalState, &attempts); err != nil {
		t.Fatal(err)
	}
	if finalState != "failed" || attempts != store.MaxOutboxAttempts {
		t.Fatalf("dead letter state=%q attempts=%d", finalState, attempts)
	}

	// Storage outage: upload/download/export fail cleanly with 502 and
	// no new document item is created.
	original := testSrv.storage
	testSrv.storage = storage.New("http://127.0.0.1:1", testCfg.StorageBucket, "ak", "sk", "us-east-1")
	defer func() { testSrv.storage = original }()
	before := len(listItems(t, ownerToken, wsID, "documents", ""))
	r = uploadDoc(t, ownerToken, wsID, "outage.txt", []byte("will fail\n"), nil, nil)
	if r.status != 502 || r.errCode(t) != "storage_unavailable" {
		t.Fatalf("outage upload: %d %s", r.status, r.body)
	}
	if after := len(listItems(t, ownerToken, wsID, "documents", "")); after != before {
		t.Fatalf("outage upload created an item: before=%d after=%d", before, after)
	}
	// Download of the surviving replay document during outage -> 502.
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/download", wsID, replayID), ownerToken, nil, nil)
	if r.status != 502 {
		t.Fatalf("outage download: %d %s", r.status, r.body)
	}
	r = request(t, "POST", "/api/v1/workspaces/"+wsID+"/exports", ownerToken, map[string]any{}, nil)
	if r.status != 502 {
		t.Fatalf("outage export: %d %s", r.status, r.body[:min(200, len(r.body))])
	}
	testSrv.storage = original
}

func TestAnalyticsIntegration(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Analytics WS")
	wsID := ws["id"].(string)
	loc, _ := time.LoadLocation("Asia/Manila")
	today := time.Now().In(loc)
	todayS := today.Format("2006-01-02")
	yesterdayS := today.AddDate(0, 0, -1).Format("2006-01-02")
	t1 := createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "A1"})
	createItem(t, ownerToken, wsID, "tasks", map[string]any{"title": "A2"})
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s/complete", wsID, t1["id"]), ownerToken, map[string]any{"version": int(t1["version"].(float64))}, nil); r.status != 200 {
		t.Fatalf("complete: %d %s", r.status, r.body)
	}
	createItem(t, ownerToken, wsID, "journal", map[string]any{"title": "Today journal", "startDate": todayS})
	habit := createItem(t, ownerToken, wsID, "habits", map[string]any{"title": "Read"})
	hid := habit["id"].(string)
	for _, tc := range []struct{ d, s string }{{todayS, "done"}, {yesterdayS, "skip"}} {
		r := request(t, "PUT", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/%s", wsID, hid, tc.d), ownerToken, map[string]any{"state": tc.s}, nil)
		if r.status != 200 {
			t.Fatalf("habit log: %d %s", r.status, r.body)
		}
	}
	learn := createItem(t, ownerToken, wsID, "learning", map[string]any{"title": "Go", "data": map[string]any{"progress": 20}})
	for _, tc := range []struct {
		mins int
		date string
	}{{45, todayS}, {15, yesterdayS}} {
		createItem(t, ownerToken, wsID, "sessions", map[string]any{
			"title": "study", "status": "completed", "parentId": learn["id"],
			"startDate": tc.date, "data": map[string]any{"minutes": tc.mins},
		})
	}
	createItem(t, ownerToken, wsID, "expenses", map[string]any{
		"title": "Salary", "status": "recorded", "startDate": todayS,
		"amountMinor": 100000, "currency": "PHP", "data": map[string]any{"kind": "income", "category": "Income"},
	})
	createItem(t, ownerToken, wsID, "expenses", map[string]any{
		"title": "Food", "status": "recorded", "startDate": yesterdayS,
		"amountMinor": 5000, "currency": "PHP", "data": map[string]any{"kind": "expense", "category": "Food"},
	})
	createItem(t, ownerToken, wsID, "expenses", map[string]any{
		"title": "Book", "status": "recorded", "startDate": todayS,
		"amountMinor": 2599, "currency": "USD", "data": map[string]any{"kind": "expense", "category": "Books"},
	})
	r := request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/analytics?from=%s&to=%s", wsID, yesterdayS, todayS), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("analytics: %d %s", r.status, r.body)
	}
	a := r.json(t)
	tasks := a["tasks"].(map[string]any)
	if tasks["created"].(float64) != 2 || tasks["completed"].(float64) != 1 || tasks["completionRate"].(float64) != 0.5 {
		t.Fatalf("tasks analytics: %v", tasks)
	}
	byDay := tasks["byDay"].([]any)
	if len(byDay) != 2 {
		t.Fatalf("byDay len = %d", len(byDay))
	}
	last := byDay[1].(map[string]any)
	if last["date"] != todayS || last["created"].(float64) != 2 || last["completed"].(float64) != 1 {
		t.Fatalf("byDay today = %v want %s", last, todayS)
	}
	if a["journalDays"].(float64) != 1 {
		t.Fatalf("journalDays = %v", a["journalDays"])
	}
	habits := a["habits"].(map[string]any)
	if habits["done"].(float64) != 1 || habits["skipped"].(float64) != 1 {
		t.Fatalf("habits = %v", habits)
	}
	if a["learningMinutes"].(float64) != 60 {
		t.Fatalf("learningMinutes = %v want 60", a["learningMinutes"])
	}
	expByCur := map[string]map[string]any{}
	for _, e := range a["expenses"].([]any) {
		em := e.(map[string]any)
		expByCur[em["currency"].(string)] = em
	}
	if expByCur["PHP"]["incomeMinor"].(float64) != 100000 || expByCur["PHP"]["expenseMinor"].(float64) != 5000 {
		t.Fatalf("PHP sums: %v", expByCur["PHP"])
	}
	if expByCur["USD"]["incomeMinor"].(float64) != 0 || expByCur["USD"]["expenseMinor"].(float64) != 2599 {
		t.Fatalf("USD sums: %v", expByCur["USD"])
	}
	// Empty range: rate is null.
	emptyFrom := today.AddDate(0, 0, -10).Format("2006-01-02")
	emptyTo := today.AddDate(0, 0, -9).Format("2006-01-02")
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/analytics?from=%s&to=%s", wsID, emptyFrom, emptyTo), ownerToken, nil, nil)
	if r.status != 200 || r.json(t)["tasks"].(map[string]any)["completionRate"] != nil {
		t.Fatalf("empty analytics: %d %s", r.status, r.body)
	}
	for _, tc := range []string{
		"/api/v1/workspaces/" + wsID + "/analytics?from=bad&to=2026-01-01",
		"/api/v1/workspaces/" + wsID + "/analytics?from=2026-02-01&to=2026-01-01",
		"/api/v1/workspaces/" + wsID + "/analytics?from=2026-01-01&to=2027-06-01",
	} {
		if rr := request(t, "GET", tc, ownerToken, nil, nil); rr.status != 422 {
			t.Errorf("bad analytics range %s: %d", tc, rr.status)
		}
	}
	if rr := request(t, "GET", "/api/v1/workspaces/"+wsID+"/analytics?from="+yesterdayS+"&to="+todayS, secondToken, nil, nil); rr.status != 404 {
		t.Fatalf("cross analytics: %d", rr.status)
	}
}

func TestExpensesCSVIntegration(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "CSV WS")
	wsID := ws["id"].(string)
	createItem(t, ownerToken, wsID, "expenses", map[string]any{
		"title": "=2+5+cmd|' /C calc'!", "body": "@SUM(A1:A9)", "status": "recorded",
		"startDate": "2026-01-10", "amountMinor": 125050, "currency": "PHP",
		"data": map[string]any{"kind": "expense", "category": "=evil"},
	})
	createItem(t, ownerToken, wsID, "expenses", map[string]any{
		"title": "Salary", "status": "recorded", "startDate": "2026-01-09",
		"amountMinor": 500, "currency": "JPY", "data": map[string]any{"kind": "income", "category": "Income"},
	})
	parse := func(r *resp) [][]string {
		t.Helper()
		if r.status != 200 {
			t.Fatalf("csv: %d %s", r.status, r.body)
		}
		if ct := r.header.Get("Content-Type"); !strings.Contains(ct, "text/csv") {
			t.Fatalf("csv content type = %q", ct)
		}
		recs, err := csv.NewReader(strings.NewReader(string(r.body))).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		return recs
	}
	rows := parse(request(t, "GET", "/api/v1/workspaces/"+wsID+"/expenses/export.csv", ownerToken, nil, nil))
	if len(rows) != 3 {
		t.Fatalf("rows = %v", rows)
	}
	header := strings.Join(rows[0], ",")
	if header != "date,title,kind,category,currency,amount_minor,amount,notes" {
		t.Fatalf("header = %q", header)
	}
	// Sorted by date: JPY income Jan 9 first, formula expense Jan 10 second.
	if rows[1][4] != "JPY" || rows[1][6] != "500" {
		t.Fatalf("jpy row = %v", rows[1])
	}
	formula := rows[2]
	if !strings.HasPrefix(formula[1], "'=") {
		t.Fatalf("formula title not neutralized: %q", formula[1])
	}
	if !strings.HasPrefix(formula[3], "'=") {
		t.Fatalf("formula category not neutralized: %q", formula[3])
	}
	if !strings.HasPrefix(formula[7], "'@") {
		t.Fatalf("formula notes not neutralized: %q", formula[7])
	}
	if formula[5] != "125050" || formula[6] != "1250.50" {
		t.Fatalf("amount columns = %v", formula)
	}
	rows = parse(request(t, "GET", "/api/v1/workspaces/"+wsID+"/expenses/export.csv?kind=income", ownerToken, nil, nil))
	if len(rows) != 2 || rows[1][2] != "income" {
		t.Fatalf("kind filter rows = %v", rows)
	}
	rows = parse(request(t, "GET", "/api/v1/workspaces/"+wsID+"/expenses/export.csv?from=2026-01-10&to=2026-01-10", ownerToken, nil, nil))
	if len(rows) != 2 {
		t.Fatalf("date filter rows = %v", rows)
	}
	for _, q := range []string{"?kind=transfer", "?currency=php", "?from=2026-13-01", "?from=2026-02-01&to=2026-01-01"} {
		if rr := request(t, "GET", "/api/v1/workspaces/"+wsID+"/expenses/export.csv"+q, ownerToken, nil, nil); rr.status != 422 {
			t.Errorf("csv %s: %d want 422", q, rr.status)
		}
	}
	if rr := request(t, "GET", "/api/v1/workspaces/"+wsID+"/expenses/export.csv", secondToken, nil, nil); rr.status != 404 {
		t.Fatalf("cross csv: %d", rr.status)
	}
}

func TestActivityFiltersIntegration(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Activity WS")
	wsID := ws["id"].(string)
	note := createItem(t, ownerToken, wsID, "notes", map[string]any{"title": "Alpha", "body": "body"})
	r := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s", wsID, note["id"]), ownerToken,
		map[string]any{"title": "Beta", "version": 1}, nil)
	if r.status != 200 {
		t.Fatalf("patch note: %d %s", r.status, r.body)
	}
	r = request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s?version=2", wsID, note["id"]), ownerToken, nil, nil)
	if r.status != 200 {
		t.Fatalf("delete note: %d %s", r.status, r.body)
	}
	act := func(path string) map[string]any {
		rr := request(t, "GET", path, ownerToken, nil, nil)
		if rr.status != 200 {
			t.Fatalf("activity %s: %d %s", path, rr.status, rr.body)
		}
		return rr.json(t)
	}
	page1 := act("/api/v1/workspaces/" + wsID + "/activity?type=note&limit=2")
	items1 := page1["items"].([]any)
	if len(items1) != 2 || page1["nextCursor"] == nil {
		t.Fatalf("page1 = %v", page1)
	}
	for _, raw := range items1 {
		a := raw.(map[string]any)
		if a["title"] != "Beta" || a["deleted"] != true || a["itemType"] != "note" {
			t.Fatalf("joined activity = %v", a)
		}
		if _, leaked := a["body"]; leaked {
			t.Fatalf("activity leaked body: %v", a)
		}
	}
	page2 := act("/api/v1/workspaces/" + wsID + "/activity?type=note&limit=2&cursor=" + page1["nextCursor"].(string))
	if len(page2["items"].([]any)) != 1 {
		t.Fatalf("page2 = %v", page2)
	}
	// Date filters in the workspace timezone.
	loc, _ := time.LoadLocation("Asia/Manila")
	todayS := time.Now().In(loc).Format("2006-01-02")
	future := time.Now().In(loc).AddDate(0, 0, 3).Format("2006-01-02")
	if got := act("/api/v1/workspaces/" + wsID + "/activity?from=" + todayS + "&to=" + todayS); len(got["items"].([]any)) == 0 {
		t.Fatalf("today filter empty: %v", got)
	}
	if got := act("/api/v1/workspaces/" + wsID + "/activity?from=" + future); len(got["items"].([]any)) != 0 {
		t.Fatalf("future filter not empty: %v", got)
	}
	if got := act("/api/v1/workspaces/" + wsID + "/activity?action=create&type=note"); len(got["items"].([]any)) != 1 {
		t.Fatalf("action+type filter = %v", got)
	}
	for _, q := range []string{"?type=bogus", "?from=bad", "?from=2026-02-01&to=2026-01-01", "?cursor=garbage"} {
		if rr := request(t, "GET", "/api/v1/workspaces/"+wsID+"/activity"+q, ownerToken, nil, nil); rr.status != 422 {
			t.Errorf("activity %s: %d want 422", q, rr.status)
		}
	}
	if rr := request(t, "GET", "/api/v1/workspaces/"+wsID+"/activity?type=note", secondToken, nil, nil); rr.status != 404 {
		t.Fatalf("cross activity: %d", rr.status)
	}
	// Restore: title still joined, deleted flips false.
	if r := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/notes/%s/restore", wsID, note["id"]), ownerToken, map[string]any{"version": 3}, nil); r.status != 200 {
		t.Fatalf("restore note: %d %s", r.status, r.body)
	}
	got := act("/api/v1/workspaces/" + wsID + "/activity?type=note&limit=1")
	first := got["items"].([]any)[0].(map[string]any)
	if first["deleted"] != false || first["title"] != "Beta" {
		t.Fatalf("restored activity = %v", first)
	}
}

func TestTypeValidationMatrixIntegration(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Validation WS")
	wsID := ws["id"].(string)
	post := func(collection, body string) *resp {
		return request(t, "POST", "/api/v1/workspaces/"+wsID+"/"+collection, ownerToken, body, nil)
	}
	expect := func(label string, r *resp, want int) {
		t.Helper()
		if r.status != want {
			t.Fatalf("%s: got %d want %d (%s)", label, r.status, want, r.body)
		}
	}
	// Events.
	expect("event no start", post("events", `{"title":"x"}`), 422)
	expect("event end before start", post("events", `{"title":"x","startAt":"2026-01-02T10:00:00Z","endAt":"2026-01-02T09:00:00Z"}`), 422)
	expect("event bad tz", post("events", `{"title":"x","startAt":"2026-01-02T10:00:00Z","data":{"timezone":"Mars/Olympus"}}`), 422)
	expect("event bad rrule", post("events", `{"title":"x","startAt":"2026-01-02T10:00:00Z","data":{"recurrence":{"rrule":"FREQ=NOPE"}}}`), 422)
	expect("event bad exdate", post("events", `{"title":"x","startDate":"2026-01-02","data":{"recurrence":{"rrule":"FREQ=DAILY","exdates":["2026-13-01"]}}}`), 422)
	expect("event allday reversed", post("events", `{"title":"x","startDate":"2026-01-05","data":{"endDate":"2026-01-04"}}`), 422)
	expect("event valid", post("events", `{"title":"ok","startDate":"2026-01-05","data":{"endDate":"2026-01-06","recurrence":{"rrule":"FREQ=WEEKLY","overrides":{"2026-01-12":{"title":"y"}}}}}`), 201)

	// Journal one-per-date.
	j1r := post("journal", `{"title":"Day one","startDate":"2026-02-10"}`)
	expect("journal first", j1r, 201)
	j1 := j1r.json(t)
	rDup := post("journal", `{"title":"Dup","startDate":"2026-02-10"}`)
	if rDup.status != 409 || rDup.errCode(t) != "journal_exists" {
		t.Fatalf("journal dup: %d %s", rDup.status, rDup.body)
	}
	j3r := post("journal", `{"title":"Day two","startDate":"2026-02-11"}`)
	expect("journal second date", j3r, 201)
	j3 := j3r.json(t)
	rPatch := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/journal/%s", wsID, j3["id"]), ownerToken,
		map[string]any{"startDate": "2026-02-10", "version": 1}, nil)
	if rPatch.status != 409 {
		t.Fatalf("journal patch collide: %d %s", rPatch.status, rPatch.body)
	}
	// Trashing frees the date; restoring the trashed entry then collides.
	expect("journal trash", request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/journal/%s?version=%d", wsID, j1["id"], int(j1["version"].(float64))), ownerToken, nil, nil), 200)
	expect("journal recreate freed date", post("journal", `{"title":"Replacement","startDate":"2026-02-10"}`), 201)
	rRestore := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/journal/%s/restore", wsID, j1["id"]), ownerToken, map[string]any{"version": 2}, nil)
	if rRestore.status != 409 {
		t.Fatalf("journal restore collide: %d %s", rRestore.status, rRestore.body)
	}

	// Bookmarks.
	for _, u := range []string{"javascript:alert(1)", "data:text/html,x", "ftp://example.com", "https://user:pw@example.com/", "https://", "//example.com/x"} {
		expect("bookmark "+u, post("bookmarks", fmt.Sprintf(`{"title":"x","data":{"url":%q}}`, u)), 422)
	}
	expect("bookmark missing url", post("bookmarks", `{"title":"x"}`), 422)
	expect("bookmark valid", post("bookmarks", `{"title":"x","data":{"url":"https://example.com/a"}}`), 201)

	// Decisions.
	expect("decision bad review", post("decisions", fmt.Sprintf(`{"title":"x","data":{"reviewDate":%q}}`, "2026-02-30")), 422)
	expect("decision bad alternatives", post("decisions", `{"title":"x","data":{"alternatives":"A"}}`), 422)
	expect("decision valid", post("decisions", `{"title":"x","data":{"alternatives":["A"],"rationale":"why","reviewDate":"2026-12-31"}}`), 201)

	// Habits/goals/milestones.
	expect("habit bad frequency", post("habits", `{"title":"x","data":{"frequency":"hourly"}}`), 422)
	expect("habit bad schedule", post("habits", `{"title":"x","data":{"schedule":{"targetPerWeek":9}}}`), 422)
	expect("goal progress 101", post("goals", `{"title":"x","data":{"progress":101}}`), 422)
	expect("goal progress float", post("goals", `{"title":"x","data":{"progress":40.5}}`), 422)
	goalR := post("goals", `{"title":"G","data":{"progress":40}}`)
	expect("goal valid", goalR, 201)
	goal := goalR.json(t)
	taskR := post("tasks", `{"title":"parent task"}`)
	expect("task for milestone parent", taskR, 201)
	task := taskR.json(t)
	expect("milestone parent task", post("milestones", fmt.Sprintf(`{"title":"m","parentId":%q}`, task["id"])), 422)
	expect("milestone parent goal", post("milestones", fmt.Sprintf(`{"title":"m","parentId":%q}`, goal["id"])), 201)

	// Expenses.
	expect("expense float amount", post("expenses", `{"title":"x","amountMinor":12.5,"currency":"PHP","data":{"kind":"expense"}}`), 422)
	expect("expense missing kind", post("expenses", `{"title":"x","amountMinor":100,"currency":"PHP"}`), 422)
	expect("expense missing currency", post("expenses", `{"title":"x","amountMinor":100,"data":{"kind":"expense"}}`), 422)
	expect("income negative", post("expenses", `{"title":"x","amountMinor":-100,"currency":"PHP","data":{"kind":"income"}}`), 422)
	expect("expense negative", post("expenses", `{"title":"x","amountMinor":-500,"currency":"PHP","data":{"kind":"expense","category":"Food"}}`), 422)
	expect("expense valid JPY", post("expenses", `{"title":"x","amountMinor":500,"currency":"JPY","data":{"kind":"expense","category":"Food"}}`), 201)

	// Learning/sessions.
	learnR := post("learning", `{"title":"Go","data":{"progress":10}}`)
	expect("learning valid", learnR, 201)
	learn := learnR.json(t)
	expect("learning progress -1", post("learning", `{"title":"x","data":{"progress":-1}}`), 422)
	expect("session negative minutes", post("sessions", fmt.Sprintf(`{"title":"s","parentId":%q,"data":{"minutes":-5}}`, learn["id"])), 422)
	expect("session float minutes", post("sessions", fmt.Sprintf(`{"title":"s","parentId":%q,"data":{"minutes":1.5}}`, learn["id"])), 422)
	expect("session parent task", post("sessions", fmt.Sprintf(`{"title":"s","parentId":%q,"data":{"minutes":5}}`, task["id"])), 422)
	expect("session zero minutes", post("sessions", fmt.Sprintf(`{"title":"s","parentId":%q,"data":{"minutes":0}}`, learn["id"])), 201)

	// Documents via JSON: ready requires upload metadata; uploading
	// placeholder finalizes to 422 without a blob.
	expect("document ready without meta", post("documents", `{"title":"x","status":"ready"}`), 422)
	phR := post("documents", `{"title":"placeholder"}`)
	expect("document placeholder", phR, 201)
	ph := phR.json(t)
	if ph["status"] != "uploading" {
		t.Fatalf("placeholder status = %v", ph["status"])
	}
	rFin := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/finalize", wsID, ph["id"]), ownerToken, map[string]any{}, nil)
	if rFin.status != 422 || rFin.errCode(t) != "document_incomplete" {
		t.Fatalf("finalize without blob: %d %s", rFin.status, rFin.body)
	}
	if rr := request(t, "POST", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/finalize", wsID, ph["id"]), secondToken, map[string]any{}, nil); rr.status != 404 {
		t.Fatalf("cross finalize: %d", rr.status)
	}
	// Cross-user create denial spot checks across collections.
	for _, coll := range []string{"events", "journal", "bookmarks", "decisions", "habits", "goals", "milestones", "expenses", "learning", "sessions", "documents"} {
		if rr := request(t, "POST", "/api/v1/workspaces/"+wsID+"/"+coll, secondToken, map[string]any{"title": "evil"}, nil); rr.status != 404 {
			t.Errorf("cross create %s: %d (%s)", coll, rr.status, rr.body)
		}
	}
}

func TestGoalProgressIntegration(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Goals WS")
	wsID := ws["id"].(string)
	goal := createItem(t, ownerToken, wsID, "goals", map[string]any{"title": "Run 10k", "data": map[string]any{"progress": 10}})
	mk := func(title string) map[string]any {
		return createItem(t, ownerToken, wsID, "milestones", map[string]any{"title": title, "parentId": goal["id"]})
	}
	m1 := mk("5k")
	m2 := mk("10k")
	r := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/milestones/%s", wsID, m1["id"]), ownerToken,
		map[string]any{"status": "achieved", "version": 1}, nil)
	if r.status != 200 {
		t.Fatalf("achieve milestone: %d %s", r.status, r.body)
	}
	got := getItem(t, ownerToken, wsID, "goals", goal["id"].(string))
	if got["data"].(map[string]any)["progress"].(float64) != 50 {
		t.Fatalf("goal progress 1/2 = %v", got["data"])
	}
	listed := listItems(t, ownerToken, wsID, "goals", "")
	if len(listed) != 1 || listed[0]["data"].(map[string]any)["progress"].(float64) != 50 {
		t.Fatalf("listed goal = %v", listed)
	}
	mk("extra")
	got = getItem(t, ownerToken, wsID, "goals", goal["id"].(string))
	if got["data"].(map[string]any)["progress"].(float64) != 33 {
		t.Fatalf("goal progress 1/3 = %v", got["data"])
	}
	// Deleting the achieved milestone recomputes over the survivors.
	if r := request(t, "DELETE", fmt.Sprintf("/api/v1/workspaces/%s/milestones/%s?version=2", wsID, m1["id"]), ownerToken, nil, nil); r.status != 200 {
		t.Fatalf("delete milestone: %d %s", r.status, r.body)
	}
	_ = m2
	got = getItem(t, ownerToken, wsID, "goals", goal["id"].(string))
	if got["data"].(map[string]any)["progress"].(float64) != 0 {
		t.Fatalf("goal progress after delete = %v", got["data"])
	}
	if rr := request(t, "GET", "/api/v1/workspaces/"+wsID+"/goals", secondToken, nil, nil); rr.status != 404 {
		t.Fatalf("cross goals list: %d", rr.status)
	}
}

type zipEnt struct {
	name    string
	content []byte
}

func buildZipBytes(t *testing.T, ents []zipEnt) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range ents {
		w, err := zw.Create(e.name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(e.content); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func readZipEntries(t *testing.T, b []byte) map[string][]byte {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		t.Fatal(err)
	}
	out := map[string][]byte{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		content, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		out[f.Name] = content
	}
	return out
}

func TestExportImportIntegration(t *testing.T) {
	if testSrv == nil || testSrv.storage == nil {
		t.Fatal("document storage is not configured in the integration harness")
	}
	srcWS := makeWorkspace(t, ownerToken, "Export Source")
	srcID := srcWS["id"].(string)
	proj := createItem(t, ownerToken, srcID, "projects", map[string]any{"title": "Export Project"})
	note := createItem(t, ownerToken, srcID, "notes", map[string]any{"title": "Export Note", "body": "portable body"})
	createItem(t, ownerToken, srcID, "tasks", map[string]any{"title": "Export Task", "projectId": proj["id"]})
	habit := createItem(t, ownerToken, srcID, "habits", map[string]any{"title": "Export Habit"})
	if r := request(t, "PUT", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs/2026-01-05", srcID, habit["id"]),
		ownerToken, map[string]any{"state": "done"}, nil); r.status != 200 {
		t.Fatalf("source habit log: %d %s", r.status, r.body)
	}
	createItem(t, ownerToken, srcID, "expenses", map[string]any{
		"title": "Export Expense", "amountMinor": 777, "currency": "PHP",
		"data": map[string]any{"kind": "expense", "category": "Misc"},
	})
	docContent := []byte("exported file bytes\n")
	r := uploadDoc(t, ownerToken, srcID, "exported.txt", docContent, map[string]string{"title": "Export Doc"}, nil)
	if r.status != 201 {
		t.Fatalf("source doc: %d %s", r.status, r.body)
	}
	docID := r.json(t)["id"].(string)
	if lk := request(t, "POST", "/api/v1/workspaces/"+srcID+"/links", ownerToken, map[string]any{
		"sourceId": proj["id"], "targetId": note["id"], "relation": "related",
	}, nil); lk.status != 201 {
		t.Fatalf("source link: %d %s", lk.status, lk.body)
	}
	const wantItems = 6

	r = request(t, "POST", "/api/v1/workspaces/"+srcID+"/exports", ownerToken, map[string]any{}, nil)
	if r.status != 200 {
		t.Fatalf("export: %d %s", r.status, r.body[:min(200, len(r.body))])
	}
	if ct := r.header.Get("Content-Type"); ct != "application/zip" {
		t.Fatalf("export content type = %q", ct)
	}
	zipBytes := append([]byte{}, r.body...)
	entries := readZipEntries(t, zipBytes)
	for _, required := range []string{"manifest.json", "items.json", "links.json", "notes/" + note["id"].(string) + ".md"} {
		if _, ok := entries[required]; !ok {
			t.Fatalf("export missing %s (have %v)", required, keysOf(entries))
		}
	}
	foundFile := false
	for name := range entries {
		if strings.HasPrefix(name, "files/"+docID+"-") {
			foundFile = true
		}
	}
	if !foundFile {
		t.Fatalf("export missing document file: %v", keysOf(entries))
	}
	var manifest exportManifest
	if err := json.Unmarshal(entries["manifest.json"], &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.Version != 1 || manifest.ItemCount != wantItems || manifest.Checksums["items.json"] != sha256Hex(entries["items.json"]) {
		t.Fatalf("manifest = %+v", manifest)
	}

	importInto := func(wsID string, payload []byte) *resp {
		return multipartRequest(t, "POST", "/api/v1/workspaces/"+wsID+"/imports", ownerToken, nil, nil, "file", "export.zip", payload)
	}
	dstWS := makeWorkspace(t, ownerToken, "Export Target")
	dstID := dstWS["id"].(string)
	r = importInto(dstID, zipBytes)
	if r.status != 200 {
		t.Fatalf("import: %d %s", r.status, r.body)
	}
	res := r.json(t)
	if res["imported"].(float64) != wantItems || res["skipped"].(float64) != 0 || len(res["errors"].([]any)) != 0 {
		t.Fatalf("import result = %v", res)
	}
	// Items are found by content in the target: source ids already exist
	// in this database (global primary key), so the importer derives
	// deterministic target ids and remaps every reference.
	findByTitle := func(collection, title string) map[string]any {
		t.Helper()
		for _, it := range listItems(t, ownerToken, dstID, collection, "") {
			if it["title"] == title {
				return it
			}
		}
		t.Fatalf("imported %s %q not found", collection, title)
		return nil
	}
	gotNote := findByTitle("notes", "Export Note")
	if gotNote["body"] != "portable body" {
		t.Fatalf("imported note = %v", gotNote)
	}
	gotProj := findByTitle("projects", "Export Project")
	gotTasks := listItems(t, ownerToken, dstID, "tasks", "")
	if len(gotTasks) != 1 || gotTasks[0]["projectId"] != gotProj["id"] {
		t.Fatalf("imported tasks = %v want project %v", gotTasks, gotProj["id"])
	}
	// Document blob round-trips into the target workspace.
	gotDoc := findByTitle("documents", "Export Doc")
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/documents/%s/download", dstID, gotDoc["id"]), ownerToken, nil, nil)
	if r.status != 200 || string(r.body) != string(docContent) {
		t.Fatalf("imported doc download: %d %q", r.status, r.body)
	}
	gotHabit := findByTitle("habits", "Export Habit")
	r = request(t, "GET", fmt.Sprintf("/api/v1/workspaces/%s/habits/%s/logs?from=2026-01-01&to=2026-01-31", dstID, gotHabit["id"]), ownerToken, nil, nil)
	if r.status != 200 || !strings.Contains(string(r.body), "2026-01-05") {
		t.Fatalf("imported habit logs: %d %s", r.status, r.body)
	}
	gotLinks := request(t, "GET", "/api/v1/workspaces/"+dstID+"/links", ownerToken, nil, nil)
	if gotLinks.status != 200 || len(gotLinks.json(t)["links"].([]any)) != 1 {
		t.Fatalf("imported links: %d %s", gotLinks.status, gotLinks.body)
	}
	// Second import of the same archive changes nothing.
	r = importInto(dstID, zipBytes)
	if r.status != 200 {
		t.Fatalf("reimport: %d %s", r.status, r.body)
	}
	res = r.json(t)
	if res["imported"].(float64) != 0 || res["skipped"].(float64) != wantItems || len(res["errors"].([]any)) != 0 {
		t.Fatalf("reimport result = %v", res)
	}
	if items := listItems(t, ownerToken, dstID, "documents", ""); len(items) != 1 {
		t.Fatalf("reimport duplicated documents: %d", len(items))
	}
	// Cross-user export/import denial.
	if rr := request(t, "POST", "/api/v1/workspaces/"+srcID+"/exports", secondToken, map[string]any{}, nil); rr.status != 404 {
		t.Fatalf("cross export: %d", rr.status)
	}
	if rr := multipartRequest(t, "POST", "/api/v1/workspaces/"+dstID+"/imports", secondToken, nil, nil, "file", "export.zip", zipBytes); rr.status != 404 {
		t.Fatalf("cross import into foreign workspace: %d %s", rr.status, rr.body)
	}
	// The second user may import the same archive into their own
	// workspace (possession of the export is the credential).
	if rr := multipartRequest(t, "POST", "/api/v1/workspaces/"+secondWorkspaceID+"/imports", secondToken, nil, nil, "file", "export.zip", zipBytes); rr.status != 200 || rr.json(t)["imported"].(float64) != wantItems {
		t.Fatalf("own-workspace import by second user: %d %s", rr.status, rr.body)
	}
	// Garbage archive.
	garbageWS := makeWorkspace(t, ownerToken, "Import Garbage")
	grID := garbageWS["id"].(string)
	if rr := importInto(grID, []byte("not a zip")); rr.status != 422 {
		t.Fatalf("garbage import: %d %s", rr.status, rr.body)
	}
	// Zip-slip entry is rejected before anything is imported.
	slipEnts := []zipEnt{}
	for name, content := range entries {
		slipEnts = append(slipEnts, zipEnt{name, content})
	}
	slipEnts = append(slipEnts, zipEnt{"../evil.txt", []byte("evil")})
	slipWS := makeWorkspace(t, ownerToken, "Import Slip")
	slID := slipWS["id"].(string)
	if rr := importInto(slID, buildZipBytes(t, slipEnts)); rr.status != 422 {
		t.Fatalf("zip-slip import: %d %s", rr.status, rr.body)
	}
	if items := listItems(t, ownerToken, slID, "notes", ""); len(items) != 0 {
		t.Fatalf("zip-slip imported items: %v", items)
	}
	// Tampered items.json fails checksum verification.
	tampered := map[string][]byte{}
	for name, content := range entries {
		tampered[name] = content
	}
	tampered["items.json"] = bytes.Replace(entries["items.json"], []byte("Export Project"), []byte("Export ProjecX"), 1)
	tamperEnts := []zipEnt{}
	for name, content := range tampered {
		tamperEnts = append(tamperEnts, zipEnt{name, content})
	}
	tamperWS := makeWorkspace(t, ownerToken, "Import Tamper")
	taID := tamperWS["id"].(string)
	rr := importInto(taID, buildZipBytes(t, tamperEnts))
	if rr.status != 422 || rr.errCode(t) != "checksum_mismatch" {
		t.Fatalf("tampered import: %d %s", rr.status, rr.body)
	}
	if items := listItems(t, ownerToken, taID, "projects", ""); len(items) != 0 {
		t.Fatalf("tampered import created items: %v", items)
	}
	// Zip bomb: a tiny archive expanding past the ratio limit.
	bomb := buildZipBytes(t, []zipEnt{{"notes/big.md", bytes.Repeat([]byte("a"), 2<<20)}})
	bombWS := makeWorkspace(t, ownerToken, "Import Bomb")
	if rr := importInto(bombWS["id"].(string), bomb); rr.status != 413 {
		t.Fatalf("zip bomb: %d %s", rr.status, rr.body[:min(200, len(rr.body))])
	}
	// Storage outage during import: document errors, other items land.
	original := testSrv.storage
	testSrv.storage = storage.New("http://127.0.0.1:1", testCfg.StorageBucket, "ak", "sk", "us-east-1")
	outWS := makeWorkspace(t, ownerToken, "Import Outage")
	ouID := outWS["id"].(string)
	r = importInto(ouID, zipBytes)
	testSrv.storage = original
	if r.status != 200 {
		t.Fatalf("outage import: %d %s", r.status, r.body)
	}
	res = r.json(t)
	if res["imported"].(float64) != wantItems-1 || len(res["errors"].([]any)) == 0 {
		t.Fatalf("outage import result = %v", res)
	}
	if items := listItems(t, ownerToken, ouID, "documents", ""); len(items) != 0 {
		t.Fatalf("outage import created broken document: %v", items)
	}
}

func keysOf(m map[string][]byte) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func TestTaskBoardAndCalendarDatedTypesIntegration(t *testing.T) {
	ws := makeWorkspace(t, ownerToken, "Board WS")
	wsID := ws["id"].(string)
	proj := createItem(t, ownerToken, wsID, "projects", map[string]any{
		"title": "Board Project", "status": "active",
		"startDate": "2026-05-01", "dueDate": "2026-05-20",
	})
	backlog := createItem(t, ownerToken, wsID, "tasks", map[string]any{
		"title": "Backlog task", "status": "backlog", "position": 1024.0, "projectId": proj["id"],
	})
	review := createItem(t, ownerToken, wsID, "tasks", map[string]any{
		"title": "Review task", "status": "in_review", "position": 1024.0,
	})
	todo := createItem(t, ownerToken, wsID, "tasks", map[string]any{
		"title": "Todo task", "status": "todo", "dueDate": "2026-05-10", "projectId": proj["id"],
	})
	if backlog["status"] != "backlog" || review["status"] != "in_review" {
		t.Fatalf("board statuses not persisted: backlog=%v review=%v", backlog["status"], review["status"])
	}
	// Status filter accepts the new statuses, comma-separated.
	items := listItems(t, ownerToken, wsID, "tasks", "status=backlog,in_review")
	if len(items) != 2 {
		t.Fatalf("status filter backlog,in_review = %d items", len(items))
	}
	// PATCH into done stamps completion; PATCH back out clears it.
	r := request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s", wsID, todo["id"]), ownerToken,
		map[string]any{"version": 1, "status": "done", "position": 512.0}, nil)
	if r.status != 200 {
		t.Fatalf("patch to done: %d %s", r.status, r.body)
	}
	doneBody := r.json(t)
	if doneBody["status"] != "done" || doneBody["completedAt"] == nil || doneBody["position"].(float64) != 512 {
		t.Fatalf("patch to done body = %v", doneBody)
	}
	r = request(t, "PATCH", fmt.Sprintf("/api/v1/workspaces/%s/tasks/%s", wsID, todo["id"]), ownerToken,
		map[string]any{"version": 2, "status": "backlog", "position": 100.0}, nil)
	if r.status != 200 || r.json(t)["completedAt"] != nil {
		t.Fatalf("patch out of done: %d %s", r.status, r.body)
	}
	// Offline replay of a board move through sync/mutations.
	r = request(t, "POST", "/api/v1/workspaces/"+wsID+"/sync/mutations", ownerToken, map[string]any{
		"mutations": []any{map[string]any{
			"mutationId": store.NewUUID(), "op": "update", "type": "task", "id": review["id"],
			"baseVersion": 1, "patch": map[string]any{"status": "done", "position": 2048.0},
		}},
	}, nil)
	if r.status != 200 {
		t.Fatalf("sync move: %d %s", r.status, r.body)
	}
	entry := r.json(t)["results"].([]any)[0].(map[string]any)
	if entry["status"] != "applied" {
		t.Fatalf("sync move result = %v", entry)
	}
	// Every dated type shows on the calendar with project/parent context.
	goal := createItem(t, ownerToken, wsID, "goals", map[string]any{"title": "Board Goal", "dueDate": "2026-05-11", "projectId": proj["id"]})
	createItem(t, ownerToken, wsID, "journal", map[string]any{"title": "Board Journal", "startDate": "2026-05-10"})
	ms := createItem(t, ownerToken, wsID, "milestones", map[string]any{"title": "Board Milestone", "parentId": goal["id"], "dueDate": "2026-05-12"})
	createItem(t, ownerToken, wsID, "decisions", map[string]any{
		"title": "Board Decision", "data": map[string]any{
			"alternatives": []string{"A"}, "rationale": "because", "outcome": "A", "reviewDate": "2026-05-13",
		},
	})
	learn := createItem(t, ownerToken, wsID, "learning", map[string]any{"title": "Board Learning", "projectId": proj["id"]})
	sess := createItem(t, ownerToken, wsID, "sessions", map[string]any{"title": "Board Session", "parentId": learn["id"], "startDate": "2026-05-14", "data": map[string]any{"minutes": 30}})
	createItem(t, ownerToken, wsID, "expenses", map[string]any{
		"title": "Board Expense", "startDate": "2026-05-15", "amountMinor": 100, "currency": "PHP",
		"data": map[string]any{"kind": "expense", "category": "Misc"},
	})
	entries := calendarEntries(t, request(t, "GET",
		"/api/v1/workspaces/"+wsID+"/calendar?from=2026-05-01&to=2026-05-31", ownerToken, nil, nil))
	byType := map[string]map[string]any{}
	for _, e := range entries {
		byType[e["type"].(string)] = e
	}
	for _, want := range []string{"task", "journal", "goal", "milestone", "decision", "session", "expense", "project"} {
		if _, ok := byType[want]; !ok {
			t.Fatalf("calendar missing type %s (have %v)", want, byType)
		}
	}
	if byType["project"]["startDate"] != "2026-05-01" || byType["project"]["endDate"] != "2026-05-20" {
		t.Fatalf("project span entry = %v", byType["project"])
	}
	if byType["task"]["projectName"] != "Board Project" {
		t.Fatalf("task projectName = %v (entry %v)", byType["task"]["projectName"], byType["task"])
	}
	if byType["milestone"]["parentId"] != goal["id"] {
		t.Fatalf("milestone parentId = %v want goal %v", byType["milestone"]["parentId"], goal["id"])
	}
	if byType["session"]["parentId"] != learn["id"] || byType["session"]["projectId"] != proj["id"] {
		t.Fatalf("session entry = %v want parent %v project %v", byType["session"], learn["id"], proj["id"])
	}
	_ = ms
	_ = sess
	// Export/import round-trip keeps backlog status and position.
	r = request(t, "POST", "/api/v1/workspaces/"+wsID+"/exports", ownerToken, map[string]any{}, nil)
	if r.status != 200 {
		t.Fatalf("export: %d %s", r.status, r.body[:min(200, len(r.body))])
	}
	dstWS := makeWorkspace(t, ownerToken, "Board Import Target")
	dstID := dstWS["id"].(string)
	r = multipartRequest(t, "POST", "/api/v1/workspaces/"+dstID+"/imports", ownerToken, nil, nil, "file", "export.zip", append([]byte{}, r.body...))
	if r.status != 200 {
		t.Fatalf("import: %d %s", r.status, r.body)
	}
	found := listItems(t, ownerToken, dstID, "tasks", "status=backlog")
	okRound := false
	for _, it := range found {
		if it["title"] == "Backlog task" {
			okRound = true
		}
	}
	if !okRound {
		t.Fatalf("imported backlog task not found under status=backlog: %v", found)
	}
}
