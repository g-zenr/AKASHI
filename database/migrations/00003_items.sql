-- +goose Up
CREATE TABLE items (
  id            uuid NOT NULL DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type          text NOT NULL CHECK (type IN (
                  'task','note','project','inbox','event','journal','bookmark',
                  'document','decision','habit','goal','milestone','expense',
                  'learning','session')),
  title         text NOT NULL DEFAULT '' CHECK (char_length(title) <= 500),
  body          text NOT NULL DEFAULT '' CHECK (char_length(body) <= 200000),
  data          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object'),
  status        text NOT NULL CHECK (char_length(status) BETWEEN 1 AND 50),
  priority      smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 3),
  project_id    uuid,
  parent_id     uuid,
  start_at      timestamptz,
  end_at        timestamptz,
  start_date    date,
  due_date      date,
  amount_minor  bigint,
  currency      char(3) CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  position      double precision,
  pinned        boolean NOT NULL DEFAULT false,
  completed_at  timestamptz,
  archived_at   timestamptz,
  deleted_at    timestamptz,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  change_seq    bigint NOT NULL DEFAULT 0 CHECK (change_seq >= 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  search        tsvector GENERATED ALWAYS AS (
                  setweight(to_tsvector('simple', coalesce(title, '')), 'A')
                  || setweight(to_tsvector('simple', coalesce(body, '')), 'B')
                ) STORED,
  PRIMARY KEY (id),
  CONSTRAINT items_workspace_id_unique UNIQUE (workspace_id, id),
  CONSTRAINT items_project_fk FOREIGN KEY (workspace_id, project_id)
    REFERENCES items(workspace_id, id) ON DELETE SET NULL (project_id),
  CONSTRAINT items_parent_fk FOREIGN KEY (workspace_id, parent_id)
    REFERENCES items(workspace_id, id) ON DELETE SET NULL (parent_id),
  CONSTRAINT items_end_after_start CHECK (end_at IS NULL OR start_at IS NULL OR end_at >= start_at),
  CONSTRAINT items_status_per_type CHECK (
    CASE type
      WHEN 'task'      THEN status IN ('todo','in_progress','done','cancelled')
      WHEN 'note'      THEN status IN ('draft','active')
      WHEN 'project'   THEN status IN ('planning','active','on_hold','completed','cancelled')
      WHEN 'inbox'     THEN status IN ('captured','processed')
      WHEN 'event'     THEN status IN ('scheduled','completed','cancelled')
      WHEN 'journal'   THEN status IN ('draft','published')
      WHEN 'bookmark'  THEN status IN ('unread','reading','saved')
      WHEN 'document'  THEN status IN ('uploading','ready','failed')
      WHEN 'decision'  THEN status IN ('proposed','accepted','superseded','rejected')
      WHEN 'habit'     THEN status IN ('active','paused')
      WHEN 'goal'      THEN status IN ('active','achieved','abandoned')
      WHEN 'milestone' THEN status IN ('pending','achieved','missed')
      WHEN 'expense'   THEN status IN ('pending','recorded')
      WHEN 'learning'  THEN status IN ('planned','in_progress','completed','paused')
      WHEN 'session'   THEN status IN ('planned','completed','cancelled')
      ELSE false
    END)
);

-- project_id must reference a project row; parent_id cycles and
-- depends_on cycles are rejected by the command service in one transaction
-- with the check that needs the whole graph (recursive CTE).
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

CREATE TRIGGER items_project_check
  BEFORE INSERT OR UPDATE OF project_id, workspace_id ON items
  FOR EACH ROW EXECUTE FUNCTION items_project_is_project();

-- +goose Down
DROP TRIGGER items_project_check ON items;
DROP FUNCTION items_project_is_project();
DROP TABLE items;
