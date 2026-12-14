-- +goose Up
CREATE INDEX items_ws_type_status_updated_idx
  ON items (workspace_id, type, status, updated_at DESC, id);
CREATE INDEX items_ws_updated_idx
  ON items (workspace_id, updated_at DESC, id) WHERE deleted_at IS NULL;
CREATE INDEX items_ws_change_seq_idx
  ON items (workspace_id, change_seq, id);
CREATE INDEX items_ws_due_idx
  ON items (workspace_id, due_date, id) WHERE deleted_at IS NULL AND archived_at IS NULL;
CREATE INDEX items_ws_start_idx
  ON items (workspace_id, start_at, id) WHERE deleted_at IS NULL AND archived_at IS NULL;
CREATE INDEX items_ws_project_idx
  ON items (workspace_id, project_id, id) WHERE project_id IS NOT NULL;
CREATE INDEX items_ws_parent_idx
  ON items (workspace_id, parent_id, id) WHERE parent_id IS NOT NULL;
CREATE INDEX items_ws_pinned_idx
  ON items (workspace_id, updated_at DESC, id) WHERE pinned AND deleted_at IS NULL;
CREATE INDEX items_search_gin_idx ON items USING gin (search);
CREATE INDEX items_data_gin_idx ON items USING gin (data jsonb_path_ops);

CREATE INDEX links_ws_source_idx ON links (workspace_id, source_id, relation, target_id);
CREATE INDEX links_ws_target_idx ON links (workspace_id, target_id, relation, source_id);
CREATE INDEX links_ws_relation_idx ON links (workspace_id, relation, source_id);

CREATE INDEX item_tags_ws_tag_idx ON item_tags (workspace_id, tag_id, item_id);

CREATE INDEX revisions_ws_item_version_idx ON revisions (workspace_id, item_id, version DESC);
CREATE INDEX activity_ws_at_idx ON activity (workspace_id, at DESC, id DESC);
CREATE INDEX activity_ws_item_idx ON activity (workspace_id, item_id, at DESC);
CREATE INDEX outbox_pending_idx ON outbox (next_attempt_at, created_at) WHERE state = 'pending';

-- +goose Down
DROP INDEX outbox_pending_idx;
DROP INDEX activity_ws_item_idx;
DROP INDEX activity_ws_at_idx;
DROP INDEX revisions_ws_item_version_idx;
DROP INDEX item_tags_ws_tag_idx;
DROP INDEX links_ws_relation_idx;
DROP INDEX links_ws_target_idx;
DROP INDEX links_ws_source_idx;
DROP INDEX items_data_gin_idx;
DROP INDEX items_search_gin_idx;
DROP INDEX items_ws_pinned_idx;
DROP INDEX items_ws_parent_idx;
DROP INDEX items_ws_project_idx;
DROP INDEX items_ws_start_idx;
DROP INDEX items_ws_due_idx;
DROP INDEX items_ws_change_seq_idx;
DROP INDEX items_ws_updated_idx;
DROP INDEX items_ws_type_status_updated_idx;
