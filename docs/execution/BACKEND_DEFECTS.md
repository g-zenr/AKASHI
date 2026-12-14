# Backend defects found by frontend QA (2026-12-14)

Found by Playwright E2E tests in `tests/e2e/` against the real Docker stack.
Backend code was not edited by QA per task ownership. BD-01 to BD-04 were
fixed by WP13 (2026-12-14) with tests; resolutions are recorded inline.
Items marked "frontend fixed" were resolved on the frontend and are
recorded for traceability.

## BD-01 (fixed 2026-12-14) Dashboard today/overdue/upcoming include non-task items

Resolution: `handleDashboard` now restricts all three buckets with
`i.type='task'` (`backend/internal/api/handlers_misc.go`). Covered by
`TestSearchDashboardActivityPremium`, which creates dated events in all
three buckets (all-day and timed) and asserts they never appear; the
test failed before the fix with `BD-01: non-task "Event today" in today
bucket` and passes after.

- Where: `backend/internal/api/handlers_misc.go` `handleDashboard` — the
  `collect` query for `today`/`overdue`/`upcoming` filters only on
  `deleted_at`/`archived_at` and completed statuses, with no `type='task'`
  restriction.
- Observed (API probe and screenshots `docs/screenshots/today-desktop.png`,
  `today-mobile.png`): today's bucket contains an event (`Screenshot event`,
  status `scheduled`), an expense (`Screenshot groceries`, `recorded`) and a
  journal entry (`Journal — 2026-12-14`, `draft`) alongside tasks. The UI
  headings are "Today tasks"/"Overdue tasks", and master plan F01 specifies
  local-date *tasks*.
- Impact: misleading dashboard sections; a complete/reopen checkbox on a
  non-task would call the task complete endpoint. Frontend mitigation shipped:
  `ItemList` only renders the complete checkbox for `type === 'task'`.
- Suggested fix: restrict the three date buckets to `type='task'` (or document
  and rename the buckets if dated items of all types are intended).

## BD-02 (fixed 2026-12-14) API image does not apply migrations on startup

Resolution: compose now gates `api` on the one-shot `migrate` service
(`depends_on: migrate: condition: service_completed_successfully` in
`compose.yaml`); the migrator keeps the separate `akashi_owner` role —
the app runtime never runs DDL. Verified live: `docker compose up -d
--build api` ran `akashi-migrate-1` to exit 0 (`goose: no migrations to
run. current version: 11`) before starting `api`, and `/readyz` now
also checks the schema is migrated (`app_bump_change_seq` exists), so a
behind-the-code schema reports 503 instead of write 500s. A fresh
schema is proven by the restore drill, which boots the restored stack
through the same dependency.

- Where: `infrastructure/api/Dockerfile` / `compose.yaml` `api` service —
  nothing runs goose migrations when the api container starts; migrations run
  only via the separate `migrate` service.
- Observed 2026-12-14 after security commit `17add4f` (migrations
  00009–00011) and `docker compose up -d --build api`: every write returned
  500, api log:
  `ERROR: function app_bump_change_seq(unknown) does not exist (SQLSTATE 42883)`
  on `POST /workspaces/{ws}/projects`. Fixed operationally by running
  `docker compose run --rm migrate up` (exit 0, migrated to version 11), after
  which writes returned 201.
- Impact: a routine `docker compose up -d --build api` deploy/update silently
  leaves the database schema behind the code and the app cannot write.
- Suggested fix: apply migrations on api startup (guarded), or make `api`
  depend on a successful `migrate` run in compose, and document it in the
  deploy runbook.

## BD-03 (fixed 2026-12-14) Login limiter bucket is shared by password and refresh grants

Resolution: separate buckets in `backend/internal/api/server.go` —
password grants burst 5/refill 5 per minute per IP, refresh grants
burst 30/refill 30 per minute (grant detected from the `grant_type`
query parameter auth-js sends, or the form/JSON body). `Retry-After`
is computed from the actual refill interval (~12s for login, ~2s for
refresh) via `AllowWithRetry`. Covered by
`TestTokenRateLimitSeparatesRefreshGrant` (form and query-param/JSON
shapes, both buckets, both Retry-After values).

- Where: `backend/internal/api/server.go` `rateLimit` — every
  `POST /auth/v1/token` (password grant *and* `refresh_token` grant) draws
  from `limiterLogin` (burst 5, refill 5/min per client IP). The 429 response
  always sets `Retry-After: 60` even though the next token refills in ~12s.
- Observed: during E2E development the API log contained 29 `429` responses
  in 15 minutes; parallel test workers signing in per test were locked out,
  and the login form surfaced the resulting failures. QA mitigated test-side
  by reusing one authenticated storage state per browser and backing off on
  429 (see `tests/e2e/helpers.ts`).
- Impact: the single owner signing in from laptop + phone around the same
  time (each sign-in and each session refresh consumes the same per-IP
  bucket) can be locked out of sign-in; multiple devices behind one NAT
  share the bucket.
- Suggested fix: separate buckets (or a larger burst) for refresh grants vs
  password grants, and set `Retry-After` from the actual refill interval.

## BD-04 (fixed 2026-12-14, docs) architecture.md convert contract is stale

Resolution: `docs/architecture.md` API table now documents
`POST …/inbox/{id}/convert` as `{type, version}` (version required).
`docs/openapi.yaml` already required `[type, version]` and was verified
unchanged in substance. (Frontend had already adapted; no functional
defect remained.)

- Where: `docs/architecture.md` API table: `POST …/inbox/{id}/convert`
  documented as `{type}`.
- Observed: the implementation requires `version` in the body as well
  (`store.Apply` → `checkBase(cur, true)`; without it the request fails 422
  `baseVersion is required`). The frontend now sends `{type, version}`
  (`frontend/src/api/client.ts` `convertInbox`, `frontend/src/screens/Inbox.tsx`)
  and the unit-test mock mirrors the requirement.
- Suggested fix: update the architecture contract row to `{type, version}`.
  (Frontend already adapted; no functional defect remains.)

## Fixed in frontend after backend contract/behaviour changes (not outstanding)

- Frontend sent statuses the backend registry rejects (journal `active`,
  bookmark `active`/`archived`, learning `learning`, goal
  `paused`/`completed`/`archived`, milestone `todo`/`done`, habit `archived`,
  document `active`). Frontend registry and screens now send the backend
  statuses (`frontend/src/views/registry.ts` and per-screen status lists);
  the hand-written unit-test mock now validates statuses and mirrors
  bookmark/expense required-field rules (`frontend/src/test/mockApi.ts`).
- Inbox convert offered event/bookmark/document/expense targets, which the
  backend rejects (422). Frontend now offers only accepted targets
  (`frontend/src/screens/Inbox.tsx`).
- Quick Capture offered Expense, which cannot be created without
  amount/currency/kind. Frontend removed Expense from capturable types and
  added a URL field for bookmark capture (`frontend/src/shell/CaptureDialog.tsx`).
- Search excerpts contain `<b>` highlight markup, which React rendered
  literally. Frontend strips tags before display (`frontend/src/screens/Search.tsx`).
- Offline task/note mutations were paused by TanStack Query's default
  `networkMode: 'online'`, so the IndexedDB enqueue never ran while offline.
  Frontend now sets `networkMode: 'always'`
  (`frontend/src/main.tsx`, `frontend/src/test/render.tsx`).
- Inline theme-init script in `index.html` was blocked by the API CSP
  (`script-src 'self'`) on every page load. Moved to external
  `/theme-init.js` (`frontend/public/theme-init.js`).
- `NoteEditor` crashed with `Cannot read properties of null (reading
  'commands')` when its Tiptap editor was destroyed during setContent,
  unmounting the note detail view. Guarded with `isDestroyed` + try/catch
  (`frontend/src/screens/NoteEditor.tsx`).
- Calendar Day/Week/Month buttons updated pressed state but FullCalendar
  never switched views (`initialView` prop reset on re-render and the ref
  `changeView` call had no effect). Frontend now remounts with
  `key={view} initialView={view}` (`frontend/src/screens/CalendarScreen.tsx`).
- Axe violations fixed on the frontend: sidebar Capture button contrast
  (white on amber-600 was 3.19:1), muted table-header text in dark mode,
  FullCalendar header/day-number contrast in dark mode, decorative
  FullCalendar icon spans with `role="img"` and no label, command-palette
  button accessible-name mismatch, invalid `<dl>` markup in Offline
  settings, and non-focusable scrollable table regions in Analytics/Expenses.
