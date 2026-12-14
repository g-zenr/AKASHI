-- +goose Up
-- One journal entry per workspace per local date (non-deleted rows).
CREATE UNIQUE INDEX items_journal_date_unique
  ON items (workspace_id, start_date)
  WHERE type = 'journal' AND deleted_at IS NULL AND start_date IS NOT NULL;

CREATE INDEX habit_logs_ws_date_idx ON habit_logs (workspace_id, local_date);
CREATE INDEX outbox_blob_pending_idx
  ON outbox (next_attempt_at, created_at)
  WHERE kind = 'blob_delete' AND state IN ('pending', 'processing');

-- The background blob-delete worker runs without a user identity. It sets
-- app.worker='1' transaction-locally; no API request ever sets that GUC
-- (the API sets only app.user_id / app.subject), so request-path RLS
-- isolation is unchanged.
CREATE POLICY outbox_worker_all ON outbox FOR ALL TO akashi_app
  USING (current_setting('app.worker', true) = '1')
  WITH CHECK (current_setting('app.worker', true) = '1');

-- +goose Down
DROP POLICY outbox_worker_all ON outbox;
DROP INDEX outbox_blob_pending_idx;
DROP INDEX habit_logs_ws_date_idx;
DROP INDEX items_journal_date_unique;
