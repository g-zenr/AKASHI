-- +goose Up
-- Roles are cluster-wide. The local Postgres init script creates them with
-- generated passwords on a fresh volume; this block keeps `goose up` working
-- when run by a superuser, and is a no-op when the roles already exist.
-- +goose StatementBegin
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'akashi_owner') THEN
    CREATE ROLE akashi_owner LOGIN BYPASSRLS CREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'akashi_app') THEN
    CREATE ROLE akashi_app LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gotrue') THEN
    CREATE ROLE gotrue LOGIN;
  END IF;
END $$;
-- +goose StatementEnd

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- +goose Down
-- Roles and extensions are shared cluster state; intentionally irreversible.
SELECT 1;
