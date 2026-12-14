-- +goose Up
-- WP12 (Master Plan 20.3): app_is_member() is SECURITY DEFINER, so Postgres
-- cannot inline it; the items/links/tags/... policies called it once per
-- scanned row. Measured on the daily reference fixture as akashi_app:
--   task list 615 ms -> 5 ms, search 2.3 s -> ms-scale after this change.
-- Equivalent expression: a workspace row is visible iff a membership row
-- exists for (workspace_id, current app user). The (SELECT app_user_id())
-- scalar is planned once (InitPlan) and the EXISTS becomes a hashed
-- SubPlan over workspace_members. NULL user (no identity bound) matches
-- no membership row, exactly as app_is_member() returned false.
DROP POLICY items_member ON items;
CREATE POLICY items_member ON items FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = items.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = items.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY links_member ON links;
CREATE POLICY links_member ON links FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = links.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = links.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY tags_member ON tags;
CREATE POLICY tags_member ON tags FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = tags.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = tags.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY item_tags_member ON item_tags;
CREATE POLICY item_tags_member ON item_tags FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = item_tags.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = item_tags.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY revisions_member ON revisions;
CREATE POLICY revisions_member ON revisions FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = revisions.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = revisions.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY habit_logs_member ON habit_logs;
CREATE POLICY habit_logs_member ON habit_logs FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = habit_logs.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = habit_logs.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY activity_member ON activity;
CREATE POLICY activity_member ON activity FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = activity.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = activity.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY mutation_receipts_member ON mutation_receipts;
CREATE POLICY mutation_receipts_member ON mutation_receipts FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = mutation_receipts.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = mutation_receipts.workspace_id AND wm.user_id = (SELECT app_user_id())));

DROP POLICY outbox_member ON outbox;
CREATE POLICY outbox_member ON outbox FOR ALL
  USING (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = outbox.workspace_id AND wm.user_id = (SELECT app_user_id())))
  WITH CHECK (EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = outbox.workspace_id AND wm.user_id = (SELECT app_user_id())));

-- List hot path (PERF-01): default sort is type-scoped updated_at DESC.
-- items_ws_type_status_updated_idx has status before updated_at, so an
-- unfiltered list could not seek in order and fell back to seq scan+sort.
CREATE INDEX items_ws_type_updated_idx
  ON items (workspace_id, type, updated_at DESC, id) WHERE deleted_at IS NULL;

-- Dashboard date branch (PERF-03): handler filters on
-- COALESCE(due_date, start_date); index the expression for tasks.
CREATE INDEX items_ws_task_date_expr_idx
  ON items (workspace_id, (COALESCE(due_date, start_date)), id)
  WHERE deleted_at IS NULL AND archived_at IS NULL AND type = 'task';

-- +goose Down
DROP INDEX items_ws_task_date_expr_idx;
DROP INDEX items_ws_type_updated_idx;

DROP POLICY items_member ON items;
CREATE POLICY items_member ON items FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY links_member ON links;
CREATE POLICY links_member ON links FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY tags_member ON tags;
CREATE POLICY tags_member ON tags FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY item_tags_member ON item_tags;
CREATE POLICY item_tags_member ON item_tags FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY revisions_member ON revisions;
CREATE POLICY revisions_member ON revisions FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY habit_logs_member ON habit_logs;
CREATE POLICY habit_logs_member ON habit_logs FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY activity_member ON activity;
CREATE POLICY activity_member ON activity FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY mutation_receipts_member ON mutation_receipts;
CREATE POLICY mutation_receipts_member ON mutation_receipts FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
DROP POLICY outbox_member ON outbox;
CREATE POLICY outbox_member ON outbox FOR ALL USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
