package registry

import (
	"encoding/json"
	"testing"
)

func TestValidateEventRecurrenceAndOverrides(t *testing.T) {
	good := map[string]json.RawMessage{
		"recurrence": raw(`{"rrule":"FREQ=WEEKLY;INTERVAL=2","timezone":"America/New_York","exdates":["2026-03-08"],"overrides":{"2026-03-15":{"title":"Moved","startAt":"2026-03-15T14:30:00Z"}}}`),
		"endDate":    raw(`"2026-01-06"`),
	}
	if f := ValidateData("event", good); len(f) != 0 {
		t.Fatalf("valid event rejected: %v", f)
	}
	bads := []map[string]json.RawMessage{
		{"recurrence": raw(`{"rrule":"FREQ=NOPE"}`)},
		{"recurrence": raw(`{"rrule":"FREQ=DAILY","exdates":["2026-13-01"]}`)},
		{"recurrence": raw(`{"rrule":"FREQ=DAILY","overrides":{"not-a-date":{"title":"x"}}}`)},
		{"recurrence": raw(`{"rrule":"FREQ=DAILY","overrides":{"2026-01-05":{"startAt":"tomorrow"}}}`)},
		{"recurrence": raw(`{"exdates":[]}`)},
		{"timezone": raw(`"Mars/Olympus"`)},
		{"endDate": raw(`"01/02/2026"`)},
	}
	for i, bad := range bads {
		if f := ValidateData("event", bad); len(f) == 0 {
			t.Fatalf("bad event %d accepted", i)
		}
	}
}

func TestValidateBookmarkURLRules(t *testing.T) {
	for _, u := range []string{
		"javascript:alert(1)", "data:text/html,hi", "ftp://example.com/x",
		"https://user:pass@example.com/", "https://example.com/a b", "//example.com/x", "https://",
	} {
		if f := ValidateData("bookmark", map[string]json.RawMessage{"url": raw(jsonString(u))}); len(f) == 0 {
			t.Fatalf("unsafe url accepted: %s", u)
		}
	}
	if f := ValidateData("bookmark", map[string]json.RawMessage{"url": raw(`"HTTPS://Example.COM/Path"`)}); len(f) != 0 {
		t.Fatalf("uppercase scheme rejected: %v", f)
	}
}

func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func TestValidateDecisionHabitGoalLearningSession(t *testing.T) {
	if f := ValidateData("decision", map[string]json.RawMessage{
		"alternatives": raw(`["A","B"]`), "reviewDate": raw(`"2026-12-31"`),
	}); len(f) != 0 {
		t.Fatalf("valid decision rejected: %v", f)
	}
	if f := ValidateData("decision", map[string]json.RawMessage{"reviewDate": raw(`"2026-02-30"`)}); len(f) == 0 {
		t.Fatal("invalid reviewDate accepted")
	}
	if f := ValidateData("decision", map[string]json.RawMessage{"alternatives": raw(`"A"`)}); len(f) == 0 {
		t.Fatal("non-array alternatives accepted")
	}
	if f := ValidateData("habit", map[string]json.RawMessage{"frequency": raw(`"hourly"`)}); len(f) == 0 {
		t.Fatal("bad frequency accepted")
	}
	if f := ValidateData("habit", map[string]json.RawMessage{"frequency": raw(`"weekdays"`)}); len(f) != 0 {
		t.Fatalf("weekdays rejected: %v", f)
	}
	if f := ValidateData("goal", map[string]json.RawMessage{"progress": raw(`101`)}); len(f) == 0 {
		t.Fatal("goal progress 101 accepted")
	}
	if f := ValidateData("goal", map[string]json.RawMessage{"progress": raw(`40.5`)}); len(f) == 0 {
		t.Fatal("goal progress 40.5 accepted")
	}
	if f := ValidateData("goal", map[string]json.RawMessage{"progress": raw(`40`)}); len(f) != 0 {
		t.Fatalf("goal progress 40 rejected: %v", f)
	}
	if f := ValidateData("learning", map[string]json.RawMessage{"progress": raw(`-1`)}); len(f) == 0 {
		t.Fatal("learning progress -1 accepted")
	}
	if f := ValidateData("session", map[string]json.RawMessage{"minutes": raw(`-5`)}); len(f) == 0 {
		t.Fatal("session minutes -5 accepted")
	}
	if f := ValidateData("session", map[string]json.RawMessage{"minutes": raw(`0`)}); len(f) != 0 {
		t.Fatalf("session minutes 0 rejected: %v", f)
	}
	if f := ValidateData("session", map[string]json.RawMessage{"minutes": raw(`45`)}); len(f) != 0 {
		t.Fatalf("session minutes 45 rejected: %v", f)
	}
}

func TestValidateDocumentData(t *testing.T) {
	good := map[string]json.RawMessage{
		"filename": raw(`"report.pdf"`), "contentType": raw(`"application/pdf"`),
		"size": raw(`123`), "sha256": raw(`"` + "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" + `"`),
	}
	if f := ValidateData("document", good); len(f) != 0 {
		t.Fatalf("valid document rejected: %v", f)
	}
	if f := ValidateData("document", map[string]json.RawMessage{"contentType": raw(`"text/html"`)}); len(f) == 0 {
		t.Fatal("html content type accepted")
	}
	if f := ValidateData("document", map[string]json.RawMessage{"filename": raw(`"../evil.pdf"`)}); len(f) == 0 {
		t.Fatal("path filename accepted")
	}
	if f := ValidateData("document", map[string]json.RawMessage{"size": raw(`-1`)}); len(f) == 0 {
		t.Fatal("negative size accepted")
	}
}
