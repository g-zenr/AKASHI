-- +goose Up
CREATE TABLE revisions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  item_id      uuid NOT NULL,
  version      integer NOT NULL CHECK (version >= 1),
  title        text NOT NULL,
  body         text NOT NULL,
  data         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object'),
  actor_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT revisions_item_fk FOREIGN KEY (workspace_id, item_id)
    REFERENCES items(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT revisions_unique_version UNIQUE (workspace_id, item_id, version)
);

CREATE TABLE habit_logs (
  workspace_id uuid NOT NULL,
  habit_id     uuid NOT NULL,
  local_date   date NOT NULL,
  state        text NOT NULL CHECK (state IN ('done', 'skip')),
  PRIMARY KEY (habit_id, local_date),
  CONSTRAINT habit_logs_habit_fk FOREIGN KEY (workspace_id, habit_id)
    REFERENCES items(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE activity (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action      text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 64),
  item_id     uuid,
  item_type   text,
  at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  action       text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 64),
  target       text,
  result       text NOT NULL CHECK (char_length(result) BETWEEN 1 AND 64),
  at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mutation_receipts (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  mutation_id  text NOT NULL CHECK (char_length(mutation_id) BETWEEN 1 AND 200),
  request_hash text NOT NULL CHECK (char_length(request_hash) = 64),
  result       jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, mutation_id)
);

CREATE TABLE outbox (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 64),
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  state           text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'processing', 'done', 'failed')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  lease_until     timestamptz,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE outbox;
DROP TABLE mutation_receipts;
DROP TABLE audit_events;
DROP TABLE activity;
DROP TABLE habit_logs;
DROP TABLE revisions;
