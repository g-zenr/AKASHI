package store

import (
	"encoding/json"
	"time"

	rrulelib "github.com/teambition/rrule-go"

	"akashi/backend/internal/registry"
)

// NextOccurrence computes the following occurrence of a recurring task.
// Returns a copy with advanced dates, or nil when the rule is exhausted
// or no anchor date exists.
func NextOccurrence(cur *Item, workspaceTZ string) *Item {
	ruleStr, tzName, ok := registry.ParseRecurrence(cur.Data)
	if !ok {
		return nil
	}
	locName := tzName
	if locName == "" {
		locName = workspaceTZ
	}
	loc, err := time.LoadLocation(locName)
	if err != nil {
		loc = time.UTC
	}
	// Anchor: start instant, else due date, else start date.
	// (The items table has no due_at column; due dates are date-only.)
	var anchor time.Time
	anchorField := ""
	switch {
	case cur.StartAt != nil:
		anchor, anchorField = *cur.StartAt, "startAt"
	case cur.DueDate != nil && *cur.DueDate != "":
		d, err := time.ParseInLocation("2006-01-02", *cur.DueDate, loc)
		if err != nil {
			return nil
		}
		anchor, anchorField = d, "dueDate"
	case cur.StartDate != nil && *cur.StartDate != "":
		d, err := time.ParseInLocation("2006-01-02", *cur.StartDate, loc)
		if err != nil {
			return nil
		}
		anchor, anchorField = d, "startDate"
	default:
		return nil
	}
	opt, err := rrulelib.StrToROptionInLocation(ruleStr, loc)
	if err != nil {
		return nil
	}
	opt.Dtstart = anchor.In(loc)
	rule, err := rrulelib.NewRRule(*opt)
	if err != nil {
		return nil
	}
	next := rule.After(anchor.In(loc), false)
	if next.IsZero() {
		return nil
	}
	delta := next.Sub(anchor)
	dayDiff := int(next.In(loc).Sub(time.Date(anchor.Year(), anchor.Month(), anchor.Day(), 0, 0, 0, 0, loc)).Hours() / 24)
	_ = dayDiff

	nxt := *cur
	nxt.ID = NewUUID()
	nxt.Status = registry.Types["task"].Default
	nxt.CompletedAt = nil
	nxt.ArchivedAt = nil
	nxt.DeletedAt = nil
	nxt.Pinned = false
	nxt.Version = 1
	// clone data so mutations never alias the completed row
	nd := make(map[string]json.RawMessage, len(cur.Data))
	for k, v := range cur.Data {
		nd[k] = v
	}
	nxt.Data = nd
	if cur.Tags != nil {
		nxt.Tags = append([]string{}, cur.Tags...)
	}
	shiftDate := func(s *string) *string {
		if s == nil || *s == "" {
			return nil
		}
		d, err := time.ParseInLocation("2006-01-02", *s, loc)
		if err != nil {
			return s
		}
		nd2 := d.AddDate(0, 0, dayDiffFor(anchor, next, loc))
		str := nd2.Format("2006-01-02")
		return &str
	}
	shiftInstant := func(t *time.Time) *time.Time {
		if t == nil {
			return nil
		}
		nt := t.Add(delta)
		return &nt
	}
	switch anchorField {
	case "startAt":
		n := next.UTC()
		nxt.StartAt = &n
		nxt.EndAt = shiftInstant(cur.EndAt)
		nxt.DueDate = shiftDate(cur.DueDate)
		nxt.StartDate = shiftDate(cur.StartDate)
	case "dueDate":
		s := next.In(loc).Format("2006-01-02")
		nxt.DueDate = &s
		nxt.StartDate = shiftDate(cur.StartDate)
		nxt.StartAt = shiftInstant(cur.StartAt)
		nxt.EndAt = shiftInstant(cur.EndAt)
	case "startDate":
		s := next.In(loc).Format("2006-01-02")
		nxt.StartDate = &s
		nxt.DueDate = shiftDate(cur.DueDate)
		nxt.StartAt = shiftInstant(cur.StartAt)
		nxt.EndAt = shiftInstant(cur.EndAt)
	}
	return &nxt
}

func dayDiffFor(anchor, next time.Time, loc *time.Location) int {
	a := time.Date(anchor.In(loc).Year(), anchor.In(loc).Month(), anchor.In(loc).Day(), 0, 0, 0, 0, loc)
	n := time.Date(next.In(loc).Year(), next.In(loc).Month(), next.In(loc).Day(), 0, 0, 0, 0, loc)
	return int(n.Sub(a).Hours() / 24)
}
