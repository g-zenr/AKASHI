-- +goose Up
CREATE TABLE users (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issuer     text NOT NULL,
  subject    text NOT NULL,
  email      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_shape CHECK (position('@' IN email) > 1),
  CONSTRAINT users_issuer_subject_unique UNIQUE (issuer, subject)
);

CREATE TABLE workspaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  kind       text NOT NULL DEFAULT 'personal' CHECK (kind IN ('personal', 'work', 'other')),
  timezone   text NOT NULL DEFAULT 'Asia/Manila' CHECK (char_length(timezone) BETWEEN 1 AND 64),
  currency   char(3) NOT NULL DEFAULT 'PHP' CHECK (currency ~ '^[A-Z]{3}$'),
  change_seq bigint NOT NULL DEFAULT 0 CHECK (change_seq >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT workspaces_id_owner_unique UNIQUE (id, owner_id)
);

CREATE TABLE user_settings (
  user_id              uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme                text NOT NULL DEFAULT 'dark' CHECK (theme IN ('light', 'dark', 'system')),
  locale               text NOT NULL DEFAULT 'en' CHECK (char_length(locale) BETWEEN 1 AND 35),
  default_workspace_id uuid,
  CONSTRAINT user_settings_default_ws_fk
    FOREIGN KEY (default_workspace_id, user_id)
    REFERENCES workspaces(id, owner_id) ON DELETE SET NULL (default_workspace_id)
);

CREATE TABLE workspace_members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('owner', 'member')),
  PRIMARY KEY (workspace_id, user_id)
);

-- +goose Down
DROP TABLE workspace_members;
DROP TABLE user_settings;
DROP TABLE workspaces;
DROP TABLE users;
