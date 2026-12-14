package api

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/registry"
	"akashi/backend/internal/store"
)

func analyticsRange(r *http.Request, wsTZ string) (string, string, error) {
	q := r.URL.Query()
	fromS, toS := normalizeQueryDate(q.Get("from")), normalizeQueryDate(q.Get("to"))
	today := time.Now().In(locOrUTC(wsTZ)).Format("2006-01-02")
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
	if len(fields) > 0 {
		return "", "", httpx.Validation("invalid range", fields)
	}
	if fromS == "" && toS == "" {
		fromS = addDaysStr(today, -29)
		toS = today
	} else if fromS == "" {
		fromS = toS
	} else if toS == "" {
		toS = fromS
	}
	if fromS > toS || daysBetween(fromS, toS)+1 > 366 {
		return "", "", httpx.Validation("invalid range", map[string]string{"from": "must be <= to and range at most 366 days"})
	}
	return fromS, toS, nil
}

type dayCount struct {
	Date      string `json:"date"`
	Created   int64  `json:"created"`
	Completed int64  `json:"completed"`
}

func (s *Server) handleAnalytics(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	fromS, toS, err := analyticsRange(r, ws.Timezone)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	ctx := r.Context()
	tzLit := "'" + strings.ReplaceAll(ws.Timezone, "'", "''") + "'"
	queryCounts := func(col string) (map[string]int64, error) {
		expr := col + " AT TIME ZONE " + tzLit
		rows, err := tx.Query(ctx, `
			SELECT d::text, COUNT(*) FROM (
			  SELECT (`+expr+`)::date AS d FROM items
			  WHERE workspace_id=$1 AND type='task' AND deleted_at IS NULL AND (`+expr+`) IS NOT NULL
			) s WHERE d BETWEEN $2::date AND $3::date GROUP BY d`, wsID, fromS, toS)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		out := map[string]int64{}
		for rows.Next() {
			var d string
			var n int64
			if err := rows.Scan(&d, &n); err != nil {
				return nil, err
			}
			out[d] = n
		}
		return out, rows.Err()
	}
	createdByDay, err := queryCounts("created_at")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	completedByDay, err := queryCounts("completed_at")
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	byDay := []dayCount{}
	var createdTotal, completedTotal int64
	for d := fromS; ; d = addDaysStr(d, 1) {
		c := createdByDay[d]
		cp := completedByDay[d]
		createdTotal += c
		completedTotal += cp
		byDay = append(byDay, dayCount{Date: d, Created: c, Completed: cp})
		if d == toS {
			break
		}
	}
	var journalDays int64
	_ = tx.QueryRow(ctx, `
		SELECT COUNT(DISTINCT start_date) FROM items
		WHERE workspace_id=$1 AND type='journal' AND deleted_at IS NULL
		  AND start_date BETWEEN $2::date AND $3::date`, wsID, fromS, toS).Scan(&journalDays)
	habitsDone, habitsSkipped := int64(0), int64(0)
	hrows, err := tx.Query(ctx, `
		SELECT state, COUNT(*) FROM habit_logs
		WHERE workspace_id=$1 AND local_date BETWEEN $2::date AND $3::date GROUP BY state`, wsID, fromS, toS)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	for hrows.Next() {
		var state string
		var n int64
		if err := hrows.Scan(&state, &n); err != nil {
			hrows.Close()
			httpx.WriteError(w, r, err)
			return
		}
		if state == "done" {
			habitsDone = n
		} else if state == "skip" {
			habitsSkipped = n
		}
	}
	hrows.Close()
	if err := hrows.Err(); err != nil {
		httpx.WriteError(w, r, err)
		return
	}

	learningMinutes, err := learningMinutesInRange(tx, r, wsID, ws.Timezone, fromS, toS)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	expenses, err := expenseSumsInRange(tx, r, wsID, ws.Timezone, fromS, toS)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var rate *float64
	if createdTotal > 0 {
		v := float64(completedTotal) / float64(createdTotal)
		rate = &v
	}
	httpx.WriteJSON(w, r, 200, map[string]any{
		"range": map[string]string{"from": fromS, "to": toS},
		"tasks": map[string]any{
			"created": createdTotal, "completed": completedTotal,
			"completionRate": rate, "byDay": byDay,
		},
		"journalDays":     journalDays,
		"habits":          map[string]any{"done": habitsDone, "skipped": habitsSkipped},
		"learningMinutes": learningMinutes,
		"expenses":        expenses,
	})
}

func learningMinutesInRange(tx pgx.Tx, r *http.Request, wsID, wsTZ, fromS, toS string) (int64, error) {
	tzLit := "'" + strings.ReplaceAll(wsTZ, "'", "''") + "'"
	// Light projection: only the fields the sum needs (full item rows
	// would drag every session body/data blob through the handler).
	rows, err := tx.Query(r.Context(), `
		SELECT i.data::text, COALESCE(i.start_date::text,''), COALESCE(i.due_date::text,''), i.start_at
		FROM items i
		WHERE i.workspace_id=$1 AND i.type='session' AND i.deleted_at IS NULL
		  AND (i.start_date BETWEEN $2::date AND $3::date
		    OR i.due_date BETWEEN $2::date AND $3::date
		    OR (i.start_at AT TIME ZONE `+tzLit+`)::date BETWEEN $2::date AND $3::date)`, wsID, fromS, toS)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	total := 0.0
	for rows.Next() {
		var dataText, startDateS, dueDateS string
		var startAt *time.Time
		if err := rows.Scan(&dataText, &startDateS, &dueDateS, &startAt); err != nil {
			return 0, err
		}
		it := &store.Item{StartDate: &startDateS, DueDate: &dueDateS, StartAt: startAt,
			Data: map[string]json.RawMessage{}}
		if dataText != "" {
			_ = json.Unmarshal([]byte(dataText), &it.Data)
		}
		if dateInRange(itemDate(it, wsTZ), fromS, toS) {
			total += sessionMinutes(it)
		}
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	return int64(math.Round(total)), nil
}

func dateInRange(d, fromS, toS string) bool {
	return d != "" && d >= fromS && d <= toS
}

// itemDate is the primary local date of an item in the workspace timezone.
func itemDate(it *store.Item, wsTZ string) string {
	if it.StartDate != nil && *it.StartDate != "" {
		return *it.StartDate
	}
	if it.DueDate != nil && *it.DueDate != "" {
		return *it.DueDate
	}
	if it.StartAt != nil {
		return it.StartAt.In(locOrUTC(wsTZ)).Format("2006-01-02")
	}
	return ""
}

func sessionMinutes(it *store.Item) float64 {
	for _, key := range []string{"minutes", "durationMinutes"} {
		raw, ok := it.Data[key]
		if !ok {
			continue
		}
		var f float64
		if json.Unmarshal(raw, &f) == nil {
			return f
		}
		var n int64
		if json.Unmarshal(raw, &n) == nil {
			return float64(n)
		}
	}
	return 0
}

func expenseSumsInRange(tx pgx.Tx, r *http.Request, wsID, wsTZ, fromS, toS string) ([]map[string]any, error) {
	tzLit := "'" + strings.ReplaceAll(wsTZ, "'", "''") + "'"
	dateExpr := "COALESCE(i.start_date, i.due_date, (i.start_at AT TIME ZONE " + tzLit + ")::date)"
	rows, err := tx.Query(r.Context(), `
		SELECT COALESCE(i.currency,''), COALESCE(i.data->>'kind','expense'),
			COALESCE(SUM(i.amount_minor),0)
		FROM items i
		WHERE i.workspace_id=$1 AND i.type='expense' AND i.deleted_at IS NULL
		  AND i.currency IS NOT NULL
		  AND `+dateExpr+` BETWEEN $2::date AND $3::date
		GROUP BY i.currency, i.data->>'kind'`, wsID, fromS, toS)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type agg struct{ income, expense int64 }
	byCur := map[string]*agg{}
	for rows.Next() {
		var cur, kind string
		var sum int64
		if err := rows.Scan(&cur, &kind, &sum); err != nil {
			return nil, err
		}
		a, ok := byCur[cur]
		if !ok {
			a = &agg{}
			byCur[cur] = a
		}
		if kind == "income" {
			a.income += sum
		} else {
			a.expense += sum
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for cur, a := range byCur {
		out = append(out, map[string]any{"currency": cur, "incomeMinor": a.income, "expenseMinor": a.expense})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i]["currency"].(string) < out[j]["currency"].(string)
	})
	return out, nil
}

var currencyExponents = map[string]int{
	"JPY": 0, "KRW": 0, "VND": 0, "CLP": 0, "ISK": 0,
	"KWD": 3, "BHD": 3, "OMR": 3, "JOD": 3, "TND": 3, "LYD": 3, "IQD": 3,
}

func minorToDecimalString(minor int64, currency string) string {
	exp := 2
	if e, ok := currencyExponents[strings.ToUpper(currency)]; ok {
		exp = e
	}
	sign := ""
	v := minor
	if v < 0 {
		sign = "-"
		v = -v
	}
	digits := strconv.FormatInt(v, 10)
	if exp == 0 {
		return sign + digits
	}
	for len(digits) <= exp {
		digits = "0" + digits
	}
	return sign + digits[:len(digits)-exp] + "." + digits[len(digits)-exp:]
}

// sanitizeCSVCell neutralizes spreadsheet formula injection: a cell whose
// first non-blank character is one of = + - @ | % is prefixed with a
// single quote so spreadsheet applications treat it as text.
func sanitizeCSVCell(s string) string {
	trimmed := strings.TrimLeft(s, " \t")
	if trimmed == "" {
		return s
	}
	switch trimmed[0] {
	case '=', '+', '-', '@', '|', '%':
		return "'" + trimmed
	}
	return s
}

func (s *Server) handleExpensesCSV(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	q := r.URL.Query()
	kind := q.Get("kind")
	category := q.Get("category")
	currency := q.Get("currency")
	fromS, toS := normalizeQueryDate(q.Get("from")), normalizeQueryDate(q.Get("to"))
	fields := map[string]string{}
	if kind != "" && kind != "income" && kind != "expense" {
		fields["kind"] = "must be income or expense"
	}
	if currency != "" && !registry.ValidCurrency(currency) {
		fields["currency"] = "must be a 3-letter uppercase code"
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
	if len(fields) == 0 && fromS != "" && toS != "" && fromS > toS {
		fields["from"] = "must be <= to"
	}
	if len(fields) > 0 {
		httpx.WriteError(w, r, httpx.Validation("invalid expense filter", fields))
		return
	}
	tx, ws, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	tzLit := "'" + strings.ReplaceAll(ws.Timezone, "'", "''") + "'"
	dateExpr := "COALESCE(i.start_date, i.due_date, (i.start_at AT TIME ZONE " + tzLit + ")::date)"
	args := []any{wsID}
	where := []string{"i.workspace_id=$1", "i.type='expense'", "i.deleted_at IS NULL", "i.archived_at IS NULL"}
	add := func(cond string, v any) {
		args = append(args, v)
		where = append(where, fmt.Sprintf(cond, len(args)))
	}
	if kind != "" {
		add("COALESCE(i.data->>'kind','expense')=$%d", kind)
	}
	if category != "" {
		add("i.data->>'category'=$%d", category)
	}
	if currency != "" {
		add("i.currency=$%d", currency)
	}
	if fromS != "" {
		add(dateExpr+" >= $%d::date", fromS)
	}
	if toS != "" {
		add(dateExpr+" <= $%d::date", toS)
	}
	query := `
		SELECT ` + itemColumnsForAlias() + `,
		  ` + dateExpr + `::text AS exp_date
		FROM items i WHERE ` + strings.Join(where, " AND ") + `
		ORDER BY ` + dateExpr + ` ASC NULLS LAST, i.created_at, i.id`
	rows, err := tx.Query(r.Context(), query, args...)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer rows.Close()
	// Stream rows to the client instead of buffering the whole export
	// (with every expense body) in memory first.
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", "attachment; filename=\"expenses.csv\"")
	w.WriteHeader(200)
	cw := csv.NewWriter(w)
	_ = cw.Write([]string{"date", "title", "kind", "category", "currency", "amount_minor", "amount", "notes"})
	rowCount := 0
	for rows.Next() {
		it, dateStr, err := scanItemWithDate(rows)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		kindVal := itemDataString(it, "kind")
		if kindVal == "" {
			kindVal = "expense"
		}
		catVal := itemDataString(it, "category")
		curVal := ""
		if it.Currency != nil {
			curVal = *it.Currency
		}
		amount := int64(0)
		if it.AmountMinor != nil {
			amount = *it.AmountMinor
		}
		_ = cw.Write([]string{
			sanitizeCSVCell(dateStr),
			sanitizeCSVCell(it.Title),
			sanitizeCSVCell(kindVal),
			sanitizeCSVCell(catVal),
			sanitizeCSVCell(curVal),
			strconv.FormatInt(amount, 10),
			minorToDecimalString(amount, curVal),
			sanitizeCSVCell(it.Body),
		})
		rowCount++
		if rowCount%100 == 0 {
			cw.Flush()
		}
	}
	if err := rows.Err(); err != nil {
		// Headers (and possibly rows) are already sent; log and stop.
		s.log.Error("expenses csv stream failed", "error", err)
		return
	}
	cw.Flush()
	if err := cw.Error(); err != nil {
		s.log.Error("expenses csv flush failed", "error", err)
	}
}

func scanItemWithDate(rows pgx.Rows) (*store.Item, string, error) {
	var dateStr *string
	it, _, err := store.ScanItemRowExtra(rows, 1, &dateStr)
	if err != nil {
		return nil, "", err
	}
	if dateStr == nil {
		return it, "", nil
	}
	return it, *dateStr, nil
}
