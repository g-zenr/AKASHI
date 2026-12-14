package registry

import (
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata"

	rrulelib "github.com/teambition/rrule-go"
)

type TypeDef struct {
	Type       string
	Collection string
	Statuses   []string
	Default    string
	Revisions  bool
}

var Types = map[string]*TypeDef{}

var byCollection = map[string]*TypeDef{}

func def(typ, collection, defStatus string, revisions bool, statuses ...string) {
	d := &TypeDef{Type: typ, Collection: collection, Default: defStatus, Revisions: revisions, Statuses: statuses}
	Types[typ] = d
	byCollection[collection] = d
}

func init() {
	def("task", "tasks", "todo", false, "todo", "in_progress", "done", "cancelled")
	def("note", "notes", "active", true, "draft", "active")
	def("project", "projects", "planning", false, "planning", "active", "on_hold", "completed", "cancelled")
	def("inbox", "inbox", "captured", false, "captured", "processed")
	def("event", "events", "scheduled", false, "scheduled", "completed", "cancelled")
	def("journal", "journal", "draft", true, "draft", "published")
	def("bookmark", "bookmarks", "unread", false, "unread", "reading", "saved")
	def("document", "documents", "uploading", false, "uploading", "ready", "failed")
	def("decision", "decisions", "proposed", true, "proposed", "accepted", "superseded", "rejected")
	def("habit", "habits", "active", false, "active", "paused")
	def("goal", "goals", "active", false, "active", "achieved", "abandoned")
	def("milestone", "milestones", "pending", false, "pending", "achieved", "missed")
	def("expense", "expenses", "recorded", false, "pending", "recorded")
	def("learning", "learning", "planned", false, "planned", "in_progress", "completed", "paused")
	def("session", "sessions", "planned", false, "planned", "completed", "cancelled")
}

func ByType(t string) (*TypeDef, bool) {
	d, ok := Types[t]
	return d, ok
}

func ByCollection(c string) (*TypeDef, bool) {
	d, ok := byCollection[c]
	return d, ok
}

func (d *TypeDef) ValidStatus(s string) bool {
	for _, x := range d.Statuses {
		if x == s {
			return true
		}
	}
	return false
}

// CompletedStatuses are statuses that count as finished for dashboard rules.
func (d *TypeDef) IsCompletedStatus(s string) bool {
	switch s {
	case "done", "completed", "achieved", "reached", "recorded", "published", "saved", "ready":
		return true
	}
	return false
}

var (
	currencyRe = regexp.MustCompile(`^[A-Z]{3}$`)
	sha256Re   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	dateRe     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

func ValidCurrency(s string) bool { return currencyRe.MatchString(s) }

func ParseDate(s string) (time.Time, error) {
	if !dateRe.MatchString(s) {
		return time.Time{}, fmt.Errorf("must be YYYY-MM-DD")
	}
	return time.Parse("2006-01-02", s)
}

// ValidateData checks known per-type data fields when present. Unknown keys
// pass through (forward compatibility); the promoted columns carry the
// cross-type invariants. Returns field name -> message.
func ValidateData(typ string, data map[string]json.RawMessage) map[string]string {
	fields := map[string]string{}
	getString := func(k string) (string, bool) {
		raw, ok := data[k]
		if !ok || string(raw) == "null" {
			return "", false
		}
		var s string
		if json.Unmarshal(raw, &s) != nil {
			fields[k] = "must be a string"
			return "", false
		}
		return s, true
	}
	getInt := func(k string) (int64, bool) {
		raw, ok := data[k]
		if !ok || string(raw) == "null" {
			return 0, false
		}
		var n int64
		if json.Unmarshal(raw, &n) != nil {
			fields[k] = "must be an integer"
			return 0, false
		}
		return n, true
	}
	getObject := func(k string) (map[string]json.RawMessage, bool) {
		raw, ok := data[k]
		if !ok || string(raw) == "null" {
			return nil, false
		}
		var m map[string]json.RawMessage
		if json.Unmarshal(raw, &m) != nil {
			fields[k] = "must be an object"
			return nil, false
		}
		return m, true
	}
	checkTZ := func(k, v string) {
		if _, err := time.LoadLocation(v); err != nil {
			fields[k] = "must be an IANA timezone"
		}
	}

	switch typ {
	case "task":
		if n, ok := getInt("estimateMinutes"); ok && n < 0 {
			fields["estimateMinutes"] = "must be >= 0"
		}
		if rec, ok := getObject("recurrence"); ok {
			rr, present := rec["rrule"]
			if !present {
				fields["recurrence.rrule"] = "required when recurrence is set"
			} else {
				var s string
				if json.Unmarshal(rr, &s) != nil || !ValidRRULE(s, time.UTC) {
					fields["recurrence.rrule"] = "must be a valid RRULE"
				}
			}
			if tzv, present := rec["timezone"]; present {
				var s string
				if json.Unmarshal(tzv, &s) != nil {
					fields["recurrence.timezone"] = "must be a string"
				} else {
					checkTZ("recurrence.timezone", s)
				}
			}
		}
	case "event":
		if s, ok := getString("timezone"); ok {
			checkTZ("timezone", s)
		}
	case "journal":
		if s, ok := getString("mood"); ok && len(s) > 50 {
			fields["mood"] = "must be <= 50 chars"
		}
	case "bookmark":
		s, ok := getString("url")
		// url may arrive at create time only; the caller checks presence
		// separately because PATCH merges make it optional there.
		if ok {
			u, err := url.Parse(s)
			if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
				fields["url"] = "must be an http(s) URL"
			}
			if len(s) > 2000 {
				fields["url"] = "must be <= 2000 chars"
			}
		}
	case "document":
		if s, ok := getString("sha256"); ok && !sha256Re.MatchString(s) {
			fields["sha256"] = "must be 64 lowercase hex chars"
		}
		if n, ok := getInt("sizeBytes"); ok && n < 0 {
			fields["sizeBytes"] = "must be >= 0"
		}
	case "habit":
		if sched, ok := getObject("schedule"); ok {
			if n, present := sched["targetPerWeek"]; present {
				var v int64
				if json.Unmarshal(n, &v) != nil || v < 1 || v > 7 {
					fields["schedule.targetPerWeek"] = "must be between 1 and 7"
				}
			}
			if wd, present := sched["weekdays"]; present {
				var arr []int64
				if json.Unmarshal(wd, &arr) != nil {
					fields["schedule.weekdays"] = "must be an array of weekday numbers 0-6"
				} else {
					for _, d := range arr {
						if d < 0 || d > 6 {
							fields["schedule.weekdays"] = "must be an array of weekday numbers 0-6"
							break
						}
					}
				}
			}
		}
	case "expense":
		if s, ok := getString("kind"); ok && s != "income" && s != "expense" {
			fields["kind"] = "must be income or expense"
		}
		if s, ok := getString("category"); ok && len(s) > 100 {
			fields["category"] = "must be <= 100 chars"
		}
	case "learning":
		if s, ok := getString("level"); ok {
			switch s {
			case "beginner", "intermediate", "advanced", "expert":
			default:
				fields["level"] = "must be beginner|intermediate|advanced|expert"
			}
		}
	case "session":
		if n, ok := getInt("durationMinutes"); ok && n <= 0 {
			fields["durationMinutes"] = "must be > 0"
		}
	case "goal":
		if raw, ok := data["targetValue"]; ok && string(raw) != "null" {
			var f float64
			if json.Unmarshal(raw, &f) != nil || f < 0 || math.IsInf(f, 0) || math.IsNaN(f) {
				fields["targetValue"] = "must be a non-negative number"
			}
		}
	}
	if raw, ok := data["progressPercent"]; ok && string(raw) != "null" && (typ == "goal" || typ == "learning") {
		var f float64
		if json.Unmarshal(raw, &f) != nil || f < 0 || f > 100 {
			fields["progressPercent"] = "must be between 0 and 100"
		}
	}
	return fields
}

func ValidRRULE(s string, loc *time.Location) bool {
	if strings.TrimSpace(s) == "" || len(s) > 500 {
		return false
	}
	opt, err := rrulelib.StrToROptionInLocation(s, loc)
	if err != nil {
		return false
	}
	opt.Dtstart = time.Date(2026, 1, 5, 9, 0, 0, 0, loc)
	_, err = rrulelib.NewRRule(*opt)
	return err == nil
}

// ParseRecurrence extracts (rruleString, timezoneName) from validated task data.
func ParseRecurrence(data map[string]json.RawMessage) (string, string, bool) {
	raw, ok := data["recurrence"]
	if !ok {
		return "", "", false
	}
	var rec map[string]json.RawMessage
	if json.Unmarshal(raw, &rec) != nil {
		return "", "", false
	}
	var rule, tz string
	if v, ok := rec["rrule"]; ok {
		_ = json.Unmarshal(v, &rule)
	}
	if v, ok := rec["timezone"]; ok {
		_ = json.Unmarshal(v, &tz)
	}
	if rule == "" {
		return "", "", false
	}
	return rule, tz, true
}

// NormalizeTagName: trim, collapse whitespace, keep display case; normalized
// form is the lowercase version.
func NormalizeTagName(s string) (display, normalized string) {
	display = strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
	normalized = strings.ToLower(display)
	return display, normalized
}
