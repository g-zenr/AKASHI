# Changelog

All notable changes to Akashi. Versions follow the `0.1.0` package version in `package.json`, `frontend/package.json`, and `tests/e2e/package.json`. There are no tagged releases yet; entries below are the git history of the `main` branch as of 2026-12-14.

## 0.1.0 — unreleased (2026-12-14)

Initial local-ready build. Features are described in [docs/product-spec.md](docs/product-spec.md); this file records only what the commits actually contain.

- `533eb19` — Add Akashi architecture contract, ADRs and execution ledger. Establishes `docs/architecture.md` (one Go modular monolith, one React PWA, one `items` table with a type registry), `docs/adr/ADR-002-item-model.md`, `docs/adr/ADR-BOUNDARY-001.md` (Akashi stands alone; Memora integration deferred), and the execution ledger.
- `531ed66` — Add Akashi web app shell, tasks, notes, projects and search. React/TypeScript/Vite PWA shell with collapsible sidebar, mobile bottom bar, quick capture, command palette, Today/Inbox/Tasks/Notes/Projects/Search/Settings/Trash screens, Tiptap note editing with autosave and revisions.
- `95925c1` — Add the Akashi Go API, database schema, auth and local stack. Go API with `Apply` command service, PostgreSQL migrations 00001–00008 (roles, core, items, links/tags, revisions/habit logs/activity/audit/receipts/outbox, indexes, forced RLS), GoTrue RS256/JWKS verification, MinIO private bucket, `compose.yaml`, and setup/dev/migrate scripts.
- `f95ffc8` — Record the first security review of the backend (`docs/execution/REVIEW_SECURITY_1.md`).
- `38a874f` — Add graph, calendar, journal, library, decision, P2 and analytics screens (Cytoscape graph with accessible list, FullCalendar calendar, bookmarks, documents, decisions, habits, goals, expenses, learning, analytics UI).
- `8d4c8c2` — Add calendar, habits, private documents, analytics and export/import APIs (recurrence expansion with exdates/overrides, habit logs and streaks, multipart document upload/download/finalize with sha256, analytics aggregates, expenses CSV, workspace zip export/import with manifest checksums).
- `ee07796` — Add offline sync, conflict handling and installable PWA (Dexie per-workspace opt-in cache for tasks/notes, durable mutation queue replayed to `POST /sync/mutations`, `GET /sync/changes` cursor pulls with tombstones, keep-mine/use-server/merge conflict review, no-cache mode, logout cache clearing).
- `17add4f` — Fix the security review findings in the API and schema (migrations 00009–00011: owner-only workspace UPDATE, `app_bump_change_seq`, issuer-bound user policies, worker policy hardening, distinct `change_seq` per changed row, purge receipt scrubbing, bounded revisions/links/tags, production config fail-fast).
- `14ec6bd` — Add real-stack browser tests and fix the screens they caught (`tests/e2e/` Playwright suites against the Compose stack, axe checks, 320px overflow checks, seeded screenshots in `docs/screenshots/`; records BD-01–BD-04 in `docs/execution/BACKEND_DEFECTS.md`).

### Known outstanding defects at this commit

- BD-01: dashboard `today`/`overdue`/`upcoming` buckets include dated items of any type, not only tasks (`backend/internal/api/handlers_misc.go` `handleDashboard` has no `type='task'` filter). The UI labels them "Today tasks"/"Overdue tasks".
- BD-02: the API container does not apply migrations on startup; run the `migrate` service (`npm run dev`/`setup` do this).
- BD-03: password and refresh grants share one `/auth/v1/token` rate-limit bucket (burst 5, refill 5/min/IP).
- BD-04 (docs only): `docs/architecture.md` lists inbox convert body as `{type}`; the server requires `{type, version}`.
