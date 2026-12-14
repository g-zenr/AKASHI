-- +goose Up
-- The project-reference trigger guards reference *changes*. An UPDATE that
-- keeps the existing project_id (e.g. completing a task whose project was
-- trashed after the task was created) must not fail: the command service
-- validates references on create/update/restore and drops dangling
-- references on recurrence spawns.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION items_project_is_project() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.project_id IS NOT NULL THEN
    IF TG_OP = 'UPDATE'
       AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
       AND NEW.workspace_id = OLD.workspace_id THEN
      RETURN NEW;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM items WHERE workspace_id = NEW.workspace_id AND id = NEW.project_id AND type = 'project' AND deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'project_id must reference a project in the same workspace' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd

-- +goose Down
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
