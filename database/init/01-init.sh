#!/bin/sh
# Runs once on a fresh postgres volume (docker-entrypoint-initdb.d).
# Passwords come from .env via compose environment; setup generates hex
# passwords only, so direct interpolation into quoted SQL literals is safe.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE akashi_owner LOGIN BYPASSRLS CREATEROLE PASSWORD '$AKASHI_OWNER_PASSWORD';
CREATE ROLE akashi_app LOGIN PASSWORD '$AKASHI_APP_PASSWORD';
CREATE ROLE gotrue LOGIN PASSWORD '$GOTRUE_DB_PASSWORD';
CREATE DATABASE akashi OWNER akashi_owner;
CREATE DATABASE akashi_auth OWNER gotrue;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname akashi_auth <<SQL
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION gotrue;
GRANT ALL ON SCHEMA auth TO gotrue;
SQL
