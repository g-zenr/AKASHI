# Akashi testing

Strategy: Go unit tests (no DB), Go integration tests against **real PostgreSQL + GoTrue + MinIO in Docker** (disposable test databases per run), frontend Vitest component tests against an in-memory contract mock (`frontend/src/test/mockApi.ts`), and Playwright browser E2E against the **real Compose stack** (no mocks; fresh workspace per test). Test names below were verified by inspecting the test files in this tree. **This documentation pass did not re-run the suites** (the backend was being edited concurrently); counts and pass/fail status must be taken from the qualification lane's evidence (see [TRACEABILITY](execution/TRACEABILITY.md)), not from this page.

## Exact commands

| Suite | Command | Where it runs |
|---|---|---|
| Go unit | `npm run test-unit` (root) → `scripts/test-unit.mjs` → `go test ./... -count=1` in `golang:1.27.5-alpine3.24` | Container (host binaries blocked by Windows Application Control) |
| Go integration | `npm run test-integration` (root) → `scripts/test-integration.mjs` | Compose network; brings up db/auth/minio/minio-init, creates disposable DBs |
| Frontend unit/component | `cd frontend && npm test` (Vitest run) | Host Node, jsdom + fake-indexeddb |
| Frontend type/lint | `cd frontend && npm run typecheck && npm run lint` | Host Node |
| Root lint | `npm run lint` → `go vet ./...` + `node --check scripts/*.mjs` | Host |
| Browser E2E | `cd tests/e2e && npm test` (projects: chromium, firefox, webkit, iphone-emulation; per-browser `*-setup` signs in once, stores `auth-*.json` — git-ignored) | Real stack at `http://127.0.0.1:8080` (`AKASHI_BASE_URL` override) |
| Screenshots | `cd tests/e2e && npm run screenshots` | Writes `docs/screenshots/*.png` |
| Build | `npm run build` (Go) / `cd frontend && npm run build` | Host / container |

## Suites and coverage (test names as written in code)

**Go unit** (`backend/internal/**/*_test.go`, no DB): health/config/headers/404/rate-limiter/static fallback (`api_unit_test.go`); config production validation + password-leak guard (`config_test.go`, `config_security_test.go`); JWT role-claim rejection + JWKS TTL/rotation (`auth_security_test.go`), valid/forged/expired/wrong-aud-iss (`auth_test.go`); registry validation for all 15 types, recurrence/bookmark/expense rules (`registry_test.go`, `registry_lane_c_test.go`); streak/sniff/CSV/zip/calendar units (`lane_c_unit_test.go`); log redaction (`logging_test.go`); S3 round-trip (`s3_test.go`); recurrence next-occurrence incl. DST (`recurrence_test.go`); security units (evil-Host config, readyz caching, bucket-flood, IPv6 /64) (`security_unit_test.go`).

**Go integration** (`backend/internal/api/*integration*_test.go`, real PG/GoTrue/MinIO): auth rejections + owner provisioning + third-user `not_provisioned`; cross-workspace denial on every route, member-can-write-but-not-patch-workspace, item lifecycle/versioning, pagination/filters/sort, idempotency + mutation reuse, sync mutations/changes/conflicts, recurring-complete-once, parent/dependency cycles, inbox convert, note revisions/restore, links/backlinks/tags/graph, search/dashboard/activity; calendar DST/exceptions, habit logs, document lifecycle + storage worker, analytics, expenses CSV, activity filters, type-validation matrix, goal progress, export/import round-trip; security regressions (sync paging at `limit=1`, simple-ops-require-version, spawn idempotency, dangling references, purge receipt scrubbing, RLS as app role, role claims over HTTP, concurrent duplicate create/first-login, link seq bumps, bounded revisions/links/tags, outbox foreign-key rejection).

**Frontend Vitest** (`frontend/src/__tests__/`): capture + undo; tasks complete + board `Alt+Arrow` move; note autosave conflict preservation; login via mocked `@supabase/auth-js`; shell navigation + command palette; axe (tasks screen, capture dialog); documents (oversize/type rejection, upload, trash/restore); decisions (record + supersede); graph (list-default on small screens, filter, expand, create link); calendar (timed/all-day/recurring agenda, view switching, TZ conversion, occurrence edit, end-before-start rejection); journal/bookmarks (today entry, template, safe open, duplicate warning); habits/goals (streak rules, milestone progress); expenses/learning (per-currency sums, JPY/fractional rejection, CSV, session totals); analytics/settings (metrics + exact tables, empty/null rate, inverted-range rejection, export/import skip-on-replay); money/dates/urls/csv/habit-streak units; offline UI (offline create/edit after reload, conflict both-versions, sign-out warning + cleanup); offline engine (ordered replay, lost-response idempotency, partial-failure containment, conflict resolution, cursor pulls incl. tombstones, logout/account-switch clearing, 100-mutation replay).

**Playwright E2E** (`tests/e2e/`): `journeys.spec.ts` — sign-in in a fresh browser + one create-and-reload journey per screen F01–F20; `e2e.spec.ts` — scenarios E2E-01, 02, 03, 04, 05, 07, 08, 09 (export/import part), 10, 13 plus the expected-fail BD-01 regression; `axe.spec.ts` — axe on login + every authenticated route, 320px overflow checks; `screenshots.spec.ts` — seeded captures. Projects: chromium (system Chrome on Windows), firefox, webkit, iphone (Chromium emulation, not a device).

- Positive and negative owner test cases with the matching automated spec: [test cases](test-cases.md).

## Known limitations (stated, not hidden)

- Firefox/WebKit projects **cannot launch on the QA Windows host** (Application Control blocks the unsigned Playwright browser binaries); they need a standard Linux/macOS host or an unblocked Windows host (`tests/e2e/README.md`).
- The `iphone` project is viewport emulation on Chromium — it is not WebKit, not Safari, and not a real iPhone. Physical-device install/storage behaviour is unverified.
- No named Playwright tests exist for E2E-06 (access boundary — covered instead by Go `TestCrossWorkspaceDenialEveryRoute`/`TestRLSNegativeAsAppRole`), E2E-11 (resilience — partial coverage only), E2E-12 (release fresh-clone — procedure, not a spec), or E2E-14 (connector — N/A, no connector). See [TRACEABILITY](execution/TRACEABILITY.md).
- Playwright `workers: 2, retries: 1`; the login limiter (BD-03) forces storage-state reuse — tests that need a fresh sign-in use an explicit empty state.
- Axe passes are automated checks, not WCAG certification; keyboard/screen-reader behaviour beyond the automated checks is not certified here.

## Fixtures

All synthetic. Go integration seeds owners/workspaces through the real API; Playwright helpers (`tests/e2e/helpers.ts`) create a fresh workspace per test and read owner credentials from the repo-root `.env` at runtime (never printed); Vitest uses `mockApi.ts` implementing the contract (version conflicts, convert idempotency, recurrence-on-complete, trash/restore/purge, links, revisions). No production or personal data anywhere.
