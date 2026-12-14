package api

import (
	"net/http"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/registry"
)

type habitLog struct {
	Date  string `json:"date"`
	State string `json:"state"`
}

// computeStreaks mirrors the documented rules: a skip neither breaks nor
// extends a streak; a missing day breaks it. The current streak may end
// today (done or skipped) or, when today has no log yet, yesterday.
// logs must be sorted by date; today is YYYY-MM-DD.
func computeStreaks(logs []habitLog, today string) (int, int) {
	if len(logs) == 0 {
		return 0, 0
	}
	byDate := map[string]string{}
	dates := []string{}
	for _, l := range logs {
		if _, seen := byDate[l.Date]; !seen {
			dates = append(dates, l.Date)
		}
		byDate[l.Date] = l.State
	}
	sort.Strings(dates)
	longest := 0
	run := 0
	var prev string
	for _, d := range dates {
		if prev != "" && daysBetween(prev, d) > 1 {
			run = 0
		}
		if byDate[d] == "done" {
			run++
			if run > longest {
				longest = run
			}
		}
		prev = d
	}
	streak := 0
	cursor := today
	if _, has := byDate[cursor]; !has {
		cursor = addDaysStr(cursor, -1)
	}
	for {
		state, has := byDate[cursor]
		if !has {
			break
		}
		if state == "done" {
			streak++
		}
		next := addDaysStr(cursor, -1)
		if next < dates[0] {
			break
		}
		cursor = next
	}
	return streak, longest
}

// habitLogsPayload reads all logs for a habit inside tx and returns the
// API shape filtered to [from,to] (inclusive; empty bounds mean unbounded
// for the returned list, streaks always use the full history).
func habitLogsPayload(tx pgx.Tx, r *http.Request, wsID, habitID, today, fromS, toS string) (map[string]any, error) {
	rows, err := tx.Query(r.Context(),
		`SELECT local_date::text, state FROM habit_logs WHERE workspace_id=$1 AND habit_id=$2 ORDER BY local_date`, wsID, habitID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []habitLog
	for rows.Next() {
		var l habitLog
		if err := rows.Scan(&l.Date, &l.State); err != nil {
			return nil, err
		}
		all = append(all, l)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	streak, longest := computeStreaks(all, today)
	filtered := []habitLog{}
	for _, l := range all {
		if fromS != "" && l.Date < fromS {
			continue
		}
		if toS != "" && l.Date > toS {
			continue
		}
		filtered = append(filtered, l)
	}
	return map[string]any{"logs": filtered, "streak": streak, "longestStreak": longest}, nil
}

func parseLogRange(r *http.Request) (string, string, error) {
	q := r.URL.Query()
	fromS, toS := normalizeQueryDate(q.Get("from")), normalizeQueryDate(q.Get("to"))
	fields := map[string]string{}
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
	if len(fields) == 0 && fromS != "" && toS != "" && fromS > toS {
		fields["from"] = "must be <= to"
	}
	if len(fields) > 0 {
		return "", "", httpx.Validation("invalid range", fields)
	}
	return fromS, toS, nil
}

func (s *Server) handleListHabitLogs(w http.ResponseWriter, r *http.Request) {
	fromS, toS, err := parseLogRange(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	wsID := r.PathValue("ws")
	habitID := r.PathValue("id")
	if !validUUID(habitID) {
		httpx.WriteError(w, r, httpx.NotFound("habit not found"))
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	// Re-derive today in the workspace timezone from the workspace row.
	var tz string
	if err := tx.QueryRow(r.Context(), `SELECT timezone FROM workspaces WHERE id=$1`, wsID).Scan(&tz); err != nil {
		httpx.WriteError(w, r, httpx.NotFound("workspace not found"))
		return
	}
	today := time.Now().In(locOrUTC(tz)).Format("2006-01-02")
	var typ string
	var deleted bool
	qerr := tx.QueryRow(r.Context(),
		`SELECT type, deleted_at IS NOT NULL FROM items WHERE workspace_id=$1 AND id=$2`, wsID, habitID).Scan(&typ, &deleted)
	if qerr != nil || typ != "habit" || deleted {
		httpx.WriteError(w, r, httpx.NotFound("habit not found"))
		return
	}
	payload, err := habitLogsPayload(tx, r, wsID, habitID, today, fromS, toS)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, 200, payload)
}

func (s *Server) handlePutHabitLog(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	habitID := r.PathValue("id")
	date := r.PathValue("date")
	if !validUUID(habitID) {
		httpx.WriteError(w, r, httpx.NotFound("habit not found"))
		return
	}
	if _, err := registry.ParseDate(date); err != nil {
		httpx.WriteError(w, r, httpx.Validation("invalid date", map[string]string{"date": "must be YYYY-MM-DD"}))
		return
	}
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	state, hasState, _ := bodyString(m, "state")
	fields := map[string]string{}
	for k := range m {
		if k != "state" {
			fields[k] = "unknown field"
		}
	}
	if !hasState || (state != "done" && state != "skip") {
		fields["state"] = "must be done or skip"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid habit log", fields))
		return
	}
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	var typ string
	var deleted bool
	qerr := tx.QueryRow(r.Context(),
		`SELECT type, deleted_at IS NOT NULL FROM items WHERE workspace_id=$1 AND id=$2`, wsID, habitID).Scan(&typ, &deleted)
	if qerr != nil || typ != "habit" || deleted {
		httpx.WriteError(w, r, httpx.NotFound("habit not found"))
		return
	}
	var prevVal string
	var prevState *string
	if err := tx.QueryRow(r.Context(),
		`SELECT state FROM habit_logs WHERE workspace_id=$1 AND habit_id=$2 AND local_date=$3::date`,
		wsID, habitID, date).Scan(&prevVal); err == nil {
		prevState = &prevVal
	}
	changed := prevState == nil || *prevState != state
	if _, err := tx.Exec(r.Context(), `
		INSERT INTO habit_logs (workspace_id, habit_id, local_date, state) VALUES ($1,$2,$3::date,$4)
		ON CONFLICT (habit_id, local_date) DO UPDATE SET state=EXCLUDED.state`,
		wsID, habitID, date, state); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if changed {
		if _, err := tx.Exec(r.Context(),
			`INSERT INTO activity (workspace_id, actor_id, action, item_id, item_type) VALUES ($1,$2,'habit_log',$3,'habit')`,
			wsID, userID(r), habitID); err != nil {
			httpx.WriteError(w, r, err)
			return
		}
	}
	today := time.Now().In(locOrUTC(ws.Timezone)).Format("2006-01-02")
	payload, err := habitLogsPayload(tx, r, wsID, habitID, today, "", "")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, 200, payload)
}

func (s *Server) handleDeleteHabitLog(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	habitID := r.PathValue("id")
	date := r.PathValue("date")
	if !validUUID(habitID) {
		httpx.WriteError(w, r, httpx.NotFound("habit not found"))
		return
	}
	if _, err := registry.ParseDate(date); err != nil {
		httpx.WriteError(w, r, httpx.Validation("invalid date", map[string]string{"date": "must be YYYY-MM-DD"}))
		return
	}
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	var typ string
	var deleted bool
	qerr := tx.QueryRow(r.Context(),
		`SELECT type, deleted_at IS NOT NULL FROM items WHERE workspace_id=$1 AND id=$2`, wsID, habitID).Scan(&typ, &deleted)
	if qerr != nil || typ != "habit" || deleted {
		httpx.WriteError(w, r, httpx.NotFound("habit not found"))
		return
	}
	if _, err := tx.Exec(r.Context(),
		`DELETE FROM habit_logs WHERE workspace_id=$1 AND habit_id=$2 AND local_date=$3::date`, wsID, habitID, date); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	today := time.Now().In(locOrUTC(ws.Timezone)).Format("2006-01-02")
	payload, err := habitLogsPayload(tx, r, wsID, habitID, today, "", "")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	httpx.WriteJSON(w, r, 200, payload)
}
