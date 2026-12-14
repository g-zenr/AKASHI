-- +goose Up
-- Security hardening (REVIEW_SECURITY_1 findings 3 + newer outbox code):
--  * workspaces UPDATE is owner-only. Member writers allocate change_seq
--    through app_bump_change_seq(), a SECURITY DEFINER function that
--    re-checks membership; the workspace row lock it takes also serializes
--    link writes. Direct member UPDATEs (e.g. owner_id takeover) now match
--    zero rows under RLS.
--  * workspace_members INSERT requires the caller to own the workspace
--    (app_is_owner). The bootstrap case (owner inserting their own first
--    membership right after creating a workspace) is covered by the same
--    check because the new workspace's owner_id is the caller.
--  * users policies also bind app.issuer, so a second issuer reusing a
--    subject string is not visible/updatable.
--  * The outbox worker policy additionally requires no bound app.user_id,
--    so a user-bound request transaction can never use it.
--  * items_project_is_project() pins search_path.

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION app_is_owner(ws uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET row_security = off SET search_path = pg_catalog, public
AS $$
  SELECT ws IS NOT NULL AND app_user_id() IS NOT NULL AND EXISTS (
    SELECT 1 FROM workspaces
    WHERE id = ws AND owner_id = app_user_id()
  )
$$;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION app_bump_change_seq(ws uuid) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET row_security = off SET search_path = pg_catalog, public
AS $$
DECLARE
  seq bigint;
BEGIN
  IF ws IS NULL OR NOT app_is_member(ws) THEN
    RETURN NULL;
  END IF;
  UPDATE workspaces SET change_seq = change_seq + 1 WHERE id = ws
  RETURNING change_seq INTO seq;
  RETURN seq;
END $$;
-- +goose StatementEnd

REVOKE ALL ON FUNCTION app_is_owner(uuid), app_bump_change_seq(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_is_owner(uuid), app_bump_change_seq(uuid) TO akashi_app;

DROP POLICY workspaces_member_update ON workspaces;
CREATE POLICY workspaces_owner_update ON workspaces FOR UPDATE
  USING (owner_id = app_user_id())
  WITH CHECK (owner_id = app_user_id());

DROP POLICY workspace_members_insert ON workspace_members;
CREATE POLICY workspace_members_insert ON workspace_members FOR INSERT
  WITH CHECK (app_is_owner(workspace_id));

DROP POLICY users_subject_select ON users;
CREATE POLICY users_subject_select ON users FOR SELECT
  USING ((subject = current_setting('app.subject', true)
          AND issuer = NULLIF(current_setting('app.issuer', true), ''))
         OR id = app_user_id());
DROP POLICY users_subject_insert ON users;
CREATE POLICY users_subject_insert ON users FOR INSERT
  WITH CHECK ((subject = current_setting('app.subject', true)
               AND issuer = NULLIF(current_setting('app.issuer', true), ''))
              OR id = app_user_id());
DROP POLICY users_subject_update ON users;
CREATE POLICY users_subject_update ON users FOR UPDATE
  USING ((subject = current_setting('app.subject', true)
          AND issuer = NULLIF(current_setting('app.issuer', true), ''))
         OR id = app_user_id())
  WITH CHECK ((subject = current_setting('app.subject', true)
               AND issuer = NULLIF(current_setting('app.issuer', true), ''))
              OR id = app_user_id());

DROP POLICY outbox_worker_all ON outbox;
CREATE POLICY outbox_worker_all ON outbox FOR ALL TO akashi_app
  USING (current_setting('app.worker', true) = '1' AND app_user_id() IS NULL)
  WITH CHECK (current_setting('app.worker', true) = '1' AND app_user_id() IS NULL);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION items_project_is_project() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM items WHERE workspace_id = NEW.workspace_id AND id = NEW.project_id AND type = 'project' AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'project_id must reference a project in the same workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd

-- +goose Down
DROP POLICY outbox_worker_all ON outbox;
CREATE POLICY outbox_worker_all ON outbox FOR ALL TO akashi_app
  USING (current_setting('app.worker', true) = '1')
  WITH CHECK (current_setting('app.worker', true) = '1');
DROP POLICY users_subject_update ON users;
CREATE POLICY users_subject_update ON users FOR UPDATE
  USING (subject = current_setting('app.subject', true) OR id = app_user_id())
  WITH CHECK (subject = current_setting('app.subject', true) OR id = app_user_id());
DROP POLICY users_subject_insert ON users;
CREATE POLICY users_subject_insert ON users FOR INSERT
  WITH CHECK (subject = current_setting('app.subject', true) OR id = app_user_id());
DROP POLICY users_subject_select ON users;
CREATE POLICY users_subject_select ON users FOR SELECT
  USING (subject = current_setting('app.subject', true) OR id = app_user_id());
DROP POLICY workspace_members_insert ON workspace_members;
CREATE POLICY workspace_members_insert ON workspace_members FOR INSERT
  WITH CHECK (user_id = app_user_id() OR app_is_member(workspace_id));
DROP POLICY workspaces_owner_update ON workspaces;
CREATE POLICY workspaces_member_update ON workspaces FOR UPDATE
  USING (owner_id = app_user_id() OR app_is_member(id))
  WITH CHECK (owner_id = app_user_id() OR app_is_member(id));
REVOKE ALL ON FUNCTION app_is_owner(uuid), app_bump_change_seq(uuid) FROM akashi_app;
DROP FUNCTION app_bump_change_seq(uuid);
DROP FUNCTION app_is_owner(uuid);

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION items_project_is_project() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM items WHERE workspace_id = NEW.workspace_id AND id = NEW.project_id AND type = 'project' AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'project_id must reference a project in the same workspace' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd
