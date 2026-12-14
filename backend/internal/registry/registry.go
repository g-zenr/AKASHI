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
	def("task", "tasks", "todo", false, "backlog", "todo", "in_progress", "in_review", "done", "cancelled")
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

// DocumentContentTypes is the sniffed-type allowlist for uploads.
var DocumentContentTypes = []string{
	"application/pdf", "text/plain", "text/markdown", "text/csv",
	"image/png", "image/jpeg", "image/gif", "image/webp",
}

var documentContentTypes = func() map[string]bool {
	m := make(map[string]bool, len(DocumentContentTypes))
	for _, c := range DocumentContentTypes {
		m[c] = true
	}
	return m
}()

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
	validateRecurrence := func(rec map[string]json.RawMessage) {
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
		if raw, present := rec["exdates"]; present && string(raw) != "null" {
			var arr []string
			if json.Unmarshal(raw, &arr) != nil {
				fields["recurrence.exdates"] = "must be an array of YYYY-MM-DD dates"
			} else {
				if len(arr) > 1000 {
					fields["recurrence.exdates"] = "at most 1000 exdates"
				}
				for _, d := range arr {
					if _, err := ParseDate(d); err != nil {
						fields["recurrence.exdates"] = "must be YYYY-MM-DD dates"
						break
					}
				}
			}
		}
		if raw, present := rec["overrides"]; present && string(raw) != "null" {
			var ov map[string]map[string]json.RawMessage
			if json.Unmarshal(raw, &ov) != nil {
				fields["recurrence.overrides"] = "must be an object keyed by occurrence date"
			} else {
				if len(ov) > 1000 {
					fields["recurrence.overrides"] = "at most 1000 overrides"
				}
				for date, entry := range ov {
					if _, err := ParseDate(date); err != nil {
						fields["recurrence.overrides"] = "keys must be YYYY-MM-DD occurrence dates"
						continue
					}
					for k2, v2 := range entry {
						key := "recurrence.overrides." + date + "." + k2
						switch k2 {
						case "title":
							var s string
							if json.Unmarshal(v2, &s) != nil || len(strings.TrimSpace(s)) == 0 || len(s) > 500 {
								fields[key] = "must be a title of 1-500 chars"
							}
						case "startAt", "endAt":
							var s string
							if json.Unmarshal(v2, &s) != nil {
								fields[key] = "must be an RFC3339 instant"
							} else if _, err := time.Parse(time.RFC3339Nano, s); err != nil {
								fields[key] = "must be an RFC3339 instant"
							}
						case "startDate", "endDate":
							var s string
							if json.Unmarshal(v2, &s) != nil {
								fields[key] = "must be YYYY-MM-DD"
							} else if _, err := ParseDate(s); err != nil {
								fields[key] = "must be YYYY-MM-DD"
							}
						default:
							fields[key] = "unknown override field"
						}
					}
				}
			}
		}
	}

	switch typ {
	case "task":
		if n, ok := getInt("estimateMinutes"); ok && n < 0 {
			fields["estimateMinutes"] = "must be >= 0"
		}
		if rec, ok := getObject("recurrence"); ok {
			validateRecurrence(rec)
		}
	case "event":
		if s, ok := getString("timezone"); ok {
			checkTZ("timezone", s)
		}
		if rec, ok := getObject("recurrence"); ok {
			validateRecurrence(rec)
		}
		if s, ok := getString("endDate"); ok {
			if _, err := ParseDate(s); err != nil {
				fields["endDate"] = "must be YYYY-MM-DD"
			}
		}
	case "journal":
		if s, ok := getString("mood"); ok && len(s) > 50 {
			fields["mood"] = "must be <= 50 chars"
		}
		if s, ok := getString("template"); ok && len(s) > 50 {
			fields["template"] = "must be <= 50 chars"
		}
	case "bookmark":
		s, ok := getString("url")
		// url may arrive at create time only; the caller checks presence
		// separately because PATCH merges make it optional there.
		if ok {
			u, err := url.Parse(s)
			scheme := strings.ToLower(u.Scheme)
			if err != nil || (scheme != "http" && scheme != "https") || u.Host == "" || u.User != nil || s != strings.TrimSpace(s) || strings.ContainsAny(s, " \t\r\n\x00") {
				fields["url"] = "must be an http(s) URL without credentials"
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
		if n, ok := getInt("size"); ok && n < 0 {
			fields["size"] = "must be >= 0"
		}
		if s, ok := getString("filename"); ok {
			if len(s) == 0 || len(s) > 255 || strings.ContainsAny(s, "/\\\x00\r\n") {
				fields["filename"] = "must be a plain file name of 1-255 chars"
			}
		}
		if s, ok := getString("contentType"); ok && !documentContentTypes[s] {
			fields["contentType"] = "must be an allowed document content type"
		}
		if s, ok := getString("objectKey"); ok {
			if len(s) == 0 || len(s) > 1024 || strings.HasPrefix(s, "/") || strings.Contains(s, "..") {
				fields["objectKey"] = "invalid object key"
			}
		}
	case "decision":
		if raw, present := data["alternatives"]; present && string(raw) != "null" {
			var arr []string
			if json.Unmarshal(raw, &arr) != nil {
				fields["alternatives"] = "must be an array of strings"
			} else {
				if len(arr) > 50 {
					fields["alternatives"] = "at most 50 alternatives"
				}
				for _, a := range arr {
					if len(a) > 500 {
						fields["alternatives"] = "each alternative must be <= 500 chars"
						break
					}
				}
			}
		}
		if s, ok := getString("rationale"); ok && len(s) > 20000 {
			fields["rationale"] = "must be <= 20000 chars"
		}
		if s, ok := getString("outcome"); ok && len(s) > 500 {
			fields["outcome"] = "must be <= 500 chars"
		}
		if s, ok := getString("context"); ok && len(s) > 20000 {
			fields["context"] = "must be <= 20000 chars"
		}
		if s, ok := getString("reviewDate"); ok && s != "" {
			if _, err := ParseDate(s); err != nil {
				fields["reviewDate"] = "must be YYYY-MM-DD"
			}
		}
	case "habit":
		if s, ok := getString("frequency"); ok {
			switch s {
			case "daily", "weekdays", "weekends", "weekly":
			default:
				fields["frequency"] = "must be daily, weekdays, weekends or weekly"
			}
		}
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
		if s, ok := getString("kind"); ok && len(s) > 100 {
			fields["kind"] = "must be <= 100 chars"
		}
		if n, ok := getInt("progress"); ok && (n < 0 || n > 100) {
			fields["progress"] = "must be between 0 and 100"
		}
	case "session":
		if n, ok := getInt("minutes"); ok && n < 0 {
			fields["minutes"] = "must be >= 0"
		}
		if n, ok := getInt("durationMinutes"); ok && n < 0 {
			fields["durationMinutes"] = "must be >= 0"
		}
	case "goal":
		if raw, ok := data["targetValue"]; ok && string(raw) != "null" {
			var f float64
			if json.Unmarshal(raw, &f) != nil || f < 0 || math.IsInf(f, 0) || math.IsNaN(f) {
				fields["targetValue"] = "must be a non-negative number"
			}
		}
		if raw, ok := data["currentValue"]; ok && string(raw) != "null" {
			var f float64
			if json.Unmarshal(raw, &f) != nil || f < 0 || math.IsInf(f, 0) || math.IsNaN(f) {
				fields["currentValue"] = "must be a non-negative number"
			}
		}
		if s, ok := getString("unit"); ok && len(s) > 50 {
			fields["unit"] = "must be <= 50 chars"
		}
		if n, ok := getInt("progress"); ok && (n < 0 || n > 100) {
			fields["progress"] = "must be between 0 and 100"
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

type RecurrenceOverride struct {
	Title     *string
	StartAt   *string
	EndAt     *string
	StartDate *string
	EndDate   *string
}

type Recurrence struct {
	RRULE     string
	Timezone  string
	Exdates   []string
	Overrides map[string]RecurrenceOverride
}

// ParseRecurrenceFull extracts the full recurrence object (rule, exdates,
// overrides) from validated item data.
func ParseRecurrenceFull(data map[string]json.RawMessage) (Recurrence, bool) {
	raw, ok := data["recurrence"]
	if !ok {
		return Recurrence{}, false
	}
	var rawRec struct {
		RRULE    string   `json:"rrule"`
		Timezone string   `json:"timezone"`
		Exdates  []string `json:"exdates"`
	}
	if json.Unmarshal(raw, &rawRec) != nil || rawRec.RRULE == "" {
		return Recurrence{}, false
	}
	out := Recurrence{RRULE: rawRec.RRULE, Timezone: rawRec.Timezone, Exdates: rawRec.Exdates, Overrides: map[string]RecurrenceOverride{}}
	// overrideAlias has no json tags; decode fields manually from raw maps.
	var recMap map[string]json.RawMessage
	_ = json.Unmarshal(raw, &recMap)
	if ovRaw, ok := recMap["overrides"]; ok {
		var ovMap map[string]map[string]json.RawMessage
		if json.Unmarshal(ovRaw, &ovMap) == nil {
			for date, entry := range ovMap {
				var o RecurrenceOverride
				strp := func(k string) *string {
					v, present := entry[k]
					if !present || string(v) == "null" {
						return nil
					}
					var s string
					if json.Unmarshal(v, &s) != nil {
						return nil
					}
					return &s
				}
				o.Title = strp("title")
				o.StartAt = strp("startAt")
				o.EndAt = strp("endAt")
				o.StartDate = strp("startDate")
				o.EndDate = strp("endDate")
				out.Overrides[date] = o
			}
		}
	}
	if out.Exdates == nil {
		out.Exdates = []string{}
	}
	return out, true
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
