#!/bin/sh
# Runs once on a fresh postgres volume (docker-entrypoint-initdb.d).
# Passwords come from .env via compose environment and are passed to psql
# as variables; :'name' quotes them as SQL string literals, so passwords
# containing quotes or other SQL syntax cannot break or inject into init.
set -eu

psql -v ON_ERROR_STOP=1 \
  -v owner_pw="$AKASHI_OWNER_PASSWORD" \
  -v app_pw="$AKASHI_APP_PASSWORD" \
  -v gotrue_pw="$GOTRUE_DB_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE akashi_owner LOGIN BYPASSRLS CREATEROLE PASSWORD :'owner_pw';
CREATE ROLE akashi_app LOGIN PASSWORD :'app_pw';
CREATE ROLE gotrue LOGIN PASSWORD :'gotrue_pw';
CREATE DATABASE akashi OWNER akashi_owner;
CREATE DATABASE akashi_auth OWNER gotrue;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname akashi_auth <<'SQL'
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION gotrue;
GRANT ALL ON SCHEMA auth TO gotrue;
SQL
