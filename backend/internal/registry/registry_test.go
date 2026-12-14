package registry

import (
	"encoding/json"
	"testing"
	"time"
)

func TestAllFifteenTypes(t *testing.T) {
	want := []string{"task", "note", "project", "inbox", "event", "journal", "bookmark", "document", "decision", "habit", "goal", "milestone", "expense", "learning", "session"}
	if len(Types) != 15 {
		t.Fatalf("got %d types", len(Types))
	}
	seen := map[string]bool{}
	for _, typ := range want {
		d, ok := Types[typ]
		if !ok {
			t.Fatalf("missing type %s", typ)
		}
		if !d.ValidStatus(d.Default) {
			t.Fatalf("default status %q invalid for %s", d.Default, typ)
		}
		if seen[d.Collection] {
			t.Fatalf("duplicate collection %s", d.Collection)
		}
		seen[d.Collection] = true
		c, ok := ByCollection(d.Collection)
		if !ok || c.Type != typ {
			t.Fatalf("collection lookup broken for %s", typ)
		}
	}
}

func raw(s string) json.RawMessage { return json.RawMessage(s) }

func TestTaskBoardStatuses(t *testing.T) {
	d := Types["task"]
	want := []string{"backlog", "todo", "in_progress", "in_review", "done", "cancelled"}
	if len(d.Statuses) != len(want) {
		t.Fatalf("task statuses = %v, want %v", d.Statuses, want)
	}
	for i, s := range want {
		if d.Statuses[i] != s || !d.ValidStatus(s) {
			t.Fatalf("task status[%d] = %q (valid=%v), want %q", i, d.Statuses[i], d.ValidStatus(s), s)
		}
	}
	if d.Default != "todo" {
		t.Fatalf("new tasks must start in todo, got %q", d.Default)
	}
	if d.IsCompletedStatus("backlog") || d.IsCompletedStatus("in_review") {
		t.Fatal("backlog/in_review must not count as completed")
	}
	if !d.IsCompletedStatus("done") {
		t.Fatal("done must count as completed")
	}
}

func TestValidateDataTaskRecurrence(t *testing.T) {
	good := map[string]json.RawMessage{"recurrence": raw(`{"rrule":"FREQ=WEEKLY;INTERVAL=1","timezone":"Asia/Manila"}`)}
	if f := ValidateData("task", good); len(f) != 0 {
		t.Fatalf("valid recurrence rejected: %v", f)
	}
	bad := map[string]json.RawMessage{"recurrence": raw(`{"rrule":"FREQ=NOPE"}`)}
	if f := ValidateData("task", bad); len(f) == 0 {
		t.Fatal("invalid RRULE accepted")
	}
	badTZ := map[string]json.RawMessage{"recurrence": raw(`{"rrule":"FREQ=DAILY","timezone":"Mars/Olympus"}`)}
	if f := ValidateData("task", badTZ); len(f) == 0 {
		t.Fatal("invalid timezone accepted")
	}
}

func TestValidateDataBookmarkAndExpense(t *testing.T) {
	if f := ValidateData("bookmark", map[string]json.RawMessage{"url": raw(`"javascript:alert(1)"`)}); len(f) == 0 {
		t.Fatal("javascript url accepted")
	}
	if f := ValidateData("bookmark", map[string]json.RawMessage{"url": raw(`"https://example.com/x"`)}); len(f) != 0 {
		t.Fatalf("https url rejected: %v", f)
	}
	if f := ValidateData("expense", map[string]json.RawMessage{"kind": raw(`"transfer"`)}); len(f) == 0 {
		t.Fatal("bad expense kind accepted")
	}
}

func TestValidRRULE(t *testing.T) {
	if !ValidRRULE("FREQ=MONTHLY;BYMONTHDAY=1", time.UTC) {
		t.Fatal("monthly rule rejected")
	}
	if ValidRRULE("FREQ=DAILY;COUNT=abc", time.UTC) {
		t.Fatal("bad count accepted")
	}
}
