> Start here for the owner review: [Final acceptance report](docs/execution/FINAL_ACCEPTANCE_REPORT.md). Every claim there is labelled by provenance — run this session, run earlier (with its commit), or not verified.

# AKASHI — Everything worth remembering.

Akashi is a private, single-owner personal knowledge and productivity workspace: tasks, notes, projects, inbox capture, calendar, journal, bookmarks, private documents, decisions, habits, goals, expenses, learning, analytics, a typed knowledge graph, full-text search, trash/restore, and export/import — in one installable web app (PWA) backed by a Go API and PostgreSQL. No AI runtime, LLM API, embeddings, or model dependency anywhere. Optional Memora integration is **deferred**: no connector was built and Akashi never calls Memora (see [docs/memora-integration.md](docs/memora-integration.md)).

Features beyond the module list:

- **Task board** (`/tasks` opens on it; list view one click away and remembered): columns `backlog → todo → in_progress → in_review → done` plus a hidden-by-default `cancelled` column, drag and keyboard/menu moves, add-from-column, filters, and a detail drawer over the board. See [DESIGN.md](DESIGN.md) “Task board”.
- **Project workflow and board** (`/projects`): `planning → active → completed` with `on_hold`/`cancelled`, next-step actions, progress, and a project-scoped task board shown above the collapsed **Edit details** form.
- **Calendar with Philippine holidays** (`/calendar`): every dated type (events, tasks, journal, goals/milestones, decision reviews, learning sessions, expenses, project spans) with per-type filters (behind a **Types** button on phones) and a project filter; shipped 2026 holidays (Proclamations No. 1006, 1189, 1264) and 2027 holidays (No. 1427, no Eid dates — not yet proclaimed), switchable off. Month view caps events per day (`dayMaxEvents`) with a “+N more” link opening the day panel.
- **Theme switch**: dark/light/system in the desktop sidebar and mobile top bar (also Settings and the command palette), saved to the account.
- **Locale**: Settings locale (`en-PH` default) drives date, time and number/money formatting app-wide via `Intl`.

![Today dashboard](docs/screenshots/today-desktop.png)
![Tasks on mobile](docs/screenshots/tasks-mobile.png)
![Knowledge graph](docs/screenshots/graph-desktop.png)

## Quick start (local, Docker Compose)

Prerequisites: Docker with Compose, Node 20+ (developed on Node 26 / npm 11, Windows 11 + Git Bash), Go 1.27 only if you build the API outside Docker.

```bash
npm run setup    # generates .env secrets (idempotent), starts the stack, runs migrations, creates the owner account
npm run dev      # builds + starts PostgreSQL, GoTrue, MinIO and the API; streams API logs
```

Then open <http://127.0.0.1:5173> (Vite dev server) or <http://127.0.0.1:8080> (API container serving the built frontend), and sign in with the owner email from your generated `.env` (`AKASHI_OWNER_EMAIL` / `AKASHI_OWNER_GOTRUE_PASSWORD`). Sign-up is disabled; only the configured owner email is provisioned.

Ports: PostgreSQL 55432 by default (`AKASHI_DB_PORT` overrides it in `compose.yaml`), GoTrue 59999, MinIO 59000/59001, API 8080, Vite 5173 (all bound to loopback).

> Migrations run through the one-shot `migrate` compose service: the `api` service depends on it completing successfully (the previous BD-02 startup gap is fixed that way), and `npm run setup` / `npm run dev` run the stack for you. If you hand-roll, run `docker compose run --rm migrate up` first.

## Everyday commands

Root scripts (`package.json`): `setup`, `dev`, `migrate`, `lint`, `test-unit`, `test-integration`, `build`.

```bash
npm run migrate          # goose up via the migrate container (akashi_owner)
npm run lint             # frontend eslint + go vet + node --check on scripts
npm run test-unit        # Go unit tests in a pinned golang container
npm run test-integration # real PostgreSQL + GoTrue + MinIO integration tests
npm run build            # go build ./... (backend)
```

Frontend (`frontend/`): `npm ci`, `npm run dev`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run preview`.

Browser E2E (`tests/e2e/`): `npm ci`, `npm run install-browsers`, `npm test`, `npm run test:chromium`, `npm run test:iphone`, `npm run screenshots`. The stack must be running first. Details in [docs/testing.md](docs/testing.md).

## Documentation

- [docs/README.md](docs/README.md) — documentation index
- [LICENSE](LICENSE) — MIT
- [SECURITY.md](SECURITY.md) — supported version and private vulnerability reporting
- [CONTRIBUTING.md](CONTRIBUTING.md) — setup, checks, branch/commit expectations
- [DESIGN.md](DESIGN.md) — design standard for every screen
- [docs/product-spec.md](docs/product-spec.md) — F01–F20 scope and status
- [docs/architecture.md](docs/architecture.md) — build contract (code must match it)
- [docs/data-model.md](docs/data-model.md) — ERD and data dictionary from the migrations
- [docs/api-guide.md](docs/api-guide.md) — routes, auth, errors, concurrency; machine contract in [docs/openapi.yaml](docs/openapi.yaml)
- [docs/user-guide.md](docs/user-guide.md) — owner guide per screen
- [docs/ui-ux.md](docs/ui-ux.md) — route map, layouts, screenshots
- [docs/mobile-pwa.md](docs/mobile-pwa.md) — install, offline queue, conflicts
- [docs/technology-stack.md](docs/technology-stack.md) — pinned versions and licenses
- [docs/development.md](docs/development.md) — setup, conventions, debugging
- [docs/testing.md](docs/testing.md) — suites, IDs, limitations
- [docs/privacy-data-lifecycle.md](docs/privacy-data-lifecycle.md) — what is stored where, deletion semantics
- [docs/memora-integration.md](docs/memora-integration.md) — deferred integration statement
- [docs/brand.md](docs/brand.md) — identity and design tokens
- [docs/capacity-and-slo.md](docs/capacity-and-slo.md) — performance targets (measurements live in `docs/performance.md`, owned outside this documentation pass)
- [docs/execution/TRACEABILITY.md](docs/execution/TRACEABILITY.md) — F/WP/E2E/PERF/ENT/BND mapping with honest status

## Status

Version 0.1.0. HEAD is `57cea0d` (“Clean up board cards, theme the calendar and fix weak controls”) plus the uncommitted layout-fix and docs patch from the 2026-12-15 session (the orchestrator commits). Verified this session (working tree on `57cea0d`): `npm run lint`, `npm run typecheck`, frontend tests (126 passed), root and frontend builds, `npm run test-bundle` (PASS), screenshots regenerated, and Playwright Chromium + iPhone suites (47 passed, 1 skipped each, exit 0) — see [docs/execution/EVIDENCE.md](docs/execution/EVIDENCE.md). GitHub CI succeeded on `225260e` (run 49416966411) and on `0654fec` (run 49397489128) (orchestrator-supplied fact); GitHub CI for `57cea0d` plus this patch is **not verified** until it is pushed. Local-first: the app runs from the Compose stack above. No production deployment, hosting account, or physical-device test is claimed in this repo. Backend defects BD-01…BD-04 are recorded fixed in `docs/execution/BACKEND_DEFECTS.md`; remaining owner actions (hosting/deploy, real iPhone test, MFA, off-host backups, alerting, GitHub private vulnerability reporting) are in [docs/execution/BLOCKERS.md](docs/execution/BLOCKERS.md).
