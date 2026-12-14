-- +goose Up
-- Request identity travels in transaction-local GUCs set by the API:
--   app.user_id = internal users.id, app.subject = auth subject (users lookup).
-- SECURITY DEFINER + row_security=off lets the membership helper read
-- workspace_members without recursing into its own policy. The function
-- owner (akashi_owner) holds BYPASSRLS; akashi_app does not.

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET row_security = off SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN current_setting('app.user_id', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN current_setting('app.user_id', true)::uuid
    ELSE NULL
  END
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION app_is_member(ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET row_security = off SET search_path = pg_catalog, public
AS $$
  SELECT ws IS NOT NULL AND app_user_id() IS NOT NULL AND EXISTS (
    SELECT 1 FROM workspace_members
    WHERE workspace_id = ws AND user_id = app_user_id()
  )
$$;
-- +goose StatementEnd

REVOKE ALL ON FUNCTION app_user_id(), app_is_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_user_id(), app_is_member(uuid) TO akashi_app;

GRANT USAGE ON SCHEMA public TO akashi_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

GRANT SELECT, INSERT, UPDATE ON users TO akashi_app;
GRANT SELECT, INSERT, UPDATE ON user_settings TO akashi_app;
GRANT SELECT, INSERT, UPDATE ON workspaces TO akashi_app;
GRANT SELECT, INSERT ON workspace_members TO akashi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON items TO akashi_app;
GRANT SELECT, INSERT, DELETE ON links TO akashi_app;
GRANT SELECT, INSERT, UPDATE ON tags TO akashi_app;
GRANT SELECT, INSERT, DELETE ON item_tags TO akashi_app;
GRANT SELECT, INSERT ON revisions TO akashi_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON habit_logs TO akashi_app;
GRANT SELECT, INSERT ON activity TO akashi_app;
GRANT SELECT, INSERT ON audit_events TO akashi_app;
GRANT SELECT, INSERT ON mutation_receipts TO akashi_app;
GRANT SELECT, INSERT, UPDATE ON outbox TO akashi_app;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_members FORCE ROW LEVEL SECURITY;
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE items FORCE ROW LEVEL SECURITY;
ALTER TABLE links ENABLE ROW LEVEL SECURITY;
ALTER TABLE links FORCE ROW LEVEL SECURITY;
ALTER TABLE tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE tags FORCE ROW LEVEL SECURITY;
ALTER TABLE item_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_tags FORCE ROW LEVEL SECURITY;
ALTER TABLE revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE habit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE habit_logs FORCE ROW LEVEL SECURITY;
ALTER TABLE activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
ALTER TABLE mutation_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE mutation_receipts FORCE ROW LEVEL SECURITY;
ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox FORCE ROW LEVEL SECURITY;

CREATE POLICY users_subject_select ON users FOR SELECT
  USING (subject = current_setting('app.subject', true) OR id = app_user_id());
CREATE POLICY users_subject_insert ON users FOR INSERT
  WITH CHECK (subject = current_setting('app.subject', true) OR id = app_user_id());
CREATE POLICY users_subject_update ON users FOR UPDATE
  USING (subject = current_setting('app.subject', true) OR id = app_user_id())
  WITH CHECK (subject = current_setting('app.subject', true) OR id = app_user_id());

CREATE POLICY user_settings_own ON user_settings FOR ALL
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

CREATE POLICY workspaces_member_select ON workspaces FOR SELECT
  USING (owner_id = app_user_id() OR app_is_member(id));
CREATE POLICY workspaces_own_insert ON workspaces FOR INSERT
  WITH CHECK (owner_id = app_user_id());
CREATE POLICY workspaces_member_update ON workspaces FOR UPDATE
  USING (owner_id = app_user_id() OR app_is_member(id))
  WITH CHECK (owner_id = app_user_id() OR app_is_member(id));

CREATE POLICY workspace_members_select ON workspace_members FOR SELECT
  USING (user_id = app_user_id() OR app_is_member(workspace_id));
CREATE POLICY workspace_members_insert ON workspace_members FOR INSERT
  WITH CHECK (user_id = app_user_id() OR app_is_member(workspace_id));

CREATE POLICY items_member ON items FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY links_member ON links FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY tags_member ON tags FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY item_tags_member ON item_tags FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY revisions_member ON revisions FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY habit_logs_member ON habit_logs FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY activity_member ON activity FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY mutation_receipts_member ON mutation_receipts FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));
CREATE POLICY outbox_member ON outbox FOR ALL
  USING (app_is_member(workspace_id)) WITH CHECK (app_is_member(workspace_id));

CREATE POLICY audit_events_own_select ON audit_events FOR SELECT
  USING (user_id = app_user_id());
CREATE POLICY audit_events_own_insert ON audit_events FOR INSERT
  WITH CHECK (user_id = app_user_id());

-- +goose Down
DROP POLICY audit_events_own_insert ON audit_events;
DROP POLICY audit_events_own_select ON audit_events;
DROP POLICY outbox_member ON outbox;
DROP POLICY mutation_receipts_member ON mutation_receipts;
DROP POLICY activity_member ON activity;
DROP POLICY habit_logs_member ON habit_logs;
DROP POLICY revisions_member ON revisions;
DROP POLICY item_tags_member ON item_tags;
DROP POLICY tags_member ON tags;
DROP POLICY links_member ON links;
DROP POLICY items_member ON items;
DROP POLICY workspace_members_insert ON workspace_members;
DROP POLICY workspace_members_select ON workspace_members;
DROP POLICY workspaces_member_update ON workspaces;
DROP POLICY workspaces_own_insert ON workspaces;
DROP POLICY workspaces_member_select ON workspaces;
DROP POLICY user_settings_own ON user_settings;
DROP POLICY users_subject_update ON users;
DROP POLICY users_subject_insert ON users;
DROP POLICY users_subject_select ON users;
REVOKE ALL ON users, user_settings, workspaces, workspace_members, items, links,
  tags, item_tags, revisions, habit_logs, activity, audit_events,
  mutation_receipts, outbox FROM akashi_app;
DROP FUNCTION app_is_member(uuid);
DROP FUNCTION app_user_id();
