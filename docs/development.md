# Akashi development

All commands below exist in this tree (verified against `package.json`, `frontend/package.json`, `tests/e2e/package.json`, and `scripts/*.mjs`). Workstation used for this build: Windows 11 + Git Bash, Node 26 / npm 11, Go 1.27.4 locally (containers pin Go 1.27.5), Docker 29. The Go test/build scripts run inside pinned containers because Windows Application Control on the dev host blocks unsigned locally-built binaries — the same binaries run fine in Docker.

## Prerequisites and one-command setup

Prerequisites: Docker with Compose, Node 20+ (`engines` in all three manifests). Go is only needed for host-side `go vet`/`go build` outside containers.

```bash
npm run setup   # node scripts/setup.mjs — generates .env secrets if absent (0600 file),
                # docker compose up --build, runs migrations as akashi_owner,
                # creates the owner user via the GoTrue admin API. Idempotent.
npm run dev     # node scripts/dev.mjs — compose up --build, migrate up, api up, stream logs
```

Open <http://127.0.0.1:8080> (API container serving the built frontend) or run the Vite dev server for hot reload:

```bash
cd frontend && npm ci && npm run dev   # http://localhost:5173, proxies /api + /auth to :8080
```

Never commit `.env` (git-ignored; `scripts/env.mjs` writes it `0600`). `.env.example` documents every variable with placeholders only. Safe reset of a **disposable local** environment: `docker compose down` (keeps volumes) then `npm run setup` again; do not run `docker compose down -v` or `docker system prune` against volumes/data you did not create (repo rule).

> **Windows reserved DB port:** the default host DB port is 55432 (`AKASHI_DB_PORT`). If `docker compose up` cannot bind `127.0.0.1:55432` because Windows reserved that range (check with `netsh interface ipv4 show excludedportrange protocol=tcp`), set `AKASHI_DB_PORT=<free-port>` in `.env` to a free port outside every excluded range, then re-run `npm run setup` (regenerates `DATABASE_URL`/`MIGRATION_DATABASE_URL` with the same port) or restart with `docker compose up -d`. Container-internal DB URLs (`db:5432`) are unaffected.

> **Migrations gotcha (BD-02):** the `api` container does not migrate on startup. `setup`/`dev` run the `migrate` service for you; hand-rolled `docker compose up` requires `docker compose run --rm migrate up` first, or every write fails with missing-function errors.

## Layout

- `backend/cmd/api` (server entrypoint), `backend/cmd/migrate` (goose wrapper: `up|down|status|version`, env `MIGRATION_DATABASE_URL`/`MIGRATIONS_DIR`).
- `backend/internal/`: `api` (handlers + mux), `auth` (JWKS verifier), `config` (env loading/validation incl. production fail-fast), `httpx` (error contract), `logging` (slog + redaction), `registry` (15-type registry + `data` validation), `storage` (stdlib SigV4 S3 client), `store` (`Apply` command service, recurrence, outbox worker).
- `database/migrations/` goose SQL 00001–00011 (see [data-model.md](data-model.md)); `database/init/01-init.sh` provisions DBs/roles on a fresh volume.
- `frontend/src/`: `App.tsx` (lazy routes), `shell/` (sidebar/bottom bar/capture/palette), `screens/` (one per route), `components/` (Dialog/States/ItemForm/ItemList/LinkManager/Brand), `api/` (client/hooks/types), `offline/` (Dexie engine + transport), `views/registry.ts` (per-type view registry), `lib/` (dates/money/urls/habits/csv), `theme/`, `workspace/`, `auth/`.
- `tests/e2e/` Playwright (real stack, no mocks). `infrastructure/api/Dockerfile`, `infrastructure/minio/Dockerfile` (MinIO built from source — see [technology-stack.md](technology-stack.md)). `scripts/` setup/dev/migrate/env + test runners.

## Conventions (from AGENTS.md + architecture contract)

- Edit only directories your task owns; parallel agents share the tree. No LLM/AI dependency anywhere; synthetic data only; no secrets in commits/logs/screenshots.
- Smallest code that meets the requirement; few comments. One `Apply` service and one item handler serve all types — do not add per-module repositories/handlers.
- TypeScript strict; Go `go vet` in the root lint. Pin versions exactly and commit lockfiles together.
- Tests assert user-observable behaviour; integration tests use real PostgreSQL in Docker (disposable test databases created per run).

## Everyday checks

```bash
npm run lint             # go vet ./... (backend) + node --check on scripts/*.mjs
npm run test-unit        # Go unit tests in golang:1.27.5-alpine3.24 (scripts/test-unit.mjs)
npm run test-integration # real PG + GoTrue + MinIO (scripts/test-integration.mjs)
npm run build            # go build ./... (host Go; in Docker use compose build)
npm run migrate          # node scripts/migrate.mjs up (docker compose run --rm migrate up)
```

```bash
cd frontend
npm ci && npm run dev          # Vite dev server (auto proxies to :8080)
npm run lint                   # ESLint flat config (jsx-a11y + react-hooks)
npm run typecheck              # tsc strict (app + node configs)
npm test                       # Vitest + Testing Library + axe (contract fetch mock, no backend)
npm run build                  # typecheck + vite build → dist/
npm run preview                # serve dist/ with the same proxy
```

```bash
cd tests/e2e
npm ci && npm run install-browsers
npm test                       # all Playwright projects (stack must be running)
npm run test:chromium          # system Chrome on Windows (Application Control workaround)
npm run test:iphone            # 390x844 Chromium emulation — NOT a real iPhone
npm run screenshots            # regenerate docs/screenshots/*.png
```

## Adding a migration

Create `database/migrations/NNNNN_name.sql` with goose `+goose Up`/`+goose Down` blocks, apply with `npm run migrate`, and add negative/integration coverage. Migrations run as `akashi_owner`; the runtime role `akashi_app` must never gain DDL, `BYPASSRLS`, or ownership. Keep schema changes additive where practical and rehearse on a disposable database first.

## Seeding test data

There is no seed script. Browser tests create a fresh workspace per test through the real API (`tests/e2e/helpers.ts`); the screenshot spec seeds a synthetic workspace (`screenshots.spec.ts`). For local poking, create items via the UI or `POST /api/v1/workspaces/{ws}/{collection}` with an `Idempotency-Key` (see [api-guide.md](api-guide.md)).
