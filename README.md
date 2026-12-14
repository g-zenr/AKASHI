> Start here for the owner review: [Final acceptance report](docs/execution/FINAL_ACCEPTANCE_REPORT.md). That report is owned by the qualification lane and may not exist yet in this checkout; everything below is verified against the code in this tree.

# AKASHI — Everything worth remembering.

Akashi is a private, single-owner personal knowledge and productivity workspace: tasks, notes, projects, inbox capture, calendar, journal, bookmarks, private documents, decisions, habits, goals, expenses, learning, analytics, a typed knowledge graph, full-text search, trash/restore, and export/import — in one installable web app (PWA) backed by a Go API and PostgreSQL. No AI runtime, LLM API, embeddings, or model dependency anywhere. Optional Memora integration is **deferred**: no connector was built and Akashi never calls Memora (see [docs/memora-integration.md](docs/memora-integration.md)).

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

Ports: PostgreSQL 55432, GoTrue 59999, MinIO 59000/59001, API 8080, Vite 5173 (all bound to loopback in `compose.yaml`).

> Migrations do **not** run on API-container startup (known defect BD-02 in `docs/execution/BACKEND_DEFECTS.md`). `npm run dev` and `npm run setup` run the `migrate` service for you; if you run `docker compose up` by hand, run `docker compose run --rm migrate up` first.

## Everyday commands

Root scripts (`package.json`): `setup`, `dev`, `migrate`, `lint`, `test-unit`, `test-integration`, `build`.

```bash
npm run migrate          # goose up via the migrate container (akashi_owner)
npm run lint             # go vet + node --check on scripts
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

Version 0.1.0, commit `14ec6bd` ("Add real-stack browser tests and fix the screens they caught", 2026-12-14). Local-first: the app runs from the Compose stack above. No production deployment, hosting account, or physical-device test is claimed in this repo. Known defects and limits are recorded in `docs/execution/BACKEND_DEFECTS.md` (BD-01 dashboard bucket contents, BD-02 migrations on startup, BD-03 shared login limiter bucket) and reflected honestly in the traceability matrix.
