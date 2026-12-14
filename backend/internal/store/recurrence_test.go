package store

import (
	"encoding/json"
	"testing"
	"time"
)

func taskWith(data string, dueDate, startDate string, startAt *time.Time) *Item {
	it := &Item{Type: "task", Title: "Water plants", Status: "todo", Data: map[string]json.RawMessage{}}
	if data != "" {
		var m map[string]json.RawMessage
		_ = json.Unmarshal([]byte(data), &m)
		it.Data = m
	}
	if dueDate != "" {
		it.DueDate = &dueDate
	}
	if startDate != "" {
		it.StartDate = &startDate
	}
	it.StartAt = startAt
	return it
}

func TestNextOccurrenceWeeklyDueDate(t *testing.T) {
	it := taskWith(`{"recurrence":{"rrule":"FREQ=WEEKLY","timezone":"Asia/Manila"}}`, "2026-01-05", "", nil)
	nxt := NextOccurrence(it, "Asia/Manila")
	if nxt == nil || nxt.DueDate == nil || *nxt.DueDate != "2026-01-12" {
		t.Fatalf("weekly next = %+v", nxt)
	}
	if nxt.Status != "todo" || nxt.CompletedAt != nil {
		t.Fatal("next occurrence must be reset to todo")
	}
}

func TestNextOccurrenceDailyAcrossDST(t *testing.T) {
	// 2026-03-07 09:00 EST = 14:00Z; next day is EDT (DST starts Mar 8) = 13:00Z.
	start := time.Date(2026, 3, 7, 14, 0, 0, 0, time.UTC)
	it := taskWith(`{"recurrence":{"rrule":"FREQ=DAILY","timezone":"America/New_York"}}`, "", "", &start)
	nxt := NextOccurrence(it, "UTC")
	if nxt == nil || nxt.StartAt == nil {
		t.Fatal("no next occurrence across DST")
	}
	want := time.Date(2026, 3, 8, 13, 0, 0, 0, time.UTC)
	if !nxt.StartAt.Equal(want) {
		t.Fatalf("DST next = %v want %v", nxt.StartAt, want)
	}
}

func TestNextOccurrenceCountExhausted(t *testing.T) {
	it := taskWith(`{"recurrence":{"rrule":"FREQ=DAILY;COUNT=1"}}`, "2026-01-05", "", nil)
	if nxt := NextOccurrence(it, "Asia/Manila"); nxt != nil {
		t.Fatalf("exhausted rule produced occurrence: %+v", nxt)
	}
}

func TestNextOccurrenceNoRecurrence(t *testing.T) {
	it := taskWith(`{}`, "2026-01-05", "", nil)
	if nxt := NextOccurrence(it, "Asia/Manila"); nxt != nil {
		t.Fatal("non-recurring task produced occurrence")
	}
}
