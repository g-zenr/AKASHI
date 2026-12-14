# Akashi traceability matrix

Requirement → code → test → evidence → honest status. Sources: Master Plan §3/§4/§10/§16/§17.2/§20.2/§22.3 (`docs/execution/MASTER_PLAN.md`), verified against this tree at commit `14ec6bd` (2026-12-14). **Status vocabulary:** `IMPLEMENTED` = code + named tests exist in-tree (not re-run in this documentation pass — the backend was being edited concurrently by another agent, so no suite was executed here and no pass counts are claimed); `PARTIAL` = some matrix cells unmet or a known defect; `NOT VERIFIED` = no executed evidence in scope; `DEFERRED`/`NOT_APPLICABLE` with reason. `docs/execution/EXECUTION_STATE.json` is stale (shows WP-00 only) and was not used as status evidence.

## F01–F20 (functional acceptance, §16)

| ID | Route | Code | Test(s) naming it | Evidence | Status |
|---|---|---|---|---|---|
| F01 | `/today` | `frontend/src/screens/Today.tsx`; `GET …/dashboard` (`handlers_misc.go`) | Playwright `F01 today shows due task and inbox count after reload`; `BD-01 dashboard Today bucket…` (expected-fail); Go `TestSearchDashboardActivityPremium` | `docs/screenshots/today-*.png` | **PARTIAL** — BD-01: date buckets include any dated type, not only tasks |
| F02 | `/inbox` + capture | `screens/Inbox.tsx`, `shell/CaptureDialog.tsx`; `POST …/inbox/{id}/convert` | Playwright `F02 inbox capture converts once to a task`; Go `TestInboxConvert`; Vitest capture+undo | `inbox-*.png` | IMPLEMENTED |
| F03 | `/tasks` | `screens/Tasks.tsx`; generic item handlers + `Apply` | Playwright `F03 tasks create, subtask, complete and reload`; Go `TestItemLifecycleAndVersioning`, `TestRecurringTaskCompletesOnce`, `TestParentAndDependencyCycles`; Vitest tasks | `tasks-*.png` | IMPLEMENTED |
| F04 | `/notes` | `screens/Notes.tsx`, `NoteEditor.tsx` (Tiptap); revisions handlers | Playwright `F04 notes autosave, pin and reload`; Go `TestNoteRevisionsAndRestore`; Vitest autosave-conflict | `notes-*.png` | IMPLEMENTED |
| F05 | `/projects` | `screens/Projects.tsx` | Playwright `F05 projects create, link task, progress, archive` | `projects-*.png` | IMPLEMENTED |
| F06 | `/search` | `screens/Search.tsx`; `GET …/search` | Playwright `F06 search finds a created task and respects type filter`; Go search in `TestSearchDashboardActivityPremium` | `search-*.png` | IMPLEMENTED |
| F07 | `/settings` (+`/login`) | `screens/Settings.tsx`, `Login.tsx`; `GET/PATCH /me`, workspaces | Playwright `F07 settings creates a workspace and saves theme` + sign-in journey; Go `TestMeProvisioningAndSettings`, `TestAuthRejections` | `settings-*.png` | IMPLEMENTED |
| F08 | `/graph` | `screens/Graph.tsx`, `GraphCanvas.tsx`; `GET …/graph`, links | Playwright `F08 graph creates a typed link visible after reload`; Go `TestLinksBacklinksTagsGraph`; Vitest graph | `graph-*.png` | IMPLEMENTED |
| F09 | `/calendar` | `screens/CalendarScreen.tsx` (FullCalendar); `GET …/calendar` | Playwright `F09 calendar creates timed and all-day events`; Go `TestCalendarRecurrenceDSTExceptionsIntegration`; Vitest calendar | `calendar-*.png` | IMPLEMENTED |
| F10 | `/journal` | `screens/Journal.tsx`; journal type + date unique index | Playwright `F10 journal creates an entry for today and reloads`; Vitest journal | `journal-*.png` | IMPLEMENTED |
| F11 | `/library/bookmarks` | `screens/Bookmarks.tsx`; bookmark validation | Playwright `F11 bookmarks save a URL and reload`; Vitest bookmarks (safe-open, dup warning) | `library-bookmarks-*.png` | IMPLEMENTED |
| F12 | `/library/documents` | `screens/Documents.tsx`; `handlers_documents.go`, `storage/s3.go` | Playwright `F12 documents upload shows checksum and reloads`; Go `TestDocumentsLifecycleStorageWorkerIntegration`; Vitest documents | `library-documents-*.png` | IMPLEMENTED |
| F13 | `/decisions` | `screens/Decisions.tsx`; decision type | Playwright `F13 decisions record alternatives rationale and outcome`; Vitest decisions (supersede) | `decisions-*.png` | IMPLEMENTED |
| F14 | `/activity` | `screens/ActivityScreen.tsx`; `GET …/activity` | Playwright `F14 activity lists a created task after reload`; Go `TestActivityFiltersIntegration`; Vitest activity | `activity-*.png` | IMPLEMENTED |
| F15 | `/settings/offline` | `screens/OfflineSettings.tsx`, `offline/` engine/db/transport; `POST …/sync/mutations`, `GET …/sync/changes` | Playwright `F15 offline settings opt-in and task persistence` + E2E-04/E2E-05; Vitest offline UI + engine (7 cases) | (no screenshot) | IMPLEMENTED; real-iPhone/Safari behaviour **NOT VERIFIED** (emulation only) |
| F16 | `/habits` | `screens/Habits.tsx`; `handlers_habits.go` | Playwright `F16 habits log today done and streak survives reload`; Go `TestHabitLogsIntegration`, `TestComputeStreaksRules`; Vitest habits | `habits-*.png` | IMPLEMENTED |
| F17 | `/goals` | `screens/Goals.tsx`; goal-progress decoration | Playwright `F17 goals milestone completes progress after reload`; Go `TestGoalProgressIntegration`; Vitest goals | `goals-*.png` | IMPLEMENTED |
| F18 | `/expenses` | `screens/Expenses.tsx`; `handlers_analytics.go` CSV | Playwright `F18 expenses save exact amount and export CSV`; Go `TestExpensesCSVIntegration`; Vitest expenses (JPY/fractional) | `expenses-*.png` | IMPLEMENTED |
| F19 | `/learning` | `screens/Learning.tsx` (+ sessions) | Playwright `F19 learning session totals survive reload`; Vitest learning | `learning-*.png` | IMPLEMENTED |
| F20 | `/analytics` | `screens/Analytics.tsx`, `AnalyticsChart.tsx`; `GET …/analytics` | Playwright `F20 analytics reflects created and completed task`; Go `TestAnalyticsIntegration`; Vitest analytics | `analytics-*.png` | IMPLEMENTED |

Supporting UX (sidebar/bottom bar, palette `Ctrl+K`, capture `C`, workspace switcher, sync bar, Trash `/trash`, help states): `shell/AppShell.tsx`; Vitest navigation + axe; Playwright axe.spec.ts (login + every authenticated route) and 320px overflow checks. Status: IMPLEMENTED (axe = automated checks only, not WCAG certification).

## WP00–WP14 (work packages, §10)

| WP | Exit gate (short) | Code evidence | Status |
|---|---|---|---|
| WP00 | Repo/boundary discovery, native-first plan | `docs/architecture.md`, `docs/adr/ADR-BOUNDARY-001.md`, `ADR-002-item-model.md` | IMPLEMENTED |
| WP01 | Scaffold, env, CI shape, migrations, health | `compose.yaml`, `database/migrations/00001–00011`, `/healthz`+`/readyz`, `scripts/setup|dev|migrate.mjs` | IMPLEMENTED (BD-02: migrations manual, not on api startup) |
| WP02 | Auth, isolation, settings, API foundations | `auth/` JWKS verifier, forced RLS, `TestCrossWorkspaceDenialEveryRoute`, `TestRLSNegativeAsAppRole` | IMPLEMENTED |
| WP03 | Shared item/link/tags/activity/search | `store.Apply`, `registry`, `TestLinksBacklinksTagsGraph`, `TestPaginationFiltersSort` | IMPLEMENTED |
| WP04 | Tasks/inbox/quick capture/views | Tasks + Inbox screens/handlers, recurrence, cycle tests | IMPLEMENTED |
| WP05 | Notes/editor/autosave/revisions/projects/backlinks | NoteEditor + revisions, `TestNoteRevisionsAndRestore` | IMPLEMENTED |
| WP06 | Dashboard/nav/command search/responsive P0 | AppShell, Today, palette; F01–F07 journeys | IMPLEMENTED (except BD-01 bucket contents) |
| WP07 | Native graph/search; optional connector | Native graph/search shipped; connector absent by design | IMPLEMENTED standalone; connector **DEFERRED** (BND) |
| WP08 | Calendar/journal/decisions/bookmarks/timeline | Lane-C handlers + screens + integration tests | IMPLEMENTED |
| WP09 | Private documents/library | Upload/download/finalize + outbox worker + tests | IMPLEMENTED |
| WP10 | Installable PWA, offline queue, conflicts | `offline/` engine, SW shell-only, conflict UI + tests | IMPLEMENTED; physical-device **NOT VERIFIED** |
| WP11 | Habits/goals/learning/expenses/analytics | Handlers + screens + deterministic tests | IMPLEMENTED |
| WP12 | Security/performance/accessibility/observability | `REVIEW_SECURITY_1.md` → fixes `17add4f`; axe suites; **no PERF measurements in scope** | PARTIAL (security fixes in-tree; PERF **NOT VERIFIED**) |
| WP13 | Backup/restore, export/import, packaging, runbooks | Export/import zip + tests shipped; **no backup/restore scripts in `scripts/` at this commit**; Dockerfile/compose packaging present | PARTIAL |
| WP14 | Final regression, cross-device QA, acceptance | E2E suites + screenshots shipped; final report owned by qualification lane | PARTIAL (this matrix + suites exist; fresh-clone/release gates **NOT VERIFIED** here) |

## E2E-01…E2E-14 (§17.2)

| ID | Scenario | Playwright test (as written) | Status |
|---|---|---|---|
| E2E-01 | Owner day | `e2e.spec.ts`: "E2E-01 owner day: capture, schedule, complete, journal, today" | IMPLEMENTED (not re-run here) |
| E2E-02 | Connected knowledge | "E2E-02 connected knowledge: project links, graph and search" | IMPLEMENTED |
| E2E-03 | Mobile | "E2E-03 mobile journey: capture, complete, search, no overflow" | IMPLEMENTED (emulation viewport) |
| E2E-04 | Offline | "E2E-04 offline queue replays once and second session sees it" | IMPLEMENTED |
| E2E-05 | Conflict | "E2E-05 conflict: second session edit surfaces and both versions survive" | IMPLEMENTED |
| E2E-06 | Access boundary | **No named Playwright test.** Equivalent Go: `TestCrossWorkspaceDenialEveryRoute`, `TestRLSNegativeAsAppRole`, `TestSecurityRLSAsAppRole` | PARTIAL (API-level, not browser) |
| E2E-07 | Calendar/recurrence | "E2E-07 calendar recurrence, occurrence exception and recurring task" | IMPLEMENTED |
| E2E-08 | File lifecycle | "E2E-08 document lifecycle: upload, checksum download, reject, trash restore" | IMPLEMENTED |
| E2E-09 | Recovery | "E2E-09 recovery: delete/restore and export/import round trip" | IMPLEMENTED (backup-restore half: see WP13) |
| E2E-10 | P2 daily life | "E2E-10 P2 daily life aggregates are deterministic" | IMPLEMENTED |
| E2E-11 | Resilience | **No named test found** (restart/outage/worker-retry covered only piecemeal: outbox worker tests, readyz) | NOT VERIFIED |
| E2E-12 | Release (fresh clone/build/migrate/smoke/rollback) | **No spec**; procedure exists (`npm run setup/dev/migrate`, Dockerfiles) | NOT VERIFIED as an automated gate |
| E2E-13 | Native journey, Memora absent (BND-01) | "E2E-13 native journey records zero non-local requests" | IMPLEMENTED |
| E2E-14 | Connector disabled/opt-in/revoke (BND-03/04) | **No connector exists** | NOT_APPLICABLE (deferred; see BND) |

Browser matrix caveat: chromium (system Chrome on Windows) + iphone-emulation are the runnable projects on the QA host; firefox/webkit projects currently cannot launch there (Application Control) — `tests/e2e/README.md`. Real-iPhone label: NOT VERIFIED.

## PERF-01…PERF-12 (§20.2) — targets only

All rows: **TARGET / NOT MEASURED** in this pass. Measurements belong in `docs/performance.md` (other lane; not assumed, not created here). See [capacity-and-slo.md](../capacity-and-slo.md) for budgets. Nearest in-tree checks (functional, not timings): PERF-04 bounded search (`limit`/`cursor`), PERF-05 graph caps (200/500/depth 3), PERF-09 route code-splitting (lazy Tiptap/Cytoscape/FullCalendar; bundle sizes unmeasured here), PERF-11 Vitest "replays 100 queued mutations without duplicates (PERF-11 budget)" (correctness only, not ≤30 s). PERF-01/02/03/06/07/08/10/12: no executed evidence in scope.

## ENT-01…ENT-10 (§22.3)

| ID | Requirement (short) | Code/test evidence | Status |
|---|---|---|---|
| ENT-01 | Owner-only onboarding; token iss/aud/exp/sig/kid-rotation; MFA/recovery proof | `auth.go` verifier (role/email_verified/JWKS-TTL), `TestVerifyRejectsNonAuthenticatedRoleClaims`, `TestJWKSCacheExpiresAndDropsRotatedKeys`, `TestAuthRejections`; MFA: no provider config shipped | PARTIAL (MFA/recovery not evidenced) |
| ENT-02 | Two-user authorization matrix every endpoint + pooled RLS | `TestCrossWorkspaceDenialEveryRoute`, `TestMemberRoleCanReadWriteButNotPatchWorkspace`, `TestSecurityRLSAsAppRole`, `TestSecurityConcurrentFirstLoginProvisioning` | IMPLEMENTED (not re-run here) |
| ENT-03 | Injection/XSS/CSRF/unsafe-file/oversize/rate-limit/secrets/headers | `TestSecurityHeadersAndCORS`, `TestBodyLimitAndSecurityHeaders`, snippet/CSV/zip validators, rate-limit units; CSP `script-src 'self'`, no raw HTML | IMPLEMENTED (not re-run here) |
| ENT-04 | Concurrent deps/conflicts/idempotent replay/outbox crash | `TestSecurityConcurrentDuplicateCreate`, `TestSecuritySyncPaging*`, `TestIdempotencyAndMutationReuse`, `TestSecurityOutboxWorkerRejectsForeignKey` | IMPLEMENTED |
| ENT-05 | DB/storage/core outages, readiness, bounded retries | `/readyz` (cached ping), outbox backoff/dead-letter; **no outage-injection E2E found** | PARTIAL |
| ENT-06 | Fresh-clone setup, upgrade, immutable build, restore, rollback | Setup/dev/migrate scripts + Dockerfiles; **no backup/restore scripts at this commit** | PARTIAL / NOT VERIFIED (restore+rollback) |
| ENT-07 | Full PERF suite + soak + no-AI run | No measurements in scope; no-AI inventory in [technology-stack.md](../technology-stack.md) | NOT VERIFIED (perf); no-AI IMPLEMENTED by inspection |
| ENT-08 | Chromium/Firefox/WebKit E2E, screenshots, mobile/offline, keyboard/a11y, real iPhone | Playwright projects + axe + screenshots shipped; Firefox/WebKit blocked on QA host; real iPhone absent | PARTIAL |
| ENT-09 | SBOM, scans, provenance, logs, alert test | Human inventory only ([technology-stack.md](../technology-stack.md)); structured redacted logs shipped; SBOM/scans/alerts owned elsewhere | PARTIAL |
| ENT-10 | Staging/production smoke + rollback readiness, or blocker + local rehearsal | No authorised deployment in tree; local Compose rehearsal documented | BLOCKED (external: no target/credentials) — local rehearsal IMPLEMENTED |

## BND-01…BND-06 (§5.1) — Memora boundary

| ID | Gate | Evidence | Status |
|---|---|---|---|
| BND-01 | Standalone fresh run, zero Memora traffic | E2E-13 zero-non-local-requests test; no `memora` references in code/config (grep-verified this pass); native graph/search/export shipped | IMPLEMENTED (not re-run here) |
| BND-02 | Independent CI/images/migrations without Memora repo | `compose.yaml`/Dockerfiles/migrations reference Akashi services only; ADR-BOUNDARY-001 | IMPLEMENTED |
| BND-03 | Connector failure handling (DNS/401/429/5xx…) | **No connector exists to fail** | NOT_APPLICABLE (deferred; N/A per plan for no-connector builds) |
| BND-04 | Opt-in/revoke/reauth/secret-redaction, no traffic when disabled | **No connector exists**; Akashi makes no external calls in disabled (only) mode | NOT_APPLICABLE (deferred) |
| BND-05 | Real multi-app isolation vs authorised Memora | No authorised instance/contract available | DEFERRED (optional profile not qualified) |
| BND-06 | Upgrade/replay with upstream down, independent release | Standalone release independent by construction; upstream absent | DEFERRED (optional profile) |

Upstream changes: none — the Memora repository was not touched. Akashi never calls Memora. See [memora-integration.md](../memora-integration.md).

## Documentation rows (§15, this pass)

README (top-line FINAL_ACCEPTANCE_REPORT link — target pending, other lane), CHANGELOG, `docs/README.md`, `product-spec.md`, `technology-stack.md`, `data-model.md`, `api-guide.md`, `ui-ux.md`, `user-guide.md`, `mobile-pwa.md`, `memora-integration.md`, `privacy-data-lifecycle.md`, `development.md`, `testing.md`, `brand.md`, `capacity-and-slo.md`, this file: **IMPLEMENTED** (written this pass; every command/route/link checked against code; screenshots referenced exist in `docs/screenshots/`). Not in this pass's write set (other lanes): `docs/architecture.md` (pre-existing contract), `docs/openapi.yaml`, `docs/performance.md`, `docs/configuration.md`, `docs/deployment.md`, `docs/operations.md`, `docs/backup-restore.md`, `docs/security-threat-model.md`, runbooks, SBOMs, `FINAL_ACCEPTANCE_REPORT.md` — their absence here is scope, not a claim they pass.
