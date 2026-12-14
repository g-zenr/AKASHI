package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const MaxOutboxAttempts = 5

// BlobDeleter deletes one private-bucket object. Implementations must treat
// a missing key as success (idempotent delete).
type BlobDeleter func(ctx context.Context, key string) error

func backoffFor(attempts int) time.Duration {
	// attempts is the try just made (1-based): 2s, 4s, 8s, 16s, capped 60s.
	d := time.Second << uint(attempts)
	// attempts=1 -> 2s after the shift above (1<<1); keep bounded.
	if d > 60*time.Second || d <= 0 {
		return 60 * time.Second
	}
	if d < time.Second {
		return time.Second
	}
	return d
}

func sanitizeError(err error) string {
	if err == nil {
		return ""
	}
	s := err.Error()
	s = strings.Map(func(r rune) rune {
		if r == '\n' || r == '\r' || r == '\t' {
			return ' '
		}
		return r
	}, s)
	if len(s) > 500 {
		s = s[:500]
	}
	return s
}

type outboxJob struct {
	id          string
	workspaceID string
	payload     map[string]any
	attempts    int
}

func beginWorkerTx(ctx context.Context, pool *pgxpool.Pool) (pgx.Tx, error) {
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadWrite})
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `SELECT set_config('app.worker', '1', true)`); err != nil {
		tx.Rollback(ctx)
		return nil, err
	}
	return tx, nil
}

// ProcessOutboxOnce claims up to batch blob_delete jobs, deletes their
// objects, and records outcomes: done on success, pending with exponential
// backoff on transient failure, failed (dead letter) once attempts reach
// MaxOutboxAttempts or the payload is unusable.
func ProcessOutboxOnce(ctx context.Context, pool *pgxpool.Pool, deleter BlobDeleter, batch int) (int, error) {
	if pool == nil {
		return 0, errors.New("pool is nil")
	}
	if deleter == nil {
		return 0, errors.New("blob deleter is nil")
	}
	if batch <= 0 {
		batch = 10
	}
	if batch > 100 {
		batch = 100
	}
	// Claim with a short lease.
	tx, err := beginWorkerTx(ctx, pool)
	if err != nil {
		return 0, err
	}
	rows, err := tx.Query(ctx, `
		WITH claimed AS (
		  SELECT id FROM outbox
		  WHERE kind='blob_delete'
		    AND attempts < $2
		    AND ((state='pending' AND (next_attempt_at IS NULL OR next_attempt_at <= now()))
		      OR (state='processing' AND lease_until IS NOT NULL AND lease_until < now()))
		  ORDER BY created_at, id
		  FOR UPDATE SKIP LOCKED
		  LIMIT $1
		)
		UPDATE outbox o SET state='processing', lease_until=now()+interval '2 minutes',
			attempts=o.attempts+1
		FROM claimed c WHERE o.id=c.id
		RETURNING o.id::text, o.workspace_id::text, o.payload::text, o.attempts`, batch, MaxOutboxAttempts)
	if err != nil {
		tx.Rollback(ctx)
		return 0, err
	}
	var jobs []outboxJob
	for rows.Next() {
		var j outboxJob
		var payloadText string
		if err := rows.Scan(&j.id, &j.workspaceID, &payloadText, &j.attempts); err != nil {
			rows.Close()
			tx.Rollback(ctx)
			return 0, err
		}
		j.payload = map[string]any{}
		_ = json.Unmarshal([]byte(payloadText), &j.payload)
		jobs = append(jobs, j)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		tx.Rollback(ctx)
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}

	processed := 0
	for _, j := range jobs {
		key, _ := j.payload["objectKey"].(string)
		if key == "" {
			key, _ = j.payload["key"].(string)
		}
		var delErr error
		if !validBlobDeleteKey(j.workspaceID, j.payload, key) {
			delErr = fmt.Errorf("invalid object key in outbox payload")
			// Dead-letter immediately.
			if err := finishJob(ctx, pool, j, true, delErr); err != nil {
				return processed, err
			}
			processed++
			continue
		}
		opCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		delErr = deleter(opCtx, key)
		cancel()
		dead := delErr != nil && j.attempts >= MaxOutboxAttempts
		if err := finishJob(ctx, pool, j, dead, delErr); err != nil {
			return processed, err
		}
		processed++
	}
	return processed, nil
}

// validBlobDeleteKey confines worker deletes to the deterministic key of
// a document in the row's own workspace. Payloads are member-writable via
// the outbox INSERT policy, so an arbitrary key (another workspace's
// object, a traversal segment) must dead-letter instead of deleting.
func validBlobDeleteKey(wsID string, payload map[string]any, key string) bool {
	if wsID == "" || key == "" {
		return false
	}
	if raw, present := payload["workspaceId"]; present {
		s, ok := raw.(string)
		if !ok || s != wsID {
			return false
		}
	}
	prefix := wsID + "/documents/"
	if !strings.HasPrefix(key, prefix) {
		return false
	}
	rest := key[len(prefix):]
	if len(rest) != 36 {
		return false
	}
	for _, r := range rest {
		isHex := (r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')
		if !isHex && r != '-' {
			return false
		}
	}
	return true
}

func finishJob(ctx context.Context, pool *pgxpool.Pool, j outboxJob, dead bool, delErr error) error {
	tx, err := beginWorkerTx(ctx, pool)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if delErr == nil {
		_, err = tx.Exec(ctx, `
			UPDATE outbox SET state='done', lease_until=NULL, last_error=NULL, next_attempt_at=NULL
			WHERE id=$1 AND state='processing'`, j.id)
	} else if dead {
		_, err = tx.Exec(ctx, `
			UPDATE outbox SET state='failed', lease_until=NULL, last_error=$2, next_attempt_at=NULL
			WHERE id=$1 AND state='processing'`, j.id, sanitizeError(delErr))
	} else {
		_, err = tx.Exec(ctx, `
			UPDATE outbox SET state='pending', lease_until=NULL, last_error=$2, next_attempt_at=now()+$3::interval
			WHERE id=$1 AND state='processing'`, j.id, sanitizeError(delErr), fmt.Sprintf("%d seconds", int(backoffFor(j.attempts).Seconds())))
	}
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// RunOutboxWorker polls until ctx is cancelled. interval<=0 means 5s.
func RunOutboxWorker(ctx context.Context, pool *pgxpool.Pool, deleter BlobDeleter, interval time.Duration) {
	if interval <= 0 {
		interval = 5 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _ = ProcessOutboxOnce(ctx, pool, deleter, 20)
		}
	}
}

// EnqueueBlobDeleteTx is kept internal-use exported for handlers that need
// to record an orphan cleanup inside their own transaction.
func EnqueueBlobDeletePayload(wsID, itemID, key string) string {
	b, _ := json.Marshal(map[string]any{
		"itemId": itemID, "workspaceId": wsID, "objectKey": key, "key": key,
	})
	return string(b)
}
