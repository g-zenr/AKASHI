package api

import (
	"encoding/json"
	"net/http"
	"sort"
	"time"

	rrulelib "github.com/teambition/rrule-go"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/logging"
	"akashi/backend/internal/registry"
	"akashi/backend/internal/store"
)

type calendarEntry struct {
	ItemID      string  `json:"itemId"`
	Type        string  `json:"type"`
	Title       string  `json:"title"`
	StartAt     *string `json:"startAt,omitempty"`
	EndAt       *string `json:"endAt,omitempty"`
	StartDate   *string `json:"startDate,omitempty"`
	EndDate     *string `json:"endDate,omitempty"`
	AllDay      bool    `json:"allDay"`
	Recurring   bool    `json:"recurring"`
	Occurrence  string  `json:"occurrence"`
	Status      *string `json:"status,omitempty"`
	ProjectID   *string `json:"projectId,omitempty"`
	ProjectName *string `json:"projectName,omitempty"`
	ParentID    *string `json:"parentId,omitempty"`

	sortKey string
}

// normalizeQueryDate accepts a YYYY-MM-DD date or an RFC3339 datetime
// whose first ten bytes are that date.
func normalizeQueryDate(s string) string {
	if len(s) > 10 && s[10] == 'T' {
		return s[:10]
	}
	return s
}

func fmtInstant(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05Z")
}

func strPtrVal(s string) *string { return &s }

func itemDataString(it *store.Item, key string) string {
	if it == nil || it.Data == nil {
		return ""
	}
	raw, ok := it.Data[key]
	if !ok {
		return ""
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return ""
	}
	return s
}

func eventLocation(it *store.Item, wsTZ string) *time.Location {
	name := itemDataString(it, "timezone")
	if name == "" {
		if rec, ok := registry.ParseRecurrenceFull(it.Data); ok {
			name = rec.Timezone
		}
	}
	if name == "" {
		name = wsTZ
	}
	return locOrUTC(name)
}

func expandRRULE(anchor time.Time, ruleStr string, loc *time.Location, windowStart, windowEnd time.Time) []time.Time {
	opt, err := rrulelib.StrToROptionInLocation(ruleStr, loc)
	if err != nil {
		return nil
	}
	opt.Dtstart = anchor.In(loc)
	rule, err := rrulelib.NewRRule(*opt)
	if err != nil {
		return nil
	}
	occs := rule.Between(windowStart, windowEnd, true)
	out := occs[:0]
	for _, o := range occs {
		if o.Before(windowEnd) && !o.Before(windowStart) {
			out = append(out, o)
		}
	}
	if len(out) > 1000 {
		out = out[:1000]
	}
	return out
}

func parseDateInLoc(s string, loc *time.Location) (time.Time, error) {
	return time.ParseInLocation("2006-01-02", s, loc)
}

func daysBetween(a, b string) int {
	ta, err1 := time.Parse("2006-01-02", a)
	tb, err2 := time.Parse("2006-01-02", b)
	if err1 != nil || err2 != nil {
		return 0
	}
	return int(tb.Sub(ta).Hours() / 24)
}

func addDaysStr(s string, days int) string {
	t, err := time.Parse("2006-01-02", s)
	if err != nil {
		return s
	}
	return t.AddDate(0, 0, days).Format("2006-01-02")
}

func (s *Server) handleCalendar(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	q := r.URL.Query()
	fromS, toS := normalizeQueryDate(q.Get("from")), normalizeQueryDate(q.Get("to"))
	fields := map[string]string{}
	if fromS == "" {
		fields["from"] = "required"
	}
	if toS == "" {
		fields["to"] = "required"
	}
	if fromS != "" {
		if _, err := registry.ParseDate(fromS); err != nil {
			fields["from"] = "must be YYYY-MM-DD"
		}
	}
	if toS != "" {
		if _, err := registry.ParseDate(toS); err != nil {
			fields["to"] = "must be YYYY-MM-DD"
		}
	}
	if len(fields) == 0 && (daysBetween(fromS, toS) < 0 || daysBetween(fromS, toS)+1 > 366) {
		fields["to"] = "range must be at most 366 days and from <= to"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid range", fields))
		return
	}
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		s.writeHandlerError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	wsLoc := locOrUTC(ws.Timezone)
	fromTimeWS, _ := parseDateInLoc(fromS, wsLoc)
	toEndWS := fromTimeWS.AddDate(0, 0, daysBetween(fromS, toS)+1)

	rows, err := tx.Query(r.Context(), `
		SELECT `+itemColumnsForAlias()+` FROM items i
		WHERE i.workspace_id=$1 AND i.type IN ('event','task','journal','goal','milestone','decision','session','expense','project')
		  AND i.deleted_at IS NULL AND i.archived_at IS NULL
		  AND (i.data->'recurrence'->>'rrule' IS NOT NULL
		    OR (i.start_date >= $2::date AND i.start_date <= $3::date)
		    OR (i.due_date >= $2::date AND i.due_date <= $3::date)
		    OR (i.start_date <= $3::date AND COALESCE(i.due_date, i.start_date) >= $2::date)
		    OR (i.start_date < $2::date AND (i.data->>'endDate') >= $2::text AND (i.data->>'endDate') <= $3::text)
		    OR (i.data->>'reviewDate' >= $2::text AND i.data->>'reviewDate' <= $3::text)
		    OR (i.start_at < $5::timestamptz AND COALESCE(i.end_at, i.start_at) >= $4::timestamptz))
		ORDER BY i.created_at, i.id`, wsID, fromS, toS, fromTimeWS.UTC(), toEndWS.UTC())
	if err != nil {
		s.log.Error("calendar query failed", "error", logging.RedactAny(err))
		s.writeHandlerError(w, r, err)
		return
	}
	defer rows.Close()
	var items []*store.Item
	for rows.Next() {
		it, err := store.ScanItemRow(rows)
		if err != nil {
			s.writeHandlerError(w, r, err)
			return
		}
		items = append(items, it)
	}
	if err := rows.Err(); err != nil {
		s.writeHandlerError(w, r, err)
		return
	}
	// Resolve project names/ids for entries: direct project_id, plus
	// sessions via their learning parent and milestones via goal/project parent.
	projTitles := map[string]string{}
	goalProject := map[string]string{}
	learningProject := map[string]string{}
	prows, perr := tx.Query(r.Context(), `
		SELECT id::text, type, title, COALESCE(project_id::text,'')
		FROM items WHERE workspace_id=$1 AND deleted_at IS NULL
		  AND type IN ('project','goal','learning')`, wsID)
	if perr != nil {
		s.log.Error("calendar project query failed", "error", logging.RedactAny(perr))
		s.writeHandlerError(w, r, perr)
		return
	}
	defer prows.Close()
	for prows.Next() {
		var pid, ptype, ptitle, pproj string
		if err := prows.Scan(&pid, &ptype, &ptitle, &pproj); err != nil {
			s.writeHandlerError(w, r, err)
			return
		}
		if ptype == "project" {
			projTitles[pid] = ptitle
		} else if ptype == "goal" && pproj != "" {
			goalProject[pid] = pproj
		} else if ptype == "learning" && pproj != "" {
			learningProject[pid] = pproj
		}
	}
	if err := prows.Err(); err != nil {
		s.writeHandlerError(w, r, err)
		return
	}
	resolveProject := func(it *store.Item) (string, string) {
		if it.Type == "project" {
			return it.ID, it.Title
		}
		if it.ProjectID != nil && *it.ProjectID != "" {
			return *it.ProjectID, projTitles[*it.ProjectID]
		}
		if it.ParentID != nil {
			switch it.Type {
			case "session":
				if pid, ok := learningProject[*it.ParentID]; ok {
					return pid, projTitles[pid]
				}
			case "milestone":
				if title, ok := projTitles[*it.ParentID]; ok {
					return *it.ParentID, title
				}
				if pid, ok := goalProject[*it.ParentID]; ok {
					return pid, projTitles[pid]
				}
			}
		}
		return "", ""
	}
	enrich := func(e *calendarEntry, it *store.Item) {
		if it.ParentID != nil && *it.ParentID != "" {
			e.ParentID = it.ParentID
		}
		if pid, pname := resolveProject(it); pid != "" {
			e.ProjectID = &pid
			if pname != "" {
				e.ProjectName = &pname
			}
		}
	}

	entries := []calendarEntry{}
	for _, it := range items {
		// Bound total expansion work/response size: per-item RRULE
		// expansion is already capped, this caps the aggregate.
		if len(entries) >= 10000 {
			break
		}
		switch it.Type {
		case "event":
			for _, e := range calendarEventEntries(it, ws.Timezone, fromS, toS) {
				ee := e
				enrich(&ee, it)
				entries = append(entries, ee)
			}
		case "task":
			if e, ok := calendarTaskEntry(it, wsLoc, fromTimeWS, toEndWS); ok {
				enrich(&e, it)
				entries = append(entries, e)
			}
		default:
			if e, ok := calendarGenericEntry(it, wsLoc, fromTimeWS, toEndWS); ok {
				enrich(&e, it)
				entries = append(entries, e)
			}
		}
	}
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].sortKey != entries[j].sortKey {
			return entries[i].sortKey < entries[j].sortKey
		}
		if entries[i].ItemID != entries[j].ItemID {
			return entries[i].ItemID < entries[j].ItemID
		}
		return entries[i].Occurrence < entries[j].Occurrence
	})
	for i := range entries {
		entries[i].sortKey = ""
	}
	resp := map[string]any{"entries": entries}
	if entries == nil {
		resp["entries"] = []calendarEntry{}
	}
	httpx.WriteJSON(w, r, 200, resp)
}

func calendarEventEntries(it *store.Item, wsTZ, fromS, toS string) []calendarEntry {
	loc := eventLocation(it, wsTZ)
	fromTime, err := parseDateInLoc(fromS, loc)
	if err != nil {
		return nil
	}
	toEnd := fromTime.AddDate(0, 0, daysBetween(fromS, toS)+1)
	rec, hasRec := registry.ParseRecurrenceFull(it.Data)
	exdates := map[string]bool{}
	for _, d := range rec.Exdates {
		exdates[d] = true
	}
	var out []calendarEntry
	makeTimed := func(occTime time.Time, occDate string, ov *registry.RecurrenceOverride) *calendarEntry {
		title := it.Title
		var effEnd *time.Time
		if it.EndAt != nil {
			e := occTime.Add(it.EndAt.Sub(*it.StartAt))
			effEnd = &e
		}
		effStart := occTime
		if ov != nil {
			if ov.Title != nil {
				title = *ov.Title
			}
			if ov.StartAt != nil {
				if t, err := time.Parse(time.RFC3339Nano, *ov.StartAt); err == nil {
					effStart = t
					if ov.EndAt == nil && it.EndAt != nil {
						e := effStart.Add(it.EndAt.Sub(*it.StartAt))
						effEnd = &e
					}
				}
			}
			if ov.EndAt != nil {
				if t, err := time.Parse(time.RFC3339Nano, *ov.EndAt); err == nil {
					effEnd = &t
				}
			}
		}
		endForFilter := effStart
		if effEnd != nil {
			endForFilter = *effEnd
		}
		if !effStart.Before(toEnd) || endForFilter.Before(fromTime) {
			return nil
		}
		e := calendarEntry{
			ItemID: it.ID, Type: "event", Title: title,
			StartAt: strPtrVal(fmtInstant(effStart)), AllDay: false,
			Recurring: hasRec, Occurrence: occDate, Status: &it.Status,
			sortKey: fmtInstant(effStart),
		}
		if effEnd != nil {
			e.EndAt = strPtrVal(fmtInstant(*effEnd))
		}
		return &e
	}

	if it.StartAt != nil {
		anchor := it.StartAt.In(loc)
		var occTimes []time.Time
		if hasRec {
			windowStart := fromTime
			if it.EndAt != nil {
				dur := it.EndAt.Sub(*it.StartAt)
				if dur > 0 && dur < 366*24*time.Hour {
					windowStart = fromTime.Add(-dur)
				}
			}
			occTimes = expandRRULE(anchor, rec.RRULE, loc, windowStart, toEnd)
		} else {
			occTimes = []time.Time{anchor}
		}
		generated := map[string]bool{}
		for _, occ := range occTimes {
			occDate := occ.In(loc).Format("2006-01-02")
			generated[occDate] = true
			if exdates[occDate] {
				continue
			}
			var ov *registry.RecurrenceOverride
			if o, ok := rec.Overrides[occDate]; ok {
				oo := o
				ov = &oo
			}
			if e := makeTimed(occ, occDate, ov); e != nil {
				out = append(out, *e)
			}
		}
		// Overrides whose series date fell outside the window but whose
		// effective time lands inside it.
		for dateStr, ov := range rec.Overrides {
			if generated[dateStr] || exdates[dateStr] {
				continue
			}
			occTime := time.Date(anchor.Year(), anchor.Month(), anchor.Day(), anchor.Hour(), anchor.Minute(), anchor.Second(), 0, loc)
			if t, err := parseDateInLoc(dateStr, loc); err == nil {
				occTime = time.Date(t.Year(), t.Month(), t.Day(), anchor.Hour(), anchor.Minute(), anchor.Second(), 0, loc)
			}
			oo := ov
			if e := makeTimed(occTime, dateStr, &oo); e != nil {
				out = append(out, *e)
			}
		}
		return out
	}

	if it.StartDate == nil || *it.StartDate == "" {
		return nil
	}
	startDate := *it.StartDate
	endDateStr := itemDataString(it, "endDate")
	durationDays := 0
	if endDateStr != "" {
		if _, err := registry.ParseDate(endDateStr); err == nil {
			durationDays = daysBetween(startDate, endDateStr)
			if durationDays < 0 {
				durationDays = 0
			}
		}
	}
	var occDates []string
	if hasRec {
		anchorTime, err := parseDateInLoc(startDate, loc)
		if err != nil {
			return nil
		}
		windowStart := fromTime.AddDate(0, 0, -durationDays-1)
		for _, occ := range expandRRULE(anchorTime, rec.RRULE, loc, windowStart, toEnd) {
			occDates = append(occDates, occ.In(loc).Format("2006-01-02"))
		}
	} else {
		occDates = []string{startDate}
	}
	generated := map[string]bool{}
	addAllDay := func(occDate string, ov *registry.RecurrenceOverride) {
		effStart := occDate
		effEnd := addDaysStr(occDate, durationDays)
		title := it.Title
		if ov != nil {
			if ov.Title != nil {
				title = *ov.Title
			}
			if ov.StartDate != nil {
				effStart = *ov.StartDate
			}
			if ov.EndDate != nil {
				effEnd = *ov.EndDate
			} else if ov.StartDate != nil {
				effEnd = addDaysStr(effStart, durationDays)
			}
		}
		if effStart > toS || effEnd < fromS {
			return
		}
		out = append(out, calendarEntry{
			ItemID: it.ID, Type: "event", Title: title,
			StartDate: strPtrVal(effStart), EndDate: strPtrVal(effEnd),
			AllDay: true, Recurring: hasRec, Occurrence: occDate, Status: &it.Status,
			sortKey: effStart + "T00:00:00Z",
		})
	}
	for _, occDate := range occDates {
		generated[occDate] = true
		if exdates[occDate] {
			continue
		}
		var ov *registry.RecurrenceOverride
		if o, ok := rec.Overrides[occDate]; ok {
			oo := o
			ov = &oo
		}
		addAllDay(occDate, ov)
	}
	for dateStr, ov := range rec.Overrides {
		if generated[dateStr] || exdates[dateStr] {
			continue
		}
		oo := ov
		addAllDay(dateStr, &oo)
	}
	return out
}

func calendarTaskEntry(it *store.Item, wsLoc *time.Location, fromTime, toEnd time.Time) (calendarEntry, bool) {
	status := it.Status
	if it.StartAt != nil {
		start := *it.StartAt
		end := it.EndAt
		endFilter := start
		if end != nil {
			endFilter = *end
		}
		if !start.Before(toEnd) || endFilter.Before(fromTime) {
			return calendarEntry{}, false
		}
		occ := start.In(wsLoc).Format("2006-01-02")
		e := calendarEntry{
			ItemID: it.ID, Type: "task", Title: it.Title,
			StartAt: strPtrVal(fmtInstant(start)), AllDay: false, Recurring: false,
			Occurrence: occ, Status: &status, sortKey: fmtInstant(start),
		}
		if end != nil {
			e.EndAt = strPtrVal(fmtInstant(*end))
		}
		return e, true
	}
	var startDate, endDate string
	switch {
	case it.StartDate != nil && it.DueDate != nil && *it.StartDate <= *it.DueDate:
		startDate, endDate = *it.StartDate, *it.DueDate
	case it.DueDate != nil && *it.DueDate != "":
		startDate, endDate = *it.DueDate, *it.DueDate
	case it.StartDate != nil && *it.StartDate != "":
		startDate, endDate = *it.StartDate, *it.StartDate
	default:
		return calendarEntry{}, false
	}
	sd, err1 := time.Parse("2006-01-02", startDate)
	_ = err1
	_ = sd
	// Range compare in caller is via occurrence dates plus overlap: the
	// handler already bounded candidates; re-check precisely here using
	// the window's local dates.
	fromS := fromTime.Format("2006-01-02")
	toS := toEnd.AddDate(0, 0, -1).Format("2006-01-02")
	if startDate > toS || endDate < fromS {
		return calendarEntry{}, false
	}
	return calendarEntry{
		ItemID: it.ID, Type: "task", Title: it.Title,
		StartDate: strPtrVal(startDate), EndDate: strPtrVal(endDate),
		AllDay: true, Recurring: false, Occurrence: startDate, Status: &status,
		sortKey: startDate + "T00:00:00Z",
	}, true
}

// calendarGenericEntry maps other dated types (journal, goal, milestone,
// decision review date, session, expense, project span) to one entry.
func calendarGenericEntry(it *store.Item, wsLoc *time.Location, fromTime, toEnd time.Time) (calendarEntry, bool) {
	status := it.Status
	fromS := fromTime.Format("2006-01-02")
	toS := toEnd.AddDate(0, 0, -1).Format("2006-01-02")
	hasDate := func(s *string) bool { return s != nil && *s != "" }

	// Timed items without any date column (e.g. a session with start_at).
	if !hasDate(it.StartDate) && !hasDate(it.DueDate) && it.Type != "decision" && it.StartAt != nil {
		start := *it.StartAt
		endFilter := start
		if it.EndAt != nil {
			endFilter = *it.EndAt
		}
		if !start.Before(toEnd) || endFilter.Before(fromTime) {
			return calendarEntry{}, false
		}
		occ := start.In(wsLoc).Format("2006-01-02")
		e := calendarEntry{
			ItemID: it.ID, Type: it.Type, Title: it.Title,
			StartAt: strPtrVal(fmtInstant(start)), AllDay: false, Recurring: false,
			Occurrence: occ, Status: &status, sortKey: fmtInstant(start),
		}
		if it.EndAt != nil {
			e.EndAt = strPtrVal(fmtInstant(*it.EndAt))
		}
		return e, true
	}

	var startDate, endDate string
	if it.Type == "decision" {
		review := itemDataString(it, "reviewDate")
		if review == "" {
			return calendarEntry{}, false
		}
		if _, err := registry.ParseDate(review); err != nil {
			return calendarEntry{}, false
		}
		startDate, endDate = review, review
	} else if it.Type == "project" {
		switch {
		case hasDate(it.StartDate) && hasDate(it.DueDate) && *it.StartDate <= *it.DueDate:
			startDate, endDate = *it.StartDate, *it.DueDate
		case hasDate(it.StartDate):
			startDate, endDate = *it.StartDate, *it.StartDate
		case hasDate(it.DueDate):
			startDate, endDate = *it.DueDate, *it.DueDate
		default:
			return calendarEntry{}, false
		}
	} else {
		switch {
		case hasDate(it.StartDate) && hasDate(it.DueDate) && *it.StartDate <= *it.DueDate:
			startDate, endDate = *it.StartDate, *it.DueDate
		case hasDate(it.StartDate):
			startDate, endDate = *it.StartDate, *it.StartDate
		case hasDate(it.DueDate):
			startDate, endDate = *it.DueDate, *it.DueDate
		default:
			return calendarEntry{}, false
		}
	}
	if startDate > toS || endDate < fromS {
		return calendarEntry{}, false
	}
	return calendarEntry{
		ItemID: it.ID, Type: it.Type, Title: it.Title,
		StartDate: strPtrVal(startDate), EndDate: strPtrVal(endDate),
		AllDay: true, Recurring: false, Occurrence: startDate, Status: &status,
		sortKey: startDate + "T00:00:00Z",
	}, true
}
