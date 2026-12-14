# Akashi traceability matrix

Requirement → code → test → evidence → status, refreshed for the closing pass and again 2026-12-15 [CI]. Sources: Master Plan §3/§4/§10/§16/§17.2/§20.2/§22.3 (`docs/execution/MASTER_PLAN.md`), code/test files inspected in this tree, tested commit `443fec452b23fee303f5139c96aa0f20177e1ff7` (2026-12-15), re-verified [CI] at `ac4b703cdb5d0dbf7d49b09d7001c9c1c7ced0d2` + uncommitted CI-fix patch in a fresh clone ([ci-evidence/README.md](ci-evidence/README.md)).

**Provenance:** **[OV]** = orchestrator-verified 2026-12-15 at `443fec4` (root lint, typecheck, unit, integration, frontend 78 tests, build, smoke, restore-test PASS; Playwright iPhone profile 39/39; Chromium 38 passed + 1 flaky E2E-01 — superseded by [CI]). **[AR]** = agent-reported in a retained file, not re-run by orchestrator/this lane. **[MR]** = run/inspected by this documentation lane (commands in [EVIDENCE.md](EVIDENCE.md)). **[CI]** = 2026-12-15 CI-fix pass at `ac4b703`+patch in a fresh clone ([ci-evidence/README.md](ci-evidence/README.md)): frontend 81 tests, Chromium/Firefox/WebKit 40/40 each, ENT-05 injection 21/21, scans 0 findings, OpenAPI lint 0 errors. **Status vocabulary (gate verdicts):** PASS / FAIL / BLOCKED / NOT VERIFIED / NOT_APPLICABLE (reason). `IMPLEMENTED` below means code + named tests exist; it is not a gate PASS by itself. This file supersedes the 2026-12-14 matrix at commit `14ec6bd`: BD-01 is fixed, E2E-06/11/12 now exist as named tests in `tests/e2e/gaps.spec.ts`, PERF has [AR] measurements, and backup/CI/scans have [AR] Dec-14 evidence (freshness limits stated).

## F01–F20 (functional acceptance, §16)

Gate basis for every row: [OV] iPhone profile 39/39 + [OV] `test-integration` PASS at `443fec4`. BD-01 fix + test: [BACKEND_DEFECTS.md](BACKEND_DEFECTS.md).

| ID | Route | Code | Test(s) naming it | Evidence | Status |
|---|---|---|---|---|---|
| F01 | `/today` | `frontend/src/screens/Today.tsx`; `GET …/dashboard` | Playwright `F01 today shows due task and inbox count after reload`; `BD-01 dashboard Today bucket contains only tasks`; Go `TestSearchDashboardActivityPremium` | `docs/screenshots/today-*.png` | **PASS** [OV] (BD-01 recorded fixed) |
| F02 | `/inbox` + capture | `screens/Inbox.tsx`, `shell/CaptureDialog.tsx`; `POST …/inbox/{id}/convert` | Playwright `F02 inbox capture converts once to a task`; Go `TestInboxConvert`; Vitest capture+undo | `inbox-*.png` | **PASS** [OV] |
| F03 | `/tasks` | `screens/Tasks.tsx`; generic item handlers + `Apply` | Playwright `F03 tasks create, subtask, complete and reload`; Go lifecycle/recurrence/cycle suites ([testing.md](../testing.md)) | `tasks-*.png` | **PASS** [OV] |
| F04 | `/notes` | `screens/Notes.tsx`, `NoteEditor.tsx`; revisions handlers | Playwright `F04 notes autosave, pin and reload`; Go `TestNoteRevisionsAndRestore`; Vitest autosave-conflict | `notes-*.png` | **PASS** [OV] |
| F05 | `/projects` | `screens/Projects.tsx` | Playwright `F05 projects create, link task, progress, archive` | `projects-*.png` | **PASS** [OV] |
| F06 | Search `/search` | `screens/Search.tsx`; `GET …/search` | Playwright `F06 search finds a created task and respects type filter`; Go search suites | `search-*.png` | **PASS** [OV] (scale latency: PERF characterisation FAIL, §below) |
| F07 | `/settings` (+`/login`) | `screens/Settings.tsx`, `Login.tsx`; `GET/PATCH /me` | Playwright `F07 …` + sign-in journey; Go `TestMeProvisioningAndSettings`, `TestAuthRejections` | `settings-*.png` | **PASS** [OV] locally (hosted MFA: ENT-01 BLOCKED) |
| F08 | `/graph` | `screens/Graph.tsx`, `GraphCanvas.tsx`; `GET …/graph`, links | Playwright `F08 graph creates a typed link visible after reload`; Go `TestLinksBacklinksTagsGraph`; Vitest graph | `graph-*.png` | **PASS** [OV] |
| F09 | `/calendar` | `screens/CalendarScreen.tsx`; `GET …/calendar` | Playwright `F09 calendar creates timed and all-day events`; Go `TestCalendarRecurrenceDSTExceptionsIntegration`; Vitest calendar | `calendar-*.png` | **PASS** [OV] |
| F10 | `/journal` | `screens/Journal.tsx`; journal type + date unique index | Playwright `F10 journal creates an entry for today and reloads`; Vitest journal | `journal-*.png` | **PASS** [OV] |
| F11 | `/library/bookmarks` | `screens/Bookmarks.tsx`; bookmark validation | Playwright `F11 bookmarks save a URL and reload`; Vitest bookmarks | `library-bookmarks-*.png` | **PASS** [OV] |
| F12 | `/library/documents` | `screens/Documents.tsx`; `handlers_documents.go`, S3 storage | Playwright `F12 documents upload shows checksum and reloads`; Go `TestDocumentsLifecycleStorageWorkerIntegration`; Vitest documents | `library-documents-*.png` | **PASS** [OV] (blob throughput NOT MEASURED, PERF) |
| F13 | `/decisions` | `screens/Decisions.tsx`; decision type | Playwright `F13 decisions record alternatives rationale and outcome`; Vitest decisions | `decisions-*.png` | **PASS** [OV] |
| F14 | `/activity` | `screens/ActivityScreen.tsx`; `GET …/activity` | Playwright `F14 activity lists a created task after reload`; Go `TestActivityFiltersIntegration`; Vitest activity | `activity-*.png` | **PASS** [OV] |
| F15 | `/settings/offline` | `screens/OfflineSettings.tsx`, `offline/` engine; sync routes | Playwright `F15 offline settings opt-in and task persistence` + E2E-04/E2E-05; Vitest offline UI + engine | (no dedicated screenshot) | **PASS** (emulation) [OV]; real-device **BLOCKED** |
| F16 | `/habits` | `screens/Habits.tsx`; `handlers_habits.go` | Playwright `F16 habits log today done and streak survives reload`; Go habit suites; Vitest habits | `habits-*.png` | **PASS** [OV] |
| F17 | `/goals` | `screens/Goals.tsx`; goal-progress decoration | Playwright `F17 goals milestone completes progress after reload`; Go `TestGoalProgressIntegration`; Vitest goals | `goals-*.png` | **PASS** [OV] |
| F18 | `/expenses` | `screens/Expenses.tsx`; CSV handlers | Playwright `F18 expenses save exact amount and export CSV`; Go `TestExpensesCSVIntegration`; Vitest expenses | `expenses-*.png` | **PASS** [OV] |
| F19 | `/learning` | `screens/Learning.tsx` (+ sessions) | Playwright `F19 learning session totals survive reload`; Vitest learning | `learning-*.png` | **PASS** [OV] |
| F20 | `/analytics` | `screens/Analytics.tsx`, `AnalyticsChart.tsx`; `GET …/analytics` | Playwright `F20 analytics reflects created and completed task`; Go `TestAnalyticsIntegration`; Vitest analytics | `analytics-*.png` | **PASS** [OV] |

Supporting UX (sidebar/bottom bar, palette `Ctrl+K`, capture `C`, workspace switcher, sync bar, Trash `/trash`): `shell/AppShell.tsx`; axe Playwright spec + Vitest (automated checks only, not WCAG certification) [OV] within the iPhone-profile run.

## WP00–WP14 (work packages, §10)

| WP | Exit gate (short) | Status |
|---|---|---|
| WP00 | Repo/boundary discovery, native-first plan | **PASS** — `docs/architecture.md`, `docs/adr/ADR-BOUNDARY-001.md` [AR/MR inspection] |
| WP01 | Scaffold, env, CI shape, migrations, health | **PASS** — fresh-clone `npm run setup` exit 0 [CI] (temp DB port override only for the Windows-reserved 55432; see ci-evidence) |
| WP02 | Auth, isolation, settings, API foundations | **PASS** [OV] integration |
| WP03 | Shared item/link/tags/activity/search | **PASS** [OV] integration |
| WP04 | Tasks/inbox/quick capture/views | **PASS** [OV] |
| WP05 | Notes/editor/autosave/revisions/projects/backlinks | **PASS** [OV] |
| WP06 | Dashboard/nav/command search/responsive P0 | **PASS** [OV] (BD-01 fixed [AR]) |
| WP07 | Native graph/search; optional connector | **PASS** standalone [OV]; optional connector **BLOCKED/DEFERRED** (BND-05/06) |
| WP08 | Calendar/journal/decisions/bookmarks/timeline | **PASS** [OV] |
| WP09 | Private documents/library | **PASS** [OV] |
| WP10 | Installable PWA, offline queue, conflicts | **PASS** (emulation) [OV]; physical device **BLOCKED** |
| WP11 | Habits/goals/learning/expenses/analytics | **PASS** [OV] |
| WP12 | Security/performance/accessibility/observability | **BLOCKED** — PERF daily [AR] PASS; scans/SBOM regenerated fresh [CI] (0 findings); MFA/alert gaps (ENT-01/09) remain |
| WP13 | Backup/restore, export/import, packaging, runbooks | **PASS locally / NOT VERIFIED hosted** — restore-test [CI] PASS in fresh clone + rollback rehearsal [AR] Dec-14; hosted rollback NOT VERIFIED (B-13) |
| WP14 | Final regression, cross-device QA, acceptance | **BLOCKED** — local regression + cross-browser QA PASS [CI]; no live deployment, GitHub CI run pending orchestrator push (B-05) |

## E2E-01…E2E-14 (§17.2)

| ID | Playwright test (as written in tree) | Status |
|---|---|---|
| E2E-01 | `e2e.spec.ts` “E2E-01 owner day…” + “E2E-01b queued completion survives reload while sync is blocked” | **PASS** [CI] Chromium/Firefox/WebKit 40/40 (ac4b703 race fix + BD-01 test unmasked + E2E-01b portable IndexedDB capture) |
| E2E-02 | `e2e.spec.ts` “E2E-02 connected knowledge…” | **PASS** [OV] iPhone profile |
| E2E-03 | `e2e.spec.ts` mobile journey + `gaps.spec.ts` “E2E-03 320px viewport…” | **PASS** (emulation) [OV]; device BLOCKED |
| E2E-04 | `e2e.spec.ts` “E2E-04 offline queue replays once…” | **PASS** [OV] |
| E2E-05 | `e2e.spec.ts` “E2E-05 conflict…” | **PASS** [OV] |
| E2E-06 | `gaps.spec.ts` “E2E-06 access boundary: anon and cross-workspace attacks leak nothing” + Go denial suites | **PASS** [OV] (in-profile + integration) |
| E2E-07 | `e2e.spec.ts` “E2E-07 calendar recurrence…” | **PASS** [OV] |
| E2E-08 | `e2e.spec.ts` “E2E-08 document lifecycle…” | **PASS** [OV] |
| E2E-09 | `e2e.spec.ts` “E2E-09 recovery: delete/restore and export/import round trip” + [OV] `restore-test` | **PASS** [OV] |
| E2E-10 | `e2e.spec.ts` “E2E-10 P2 daily life aggregates are deterministic” | **PASS** [OV] |
| E2E-11 | `gaps.spec.ts` “E2E-11 resilience: duplicate delivery applies once and failed sync retries without loss” | **PASS** [CI]; full outage injection now ENT-05 PASS (`scripts/failure-injection.mjs`, 21/21) |
| E2E-12 | `gaps.spec.ts` “E2E-12 release: production build served, readiness/config healthy, migration rehearsal idempotent” | **PASS (fresh-clone part)** [CI] — fresh clone setup + in-profile parts pass; GitHub-CI run and hosted rollback still **NOT VERIFIED** (B-05/B-13) |
| E2E-13 | `e2e.spec.ts` “E2E-13 native journey records zero non-local requests” (= BND-01 browser evidence) | **PASS** [OV] |
| E2E-14 | No connector exists | **NOT_APPLICABLE** (reason: deferred connector) |

Browser matrix: Chromium **PASS 40/40** [CI]; Firefox **PASS 40/40** [CI]; WebKit **PASS 40/40** [CI] (all in Playwright Docker image v1.66.0-jammy, retained logs/summaries in [ci-evidence/](ci-evidence/README.md)); iPhone-emulation [OV] 39/39 (superseded by the 40-test suites); real iPhone **BLOCKED**.

## PERF-01…PERF-12 (§20.2) — all [AR]

Evidence: [PERFORMANCE_RESULTS.md](PERFORMANCE_RESULTS.md), [../performance.md](../performance.md), raw files in [perf-raw/](perf-raw/). Commands: `npm run test-performance-smoke`, `npm run test-performance`, `npm run test-soak`, `npm run test-bundle`.

| ID | Verdict | Headline (daily fixture unless noted) |
|---|---|---|
| PERF-01 | PASS | List p95 ≤25.8 ms; detail p95 ≤8.5 ms (budgets 200/500) |
| PERF-02 | PASS | Create p95 19.1 ms, p99 53.2 ms (300/750) |
| PERF-03 | PASS | Dashboard p95 55.6 ms (300) |
| PERF-04 | PASS | Search p95 165.1 ms, p99 221.1 ms (400/1000) — daily only |
| PERF-05 | PASS | Graph p95 39.9 ms, bounded (500) |
| PERF-06 | PASS | Mandatory 20-session/10-min: 11,521 req, 0 failures (<0.1%) |
| PERF-07 | PASS | Mobile lab median LCP 2,040 ms, CLS 0.0008 (median ≤2,500 ms, lab only) |
| PERF-08 | PASS | Warm nav p95 46 ms; capture feedback p95 127 ms (≤200) |
| PERF-09 | PASS | Initial JS gzip 169.8 KiB; critical JS+CSS 176.2 KiB (250/350) |
| PERF-10 | PASS | 30-min soak 34,126 req, 0 failures; API RSS max 17.6 MiB (384) |
| PERF-11 | PASS | 100 queued mutations replayed in 1,170 ms (≤30 s), idempotent |
| PERF-12 | PASS | Ready 2.75–2.80 s (≤10 s); shutdown ≤30 s |
| 50-VU (characterisation) | **FAIL latency / PASS correctness** | 0 failures; list p95 229–365 ms, search p95 1,273 ms — budgets missed, plainly ([../performance.md](../performance.md)) |
| Scale 100k (characterisation) | **FAIL latency / PASS correctness** | 0 failures, 100k items/250k edges; search p50 5,854 ms, dashboard p50 1,403 ms |
| Attachment throughput | **NOT MEASURED** | Metadata-only fixtures ([../performance.md](../performance.md)) |

## ENT-01…ENT-10 (§22.3)

| ID | Status | Basis |
|---|---|---|
| ENT-01 | **BLOCKED** | Owner-only/token/JWKS suites [OV]; MFA/recovery enablement is an un-done hosted owner action ([../enterprise-readiness.md](../enterprise-readiness.md)) |
| ENT-02 | **PASS** | [OV] integration (two-user/RLS/pooled-context suites named in [../testing.md](../testing.md)) |
| ENT-03 | **PASS** | [CI] integration+axe in fresh clone; scanners re-run 2026-12-15: govulncheck/Trivy/npm audit/gitleaks all 0 findings ([../sbom/](../sbom/), [ci-evidence/README.md](ci-evidence/README.md)) |
| ENT-04 | **PASS** | [OV]/[CI] integration (concurrency/idempotency/outbox suites) |
| ENT-05 | **PASS** | [CI] `scripts/failure-injection.mjs` 21/21: DB stop → readyz 503 + safe 500, storage stop → 502 `storage_unavailable`, recovery with no data loss ([ci-evidence/failure-injection.json](ci-evidence/failure-injection.json)) |
| ENT-06 | **PASS (fresh-clone) / NOT VERIFIED (hosted)** | [CI] fresh-clone setup + restore drill PASS; rollback rehearsal [AR] Dec-14 local only; hosted upgrade/rollback NOT VERIFIED (B-13) |
| ENT-07 | **PASS** (daily PERF + no-AI) with §PERF characterisation FAILs | [AR] PERF files; no-AI inventory [AR] [../technology-stack.md](../technology-stack.md) + [MR] grep (§4 final report) |
| ENT-08 | **PASS (emulated browsers) / BLOCKED (real device)** | [CI] Chromium/Firefox/WebKit 40/40 each in Playwright Docker image with retained reports; real iPhone BLOCKED (B-03); axe is automated checks, not WCAG certification |
| ENT-09 | **BLOCKED** (alert/attestation parts) | Scans/SBOMs fresh [CI] 0 findings; alert delivery defined-not-wired (B-09); no signed attestation (SBOM/digest substitute stated) |
| ENT-10 | **BLOCKED** | No authorised staging/production; local rehearsal [AR] only |

## BND-01…BND-06 (§5.1) — Memora boundary

| ID | Gate | Status |
|---|---|---|
| BND-01 | Standalone run, zero Memora traffic | **PASS** — E2E-13 [OV]/[CI]; [MR] grep `memora` → no matches; native graph/search/export shipped; fresh-checkout half now PASS [CI] (E2E-12 fresh-clone part). |
| BND-02 | Independent CI/images/migrations without Memora repo | **PASS** (inspection) / GitHub CI-run **NOT VERIFIED** pending push — Akashi-only remote/compose/Dockerfiles/migrations; every CI job run locally [CI], GitHub run awaits orchestrator push (B-05) |
| BND-03 | Connector failure handling | **NOT_APPLICABLE** — no connector exists |
| BND-04 | Opt-in/revoke/reauth/redaction, no traffic when disabled | **NOT_APPLICABLE** — no connector; no external traffic in the only (disabled) mode [OV E2E-13] |
| BND-05 | Real multi-app isolation vs authorised Memora | **BLOCKED** (optional profile) — no authorised instance/contract |
| BND-06 | Upgrade/replay with upstream down, independent release | **BLOCKED** (optional profile) — standalone independence evidenced by BND-01/02 + restore, not an upstream drill |

Upstream changes: none — Memora repo untouched ([../memora-integration.md](../memora-integration.md)); this closing pass edited only `docs/` in Akashi.

## Documentation (§15)

Required-file inventory + internal links: `npm run docs-check` exit 0 [CI] (temp clone and main). §15 files present including [ci-evidence/README.md](ci-evidence/README.md). OpenAPI lint: **PASS, 0 errors** (Spectral 6.17.1 pinned container, 146 style warnings retained) — [ci-evidence/openapi-spectral.json](ci-evidence/openapi-spectral.json). Screenshots present in `docs/screenshots/` [MR inspection].
