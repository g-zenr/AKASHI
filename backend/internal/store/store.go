package store

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"akashi/backend/internal/logging"
)

func NewPool(ctx context.Context, databaseURL string, maxConns int32) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		// Do not propagate: connection-string parse errors can embed the
		// URL (and its password) in startup logs.
		return nil, fmt.Errorf("invalid database configuration")
	}
	if maxConns > 0 {
		cfg.MaxConns = maxConns
	}
	cfg.MaxConnLifetime = time.Hour
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("database ping: %w", err)
	}
	return pool, nil
}

func NewUUID() string { return logging.NewRequestID() }

// BeginTx starts a transaction and binds the request identity for RLS.
// The issuer travels with the subject so users-table policies can tell
// issuers apart when two providers reuse a subject string.
func BeginTx(ctx context.Context, pool *pgxpool.Pool, userID, subject, issuer string) (pgx.Tx, error) {
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadWrite})
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.subject', $2, true), set_config('app.issuer', $3, true)`, userID, subject, issuer); err != nil {
		tx.Rollback(ctx)
		return nil, err
	}
	return tx, nil
}

type DateStr string

type Item struct {
	ID          string
	WorkspaceID string
	Type        string
	Title       string
	Body        string
	Data        map[string]json.RawMessage
	Status      string
	Priority    int
	ProjectID   *string
	ParentID    *string
	StartAt     *time.Time
	EndAt       *time.Time
	StartDate   *string
	DueDate     *string
	AmountMinor *int64
	Currency    *string
	Position    *float64
	Pinned      bool
	Tags        []string
	CompletedAt *time.Time
	ArchivedAt  *time.Time
	DeletedAt   *time.Time
	Version     int
	ChangeSeq   int64
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

const itemColumns = `
  i.id::text, i.workspace_id::text, i.type, i.title, i.body, i.data::text, i.status, i.priority,
  i.project_id::text, i.parent_id::text,
  i.start_at, i.end_at,
  i.start_date::text, i.due_date::text,
  i.amount_minor, i.currency, i.position, i.pinned,
  i.completed_at, i.archived_at, i.deleted_at,
  i.version, i.change_seq, i.created_at, i.updated_at,
  COALESCE((SELECT array_agg(t.name ORDER BY t.normalized)
            FROM item_tags it JOIN tags t ON t.id = it.tag_id AND t.workspace_id = it.workspace_id
            WHERE it.workspace_id = i.workspace_id AND it.item_id = i.id), ARRAY[]::text[])`

func scanItem(row pgx.Row) (*Item, error) {
	it, _, err := ScanItemRowExtra(row, 0)
	return it, err
}

// ScanItemRow scans exactly the itemColumns set.
func ScanItemRow(row pgx.Row) (*Item, error) { return scanItem(row) }

// ScanItemRowExtra scans itemColumns plus n trailing columns described by
// extras (pointers), returned in order as []any.
func ScanItemRowExtra(row interface {
	Scan(...any) error
}, extraN int, extras ...any) (*Item, []any, error) {
	var it Item
	var dataText string
	var tags []string
	dest := []any{
		&it.ID, &it.WorkspaceID, &it.Type, &it.Title, &it.Body, &dataText, &it.Status, &it.Priority,
		&it.ProjectID, &it.ParentID,
		&it.StartAt, &it.EndAt,
		&it.StartDate, &it.DueDate,
		&it.AmountMinor, &it.Currency, &it.Position, &it.Pinned,
		&it.CompletedAt, &it.ArchivedAt, &it.DeletedAt,
		&it.Version, &it.ChangeSeq, &it.CreatedAt, &it.UpdatedAt,
		&tags,
	}
	dest = append(dest, extras...)
	if err := row.Scan(dest...); err != nil {
		return nil, nil, err
	}
	it.Data = map[string]json.RawMessage{}
	if dataText != "" {
		_ = json.Unmarshal([]byte(dataText), &it.Data)
	}
	if tags == nil {
		tags = []string{}
	}
	it.Tags = tags
	return &it, extras, nil
}

// ScanItemRowWithKey scans itemColumns + one trailing sort-key text column.
func ScanItemRowWithKey(rows pgx.Rows) (*Item, *string, error) {
	var key *string
	it, _, err := ScanItemRowExtra(rows, 1, &key)
	return it, key, err
}

// ScanItemRowWithSeq scans itemColumns + trailing change_seq.
func ScanItemRowWithSeq(rows pgx.Rows) (*Item, int64, error) {
	var seq int64
	it, _, err := ScanItemRowExtra(rows, 1, &seq)
	return it, seq, err
}

// ScanSearchRow scans itemColumns + rank + excerpt + updated_at text.
func ScanSearchRow(rows pgx.Rows) (*Item, float64, string, string, error) {
	var rank float64
	var excerpt, updated string
	it, _, err := ScanItemRowExtra(rows, 3, &rank, &excerpt, &updated)
	return it, rank, excerpt, updated, err
}

func formatInstant(t *time.Time) *string {
	if t == nil {
		return nil
	}
	s := t.UTC().Format("2006-01-02T15:04:05Z")
	return &s
}

func (it *Item) JSON() json.RawMessage {
	type itemJSON struct {
		ID          string                     `json:"id"`
		Type        string                     `json:"type"`
		Title       string                     `json:"title"`
		Body        string                     `json:"body"`
		Data        map[string]json.RawMessage `json:"data"`
		Status      string                     `json:"status"`
		Priority    int                        `json:"priority"`
		ProjectID   *string                    `json:"projectId"`
		ParentID    *string                    `json:"parentId"`
		StartAt     *string                    `json:"startAt"`
		EndAt       *string                    `json:"endAt"`
		StartDate   *string                    `json:"startDate"`
		DueDate     *string                    `json:"dueDate"`
		AmountMinor *int64                     `json:"amountMinor"`
		Currency    *string                    `json:"currency"`
		Position    *float64                   `json:"position"`
		Pinned      bool                       `json:"pinned"`
		Tags        []string                   `json:"tags"`
		CompletedAt *string                    `json:"completedAt"`
		ArchivedAt  *string                    `json:"archivedAt"`
		DeletedAt   *string                    `json:"deletedAt"`
		Version     int                        `json:"version"`
		CreatedAt   string                     `json:"createdAt"`
		UpdatedAt   string                     `json:"updatedAt"`
		WorkspaceID string                     `json:"workspaceId,omitempty"`
	}
	data := it.Data
	if data == nil {
		data = map[string]json.RawMessage{}
	}
	tags := it.Tags
	if tags == nil {
		tags = []string{}
	}
	v := itemJSON{
		ID: it.ID, Type: it.Type, Title: it.Title, Body: it.Body, Data: data,
		Status: it.Status, Priority: it.Priority, ProjectID: it.ProjectID, ParentID: it.ParentID,
		StartAt: formatInstant(it.StartAt), EndAt: formatInstant(it.EndAt),
		StartDate: it.StartDate, DueDate: it.DueDate,
		AmountMinor: it.AmountMinor, Currency: it.Currency, Position: it.Position, Pinned: it.Pinned,
		Tags: tags, CompletedAt: formatInstant(it.CompletedAt), ArchivedAt: formatInstant(it.ArchivedAt),
		DeletedAt: formatInstant(it.DeletedAt), Version: it.Version,
		CreatedAt:   it.CreatedAt.UTC().Format("2006-01-02T15:04:05Z"),
		UpdatedAt:   it.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z"),
		WorkspaceID: it.WorkspaceID,
	}
	b, _ := json.Marshal(v)
	return b
}

// User is the internal identity mapped from (issuer, subject).
type User struct {
	ID      string
	Issuer  string
	Subject string
	Email   string
}

// EnsureUser finds or provisions the internal user for a verified token.
// Provisioning is owner-only: AKASHI_OWNER_EMAIL is the only email allowed
// to create new internal users. Existing rows (e.g. seeded members) pass.
// The transaction binds app.user_id to a freshly generated id: the users
// policy admits the row by subject, and the workspaces policy admits the
// new workspace because owner_id equals that id.
func EnsureUser(ctx context.Context, pool *pgxpool.Pool, issuer, subject, email, ownerEmail string) (*User, bool, error) {
	email = lowerTrim(email)
	tx, err := BeginTx(ctx, pool, NewUUID(), subject, issuer)
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback(ctx)
	var u User
	err = tx.QueryRow(ctx, `SELECT id::text, issuer, subject, email FROM users WHERE issuer=$1 AND subject=$2`, issuer, subject).
		Scan(&u.ID, &u.Issuer, &u.Subject, &u.Email)
	if err == nil {
		if email != "" && email != u.Email {
			if _, err := tx.Exec(ctx, `UPDATE users SET email=$2 WHERE id=$1`, u.ID, email); err != nil {
				return nil, false, err
			}
			u.Email = email
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, false, err
		}
		return &u, false, nil
	}
	if err != pgx.ErrNoRows {
		return nil, false, err
	}
	if ownerEmail == "" || email != ownerEmail {
		return nil, false, ErrNotProvisioned
	}
	// The GUC app.user_id was bound to a throwaway id above; rebind to the
	// real new id before inserting so workspaces/settings policies pass.
	newID := NewUUID()
	if _, err := tx.Exec(ctx, `SELECT set_config('app.user_id', $1, true)`, newID); err != nil {
		return nil, false, err
	}
	u = User{ID: newID, Issuer: issuer, Subject: subject, Email: email}
	// ON CONFLICT DO NOTHING makes concurrent first logins for the same
	// subject converge on one row instead of failing the loser with a
	// unique-violation 500 (the earlier select raced the insert).
	tag, err := tx.Exec(ctx, `INSERT INTO users (id, issuer, subject, email) VALUES ($1,$2,$3,$4) ON CONFLICT (issuer, subject) DO NOTHING`, u.ID, issuer, subject, email)
	if err != nil {
		return nil, false, err
	}
	if tag.RowsAffected() == 0 {
		// A concurrent login provisioned this subject first; adopt its row.
		var existing User
		if err := tx.QueryRow(ctx, `SELECT id::text, issuer, subject, email FROM users WHERE issuer=$1 AND subject=$2`, issuer, subject).
			Scan(&existing.ID, &existing.Issuer, &existing.Subject, &existing.Email); err != nil {
			return nil, false, err
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, false, err
		}
		return &existing, false, nil
	}
	wsID := NewUUID()
	if _, err := tx.Exec(ctx, `INSERT INTO workspaces (id, owner_id, name, kind) VALUES ($1,$2,'Personal','personal')`, wsID, u.ID); err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1,$2,'owner')`, wsID, u.ID); err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO user_settings (user_id, default_workspace_id) VALUES ($1,$2)`, u.ID, wsID); err != nil {
		return nil, false, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO audit_events (user_id, workspace_id, action, target, result) VALUES ($1,$2,'user.provision',$3,'ok')`, u.ID, wsID, u.ID); err != nil {
		return nil, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	return &u, true, nil
}

var ErrNotProvisioned = fmt.Errorf("account is not provisioned")

func lowerTrim(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 32
		}
	}
	out := string(b)
	// trim spaces
	start, end := 0, len(out)
	for start < end && out[start] == ' ' {
		start++
	}
	for end > start && out[end-1] == ' ' {
		end--
	}
	return out[start:end]
}
