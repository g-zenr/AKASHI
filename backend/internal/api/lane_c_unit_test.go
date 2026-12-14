package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"akashi/backend/internal/store"
)

func TestComputeStreaksRules(t *testing.T) {
	logs := []habitLog{
		{Date: "2026-01-01", State: "done"},
		{Date: "2026-01-02", State: "done"},
		{Date: "2026-01-03", State: "skip"},
		{Date: "2026-01-04", State: "done"},
	}
	streak, longest := computeStreaks(logs, "2026-01-04")
	if streak != 3 || longest != 3 {
		t.Fatalf("streak=%d longest=%d want 3/3 (skip neither breaks nor extends)", streak, longest)
	}
	// Today not logged yet: streak ends yesterday.
	streak, longest = computeStreaks(logs, "2026-01-05")
	if streak != 3 || longest != 3 {
		t.Fatalf("yesterday-anchored streak=%d longest=%d want 3/3", streak, longest)
	}
	// A missing day breaks the current streak.
	streak, _ = computeStreaks(logs, "2026-01-06")
	if streak != 0 {
		t.Fatalf("streak after gap = %d want 0", streak)
	}
	// A later gap resets the longest run computation.
	logs2 := append(append([]habitLog{}, logs...),
		habitLog{Date: "2026-01-10", State: "done"})
	_, longest = computeStreaks(logs2, "2026-01-10")
	if longest != 3 {
		t.Fatalf("longest=%d want 3", longest)
	}
	if s, l := computeStreaks(nil, "2026-01-10"); s != 0 || l != 0 {
		t.Fatalf("empty streak=%d longest=%d", s, l)
	}
}

func TestSniffDocumentType(t *testing.T) {
	pdf := []byte("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n")
	if ct, ok := sniffDocumentType(".pdf", pdf); !ok || ct != "application/pdf" {
		t.Fatalf("pdf sniff = %q %v", ct, ok)
	}
	if _, ok := sniffDocumentType(".png", pdf); ok {
		t.Fatal("pdf bytes accepted as png")
	}
	png := append([]byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}, make([]byte, 32)...)
	if ct, ok := sniffDocumentType(".png", png); !ok || ct != "image/png" {
		t.Fatalf("png sniff = %q %v", ct, ok)
	}
	if _, ok := sniffDocumentType(".txt", png); ok {
		t.Fatal("png bytes accepted as txt")
	}
	webp := []byte("RIFF\x00\x00\x00\x00WEBPVP8 ")
	if ct, ok := sniffDocumentType(".webp", webp); !ok || ct != "image/webp" {
		t.Fatalf("webp sniff = %q %v", ct, ok)
	}
	if ct, ok := sniffDocumentType(".txt", []byte("plain text\nsecond line\n")); !ok || ct != "text/plain" {
		t.Fatalf("txt sniff = %q %v", ct, ok)
	}
	if ct, ok := sniffDocumentType(".md", []byte("# Heading\n\nbody\n")); !ok || ct != "text/markdown" {
		t.Fatalf("md sniff = %q %v", ct, ok)
	}
	if ct, ok := sniffDocumentType(".csv", []byte("a,b,c\n1,2,3\n")); !ok || ct != "text/csv" {
		t.Fatalf("csv sniff = %q %v", ct, ok)
	}
	html := []byte("<!DOCTYPE html><html><script>alert(1)</script></html>")
	if _, ok := sniffDocumentType(".txt", html); ok {
		t.Fatal("html accepted as txt")
	}
	if _, ok := sniffDocumentType(".zip", pdf); ok {
		t.Fatal("zip extension accepted")
	}
}

func TestSanitizeCSVCellAndMinorFormat(t *testing.T) {
	cases := map[string]string{
		"=2+5":      "'=2+5",
		"  @SUM(1)": "'@SUM(1)",
		"\t-calc":   "'-calc",
		"Groceries": "Groceries",
		"":          "",
	}
	for in, want := range cases {
		if got := sanitizeCSVCell(in); got != want {
			t.Errorf("sanitize(%q) = %q want %q", in, got, want)
		}
	}
	if got := minorToDecimalString(125050, "PHP"); got != "1250.50" {
		t.Fatalf("php amount = %q", got)
	}
	if got := minorToDecimalString(500, "JPY"); got != "500" {
		t.Fatalf("jpy amount = %q", got)
	}
	if got := minorToDecimalString(1234, "KWD"); got != "1.234" {
		t.Fatalf("kwd amount = %q", got)
	}
	if got := minorToDecimalString(-250, "PHP"); got != "-2.50" {
		t.Fatalf("negative amount = %q", got)
	}
	if got := minorToDecimalString(5, "PHP"); got != "0.05" {
		t.Fatalf("small amount = %q", got)
	}
}

func TestValidZipEntryName(t *testing.T) {
	for _, okName := range []string{"manifest.json", "notes/abc.md", "files/00000000-0000-0000-0000-000000000000-x.txt"} {
		if !validZipEntryName(okName) {
			t.Errorf("valid name rejected: %q", okName)
		}
	}
	for _, bad := range []string{"../evil.txt", "notes/../../evil", "/abs/path", "notes//x.md", "a\\b", "C:/evil", "./x", ""} {
		if validZipEntryName(bad) {
			t.Errorf("unsafe name accepted: %q", bad)
		}
	}
}

func TestCalendarDSTExpansionUnit(t *testing.T) {
	start := time.Date(2026, 3, 1, 14, 0, 0, 0, time.UTC) // 09:00 EST
	end := start.Add(time.Hour)
	it := &store.Item{
		ID: "11111111-1111-1111-1111-111111111111", Type: "event", Title: "NY standup",
		Status: "scheduled", StartAt: &start, EndAt: &end,
		Data: map[string]json.RawMessage{
			"timezone":   json.RawMessage(`"America/New_York"`),
			"recurrence": json.RawMessage(`{"rrule":"FREQ=WEEKLY","timezone":"America/New_York","exdates":["2026-03-22"],"overrides":{"2026-03-15":{"title":"Late","startAt":"2026-03-15T14:30:00Z","endAt":"2026-03-15T15:30:00Z"}}}`),
		},
	}
	entries := calendarEventEntries(it, "Asia/Manila", "2026-03-01", "2026-03-31")
	if len(entries) != 4 {
		t.Fatalf("entries = %d (%+v)", len(entries), entries)
	}
	byOcc := map[string]calendarEntry{}
	for _, e := range entries {
		byOcc[e.Occurrence] = e
	}
	// Mar 1 EST 09:00 = 14:00Z; Mar 8 DST starts: 09:00 EDT = 13:00Z.
	if got := *byOcc["2026-03-01"].StartAt; got != "2026-03-01T14:00:00Z" {
		t.Fatalf("Mar1 start = %s", got)
	}
	if got := *byOcc["2026-03-08"].StartAt; got != "2026-03-08T13:00:00Z" {
		t.Fatalf("Mar8 DST start = %s want 13:00Z", got)
	}
	if byOcc["2026-03-15"].Title != "Late" || *byOcc["2026-03-15"].StartAt != "2026-03-15T14:30:00Z" {
		t.Fatalf("override Mar15 = %+v", byOcc["2026-03-15"])
	}
	if _, present := byOcc["2026-03-22"]; present {
		t.Fatal("exdated Mar22 present")
	}
	if got := *byOcc["2026-03-29"].StartAt; got != "2026-03-29T13:00:00Z" {
		t.Fatalf("Mar29 start = %s", got)
	}
	for _, e := range entries {
		if !e.Recurring || e.AllDay || e.ItemID != it.ID {
			t.Fatalf("entry meta = %+v", e)
		}
	}
}

func TestCalendarAllDayExdateUnit(t *testing.T) {
	start := "2026-01-05"
	it := &store.Item{
		ID: "22222222-2222-2222-2222-222222222222", Type: "event", Title: "Holiday",
		Status: "scheduled", StartDate: &start,
		Data: map[string]json.RawMessage{
			"recurrence": json.RawMessage(`{"rrule":"FREQ=WEEKLY","exdates":["2026-01-19"]}`),
			"endDate":    json.RawMessage(`"2026-01-06"`),
		},
	}
	entries := calendarEventEntries(it, "UTC", "2026-01-01", "2026-01-31")
	if len(entries) != 3 {
		t.Fatalf("allday entries = %+v", entries)
	}
	var occs []string
	for _, e := range entries {
		occs = append(occs, e.Occurrence)
		if !e.AllDay || *e.StartDate != e.Occurrence || *e.EndDate != addDaysStr(e.Occurrence, 1) {
			t.Fatalf("allday entry = %+v", e)
		}
	}
	if strings.Join(occs, ",") != "2026-01-05,2026-01-12,2026-01-26" {
		t.Fatalf("occurrences = %v", occs)
	}
}
