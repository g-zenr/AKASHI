-- +goose NO TRANSACTION
-- +goose Up
ALTER TABLE items
  DROP CONSTRAINT items_status_per_type,
  ADD CONSTRAINT items_status_per_type CHECK (
  CASE type
    WHEN 'task'      THEN status IN ('backlog','todo','in_progress','in_review','done','cancelled')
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
  END) NOT VALID;
ALTER TABLE items VALIDATE CONSTRAINT items_status_per_type;

-- +goose Down
UPDATE items SET status='todo' WHERE type='task' AND status IN ('backlog','in_review');
ALTER TABLE items
  DROP CONSTRAINT items_status_per_type,
  ADD CONSTRAINT items_status_per_type CHECK (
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
  END) NOT VALID;
ALTER TABLE items VALIDATE CONSTRAINT items_status_per_type;
