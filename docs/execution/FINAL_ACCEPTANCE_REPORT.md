# Final acceptance report — Akashi

> **Owner summary first.** Verdict: **PARTIAL/BLOCKED overall — local functional PASS.** The app is implemented and now **fresh-clone verified**: on 2026-12-15 every CI job was re-run locally the way CI does (Linux containers, fresh clone outside OneDrive at `ac4b703` + fix patch): lint/typecheck, Go race tests, frontend 81 tests, integration, restore drill, Chromium/Firefox/WebKit E2E 40/40 each, ENT-05 failure injection 21/21, govulncheck/Trivy/npm-audit/gitleaks all 0 findings, SBOMs regenerated, OpenAPI lint 0 errors, `docs-check` exit 0 ([ci-evidence/README.md](ci-evidence/README.md)). There is still no live deployment, no hosted Supabase, no successful GitHub CI run yet (needs the orchestrator's push), and no physical-iPhone test. Nothing below claims those passed.
>
> What works today (evidence in §6): run `npm run setup`, then open <http://127.0.0.1:8080> and sign in with the owner account it creates in `.env` (never printed here). All 20 feature modules are implemented locally. **On this host right now** the main stack is stopped because Windows reserves port 55432 (B-16) — free it (elevated `netsh` or restart Docker Desktop), then `docker compose up -d`.
>
> What prevents a COMPLETE verdict: §11 blockers, in order — commit/push + GitHub CI confirmation (B-05); no authorised hosting target/TLS/DNS/credentials or cost approval (B-02); MFA, off-host backup and alert wiring are owner/provider actions (B-08/B-09/B-10); real-iPhone test (B-03). Resolved this pass: E2E-01 flake (B-01), fresh clone (B-04), Firefox/WebKit evidence (B-06), scan/SBOM freshness (B-11), OpenAPI lint (B-14), ENT-05 injection (B-15).

| Field | Value |
|---|---|
| Date of this report | 2026-12-15 |
| Branch | `main` (checked with `git branch --show-current` in this pass) |
| Tested commit | Base `ac4b703cdb5d0dbf7d49b09d7001c9c1c7ced0d2` (“Keep queued task changes visible after reload…”, 2026-12-15) **plus the uncommitted CI-fix patch** (backend unchanged by the patch). Earlier orchestrator verification was at `443fec452b23fee303f5139c96aa0f20177e1ff7`. |
| This report's own changes | Uncommitted working-tree changes (CI fixes + evidence + docs) on top of `ac4b703`; the orchestrator commits. [CI] PASSes below ran in a fresh clone of `ac4b703` with this patch applied. |
| Remote (inspected, not fetched) | `origin https://github.com/g-zenr/AKASHI.git` (fetch/push) — `git remote -v` run in this pass. Remote HEAD was **not** compared in this pass; no push claim is made. |
| Environment (orchestrator runs) | As reported by the orchestrator for 2026-12-15 at `443fec4`; not further specified to this lane. Performance-host details are in §8 / [performance.md](../performance.md). |

Provenance labels used everywhere below — **[OV]** orchestrator-verified 2026-12-15 at `443fec4`; **[AR]** agent-reported in a retained file; **[MR]** run by the closing-docs lane; **[CI]** run 2026-12-15 in the CI-fix pass at `ac4b703`+patch in a fresh clone with Linux containers (exact commands/exits in [ci-evidence/README.md](ci-evidence/README.md)). A PASS always cites one of these plus a file, command, or commit. Anything else is FAIL, BLOCKED, NOT VERIFIED, or NOT_APPLICABLE with a reason.

## 1. Verdicts (§15.1.1, §23)

| Scope | Verdict | Why (one line; evidence in §12 matrix) |
|---|---|---|
| Local functional | **PASS** (local scope only) | [CI] Fresh clone: lint/typecheck, Go race, frontend 81, integration, build-in-image, smoke, restore drill, E2E Chromium/Firefox/WebKit 40/40 each, ENT-05 injection, docs-check — all exit 0 ([ci-evidence/README.md](ci-evidence/README.md)). E2E-01 flake root-caused and fixed (ac4b703 race + BD-01 `test.fail()`/locator + E2E-01b WebKit capture). Live/GitHub/device scopes below excluded. |
| Enterprise-readiness | **PARTIAL/BLOCKED — provisional only** | §23 requires every mandatory gate to PASS. Scans/SBOM/OpenAPI/fresh-clone/ENT-05 now PASS [CI]; MFA, alert wiring, off-host backup, hosted deployment and the GitHub CI run remain owner/orchestrator actions. No unconditional enterprise-ready claim. |
| Integration (optional Memora profile) | **BLOCKED / DEFERRED** | No connector was built and no authorised Memora contract/instance was available (BND-05/06). This does not block standalone scope per §5.1. |
| Deployment / production live-verified | **BLOCKED** | No authorised target, TLS/DNS, hosted Supabase, or live smoke. Local production-like rehearsal is documented [AR] in [deployment.md](../deployment.md). |
| Real-device (physical iPhone) | **BLOCKED / NOT VERIFIED** | Only Chromium iPhone-sized emulation ran [OV]. Emulation is not a device (§17.2). |
| **Overall standalone** | **PARTIAL/BLOCKED** | Per §23, a failed or unverified mandatory gate prohibits COMPLETE for the affected scope; gates are not averaged. |

## 2. What was built; screenshots (§15.1.2)

One Go modular monolith (`backend/`), one React PWA (`frontend/`), PostgreSQL, private S3 bucket (MinIO locally), Supabase Auth/GoTrue locally — see [architecture.md](../architecture.md). All 20 modules F01–F20 are implemented as screens + API (matrix in §3; detail in [product-spec.md](../product-spec.md) and [TRACEABILITY.md](TRACEABILITY.md)). Usable immediately on the local stack after `npm run setup` (§5). No LLM/AI/embedding/model dependency — see §4.

Real screenshots from the running app with synthetic data are retained in `docs/screenshots/` (50 PNGs listed by the screenshot spec; [MR] directory inspected in this pass). Two examples:

![Today dashboard, desktop](../screenshots/today-desktop.png)

![Today dashboard, mobile](../screenshots/today-mobile.png)

More: [tasks-mobile.png](../screenshots/tasks-mobile.png), [graph-desktop.png](../screenshots/graph-desktop.png) (also embedded in the root README). Screenshot provenance is [AR]: generated by `tests/e2e/screenshots.spec.ts` per [testing.md](../testing.md); this lane did not regenerate them.

## 3. Module matrix F01–F20 (§15.1.3)

Verdict basis for every row: [OV] Playwright iPhone profile 39/39 at `443fec4` (includes the F-journeys) plus [OV] `test-integration` PASS. Per-module named tests are listed in [TRACEABILITY.md](TRACEABILITY.md). Limitations that survive a PASS are stated in the last column.

| ID | Module / route | Verdict | Limitations / notes |
|---|---|---|---|
| F01 | Today `/today` | PASS | BD-01 (non-task items in date buckets) is recorded fixed, with test, in [BACKEND_DEFECTS.md](BACKEND_DEFECTS.md). Chromium E2E-01 flake (§12) is not reclassified here. |
| F02 | Inbox `/inbox` | PASS | Convert targets are the server-accepted set only. |
| F03 | Tasks `/tasks` | PASS | Board reorder is keyboard/buttons (`Alt+Arrow`), no drag library ([technology-stack.md](../technology-stack.md)). |
| F04 | Notes `/notes` | PASS | Revisions capped at newest 100 per item ([architecture.md](../architecture.md)). |
| F05 | Projects `/projects` | PASS | Progress = completed ÷ total linked tasks ([user-guide.md](../user-guide.md)). |
| F06 | Search `/search` | PASS | Scale-fixture search latency misses budgets — §8, plainly. |
| F07 | Account/workspaces `/settings` | PASS | Owner-only provisioning; sign-up disabled. MFA enablement is a hosted-provider owner action (§11), not a local F07 failure. |
| F08 | Graph `/graph` | PASS | Bounded 200 nodes / 500 edges / depth 3. |
| F09 | Calendar `/calendar` | PASS | Recurrence expanded server-side; DST cases in integration suite ([testing.md](../testing.md)). |
| F10 | Journal `/journal` | PASS | One entry per workspace per local date. |
| F11 | Bookmarks `/library/bookmarks` | PASS | http(s) only; Akashi never fetches bookmark pages. |
| F12 | Documents `/library/documents` | PASS | 25 MiB allowlist; attachment disposition. Blob throughput not perf-measured (§8). |
| F13 | Decisions `/decisions` | PASS | Supersede creates a new linked decision; history not rewritten. |
| F14 | Timeline `/activity` | PASS | Activity stores metadata only, no content. |
| F15 | Offline/PWA `/settings/offline` | PASS (emulation) | Real-iPhone/Safari behaviour NOT VERIFIED — §1 real-device verdict. |
| F16 | Habits `/habits` | PASS | Skip neither breaks nor extends a streak. |
| F17 | Goals `/goals` | PASS | Progress from milestones when present, else stored value. |
| F18 | Expenses `/expenses` | PASS | Integer minor units; currencies never summed together. |
| F19 | Learning `/learning` | PASS | Session minutes are integers ≥ 0. |
| F20 | Analytics `/analytics` | PASS | `completionRate` null when nothing created in range. |

Standalone/BND summary (§5.1): native graph/search is mandatory and shipped; **no Memora connector exists** and Akashi makes no Memora calls ([memora-integration.md](../memora-integration.md)); the Memora repository was not modified in this work (statement in that file; this lane did not touch any other repository). BND-01/BND-02 verdicts and BND-03…06 are in §12.

## 4. Technology stack; no-AI proof (§15.1.4)

Exact pinned versions, licenses and rationale: [technology-stack.md](../technology-stack.md) (React 19.3.1, Vite 8.4.2, Go 1.27.5-built backend modules, PostgreSQL 17.12, GoTrue v2.199.0, Playwright 1.66.0, etc. — that file is the authority, not this summary). Deviations from the §5.2 baseline recorded there include: no React Hook Form/Zod runtime (server validation authoritative), no date/drag-drop library, `net/http` ServeMux instead of chi, hand-rolled stdlib S3 SigV4 client. Container base `node:22-alpine` floats within the 22 line (recorded in that file).

No-AI evidence:

- [AR] Inventory statement in [technology-stack.md](../technology-stack.md): no LLM/AI API/embedding/vector dependency in lockfiles/manifests/compose.
- [MR] In this pass: `grep -rni "memora" backend frontend/src compose.yaml .env.example` returned no matches (command in [EVIDENCE.md](EVIDENCE.md)) — supports “no Memora client in code/config”, not by itself a network proof.
- [OV] E2E-13 (native journey, zero non-local requests) passed inside the iPhone-profile run at `443fec4`.
- Isolated run with no AI credentials: the whole local stack has no AI service configured ([configuration.md](../configuration.md)); no separate “AI-egress blocked” run is claimed — NOT VERIFIED beyond the above.

## 5. Run it (§15.1.5) — no passwords in this report

Local (the only verified topology):

```text
npm run setup     # generates .env secrets if absent, starts stack, migrates, creates owner (idempotent)
npm run dev       # or: docker compose up --build (run `npm run migrate` first if hand-rolling, §BD-02)
open http://127.0.0.1:8080   (or Vite dev http://127.0.0.1:5173)
sign in with AKASHI_OWNER_EMAIL / AKASHI_OWNER_GOTRUE_PASSWORD from your local .env (sign-up disabled)
```

Exact procedures: [development.md](../development.md) (setup/debug), [user-guide.md](../user-guide.md) (daily use), [deployment.md](../deployment.md) (production shape, fail-fast config, image, migrations-on-deploy), [backup-restore.md](../backup-restore.md) (`npm run backup`, `npm run restore`, `npm run restore-test`), [operations.md](../operations.md). Authorised live URL: **none — no deployment exists**, so no URL is listed. Missing owner actions to create one are in §11.

## 6. Test results by suite (§15.1.6)

### 6.1 Orchestrator-verified at `443fec4`, 2026-12-15 [OV]

| Suite | Result as handed to this lane |
|---|---|
| Root lint (`npm run lint`) | PASS |
| Typecheck (`npm run typecheck` / frontend) | PASS |
| Go unit (`npm run test-unit`) | PASS |
| Go integration, real PostgreSQL/GoTrue/MinIO (`npm run test-integration`) | PASS |
| Frontend tests | PASS — 78 tests |
| Build | PASS |
| Smoke (`npm run smoke`) | PASS |
| Restore-test (`npm run restore-test`) | PASS |
| Playwright iPhone profile (emulation) | **39/39 PASS** |
| Playwright Chromium profile | 38 passed + **1 flaky — E2E-01 after reload** (superseded by §6.4 [CI] clean 40/40) |

Exit codes/counts beyond the above were not handed to this lane and are not invented here.

### 6.4 CI-fix pass at `ac4b703` + patch, fresh clone, 2026-12-15 [CI]

Full commands/exits: [ci-evidence/README.md](ci-evidence/README.md).

| Suite | Result |
|---|---|
| Frontend tests (node:22-bookworm, the CI-equivalent Linux env) | **81 passed** (was failing 1/81 on Linux: mock `Response(jsdomBlob)` vs Node 22 undici — fixed) |
| Go unit `-race`, `go vet`, eslint, typecheck | PASS exit 0 |
| Integration + smoke + restore drill (fresh clone) | PASS exit 0 (restore 35844 ms) |
| Playwright Chromium / Firefox / WebKit (Playwright Docker image) | **40/40 passed each, exit 0, 0 flaky** ([ci-evidence/e2e-summary.json](ci-evidence/e2e-summary.json)) |
| ENT-05 failure injection | **21/21 PASS** ([ci-evidence/failure-injection.json](ci-evidence/failure-injection.json)) |
| govulncheck / Trivy HIGH,CRITICAL / npm audit ×3 / gitleaks history / Syft SBOMs | **0 findings** each; SBOM components 12/112/847 in [../sbom/](../sbom/) |
| OpenAPI lint (Spectral pinned) | 0 errors, 146 style warnings ([ci-evidence/openapi-spectral.json](ci-evidence/openapi-spectral.json)) |
| `npm run docs-check` | exit 0 |

GitHub Actions run 49334367194's three failures are fixed at root cause (unit mock Blob; gitleaks exact fingerprints — no broad ignores, no `.gitleaks.toml`; E2E test defects + Playwright report artifact upload). The GitHub re-run itself awaits the orchestrator's push (B-05).

### 6.2 Agent-reported, not re-run by orchestrator or this lane [AR]

| Claim | Source file |
|---|---|
| Firefox and WebKit 39/39 in the Playwright Docker image | Superseded by [CI] §6.4 (40/40 each with retained reports) |
| PERF-01…12 daily-fixture results, 30-min soak, EXPLAIN before/after | [PERFORMANCE_RESULTS.md](PERFORMANCE_RESULTS.md), [performance.md](../performance.md), raw files in [perf-raw/](perf-raw/) |
| 50-VU and 100k-item scale latency misses | [performance.md](../performance.md) “Concurrency characterisation” — stated plainly in §8 |
| govulncheck 0 findings; Trivy image 0 findings; npm audit root/e2e clean, frontend 4 moderate (dev-only); gitleaks 1 synthetic false positive; Syft SBOMs generated — all 2026-12-14 | Superseded by fresh [CI] scans §6.4 (all zero, frontend moderates cleared by the `glob` override) |
| Production-like profile rehearsal + local rollback rehearsal (broken image → retag previous → healthy + smoke PASS), 2026-12-14 | [deployment.md](../deployment.md) |
| Measured restore drill 51,343 ms total on the then dataset; RPO ≤24 h by daily schedule | [backup-restore.md](../backup-restore.md) — separate from, and older than, the [OV] `restore-test` PASS above |
| Security review findings 1–12 addressed in commit `17add4f` | [REVIEW_SECURITY_1.md](REVIEW_SECURITY_1.md) (findings) + [docs/README.md](../README.md) and [TRACEABILITY.md](TRACEABILITY.md) (fix claim); this lane did not re-audit |

Mock vs integration vs browser vs device are kept separate in [testing.md](../testing.md): Vitest uses an in-memory contract mock; Go integration uses real PostgreSQL/GoTrue/MinIO; Playwright uses the real Compose stack; physical-device testing is §1 BLOCKED.

### 6.3 Run by this lane in this pass [MR]

- `npm run docs-check` **before** writing: exit 1 — 5 missing files (`EVIDENCE.md`, `BLOCKERS.md`, `FINAL_ACCEPTANCE_REPORT.md`, `RELEASE_EVIDENCE_MANIFEST.json`, `RESUME.md`) and 2 broken internal links (both to this report). After writing: see [EVIDENCE.md](EVIDENCE.md) for the final run recorded there.
- `git log --oneline -5`, `git rev-parse HEAD`, `git branch --show-current`, `git remote -v`, `git status --short`, `sha256sum` on evidence files, `grep -rni memora …` — commands and outputs summarised in [EVIDENCE.md](EVIDENCE.md). No test suites were re-run in this pass (another agent owns `frontend/`, `backend/`, `tests/`; re-running would also contend for the same containers/ports).

## 7. Security (§15.1.7)

- Findings history: [REVIEW_SECURITY_1.md](REVIEW_SECURITY_1.md) (12 findings, severities Medium → Low, at reviewed commit `95925c1`) → fixes recorded at `17add4f` ([docs/README.md](../README.md)). This lane did not re-perform the review; the claim is [AR] via those files plus [OV] integration PASS at `443fec4` (which includes RLS/denial/auth-rejection suites named in [testing.md](../testing.md)).
- Access-isolation proof [OV]: cross-workspace/RLS integration suites passed at `443fec4`; E2E-06 is now a named Playwright test in `tests/e2e/gaps.spec.ts` (see §12).
- Scans [CI, 2026-12-15, at `ac4b703`+patch]: govulncheck **0 findings** (raw stream [ci-evidence/govulncheck.json](ci-evidence/govulncheck.json), summary in [docs/sbom/](../sbom/)); Trivy **0 HIGH/CRITICAL** on `akashi-api:ci` (sha256:eae0b4da…); npm audit **0 at every severity** in root/frontend/e2e (glob override cleared the frontend moderates); gitleaks history **0 findings** with exact fingerprints only in `.gitleaksignore` (1 synthetic password + public commit-hash false positives in govulncheck advisory URLs, each verified line-by-line; no `.gitleaks.toml`, no broad ignores). This is one scanner set at one commit — re-run at each release.
- Residual risks (explicit, [AR] in [enterprise-readiness.md](../enterprise-readiness.md) / [security-threat-model.md](../security-threat-model.md)): owner MFA not yet enabled on a hosted auth project; bearer tokens live in browser storage so XSS controls carry the risk; alert delivery and availability measurement are not wired/measured; signed artifacts/attestations are not produced (SBOMs + digests are the substitute); multi-user invite/SAML/SCIM are non-goals.

## 8. Performance (§15.1.8) — [AR] in full

Full measurements, hardware, fixtures and EXPLAIN evidence: [performance.md](../performance.md); summary: [PERFORMANCE_RESULTS.md](PERFORMANCE_RESULTS.md); raw: [perf-raw/](perf-raw/). Headlines (§20.2 budgets, daily fixture, 20 VU): PERF-01 list p95 ≤25.8 ms / detail ≤8.5 ms; PERF-02 create p95 19.1 ms; PERF-03 dashboard p95 55.6 ms; PERF-04 search p95 165.1 ms; PERF-05 graph p95 39.9 ms; PERF-06 11,521 requests/10 min, 0 failures; PERF-07 median LCP 2,040 ms, CLS 0.0008; PERF-09 initial JS gzip 169.8 KiB; PERF-10 soak max API RSS 17.6 MiB; PERF-11 replay 1,170 ms; PERF-12 ready 2.75–2.80 s. Before/after on identical fixtures (RLS policy rewrite migration 00012, list/dashboard indexes, graph batching, gzip, dashboard preview caps) is tabled in [performance.md](../performance.md); there is no pre-WP12 product baseline beyond those recorded “baseline” runs.

**Plainly stated characterisation failures (not mandatory latency SLAs per §20.2, but real):** at 50 VU the daily fixture had 0 failures yet latency budgets were exceeded (list p95 229–365 ms, search p95 1,273 ms — pool queueing); at the 100,000-item scale fixture (250,000 edges) there were 0 failures yet search p50 was 5,854 ms and dashboard p50 1,403 ms for the fixture’s ultra-common terms. Correctness/isolation held (0 failures); latency did not. Attachment-blob throughput is NOT MEASURED (metadata-only fixtures). Absolute numbers are a Windows-laptop/Docker-Desktop host, per §20.1 deviation recording — not cloud timings.

## 9. Backup, restore, export/import (§15.1.9)

- [OV] `npm run restore-test` PASS at `443fec4`.
- [AR] Measured drill 2026-12-14 (`npm run restore-test`): backup 20,398 ms, restore 19,730 ms, total 51,343 ms; 14 app-table counts + `auth.users` matched the manifest; all 109 blob SHA-256 checksums matched ([backup-restore.md](../backup-restore.md)). RPO ≤24 h assumes the documented daily schedule is actually run; RTO ≤2 h is comfortably inside the measured drill for that dataset — re-measure after growth.
- Export/import round-trip is covered by the integration suite [OV] (`test-integration` PASS) and E2E-09 (§12); checksums are verified before import writes ([architecture.md](../architecture.md)).
- Backup schedule: procedure documented, **not executed as a schedule in this environment**; off-host copy is an owner action (§11) ([backup-restore.md](../backup-restore.md) says so explicitly).

## 10. Git (§15.1.10)

`git log --oneline` (run [MR] in this pass; newest first):

```text
ac4b703 Keep queued task changes visible after reload and queue them from Today and Projects
1742fac Add the final acceptance report, evidence, blockers and resume state
443fec4 Close test gaps, fix response compression and dark-mode contrast, lint the frontend in CI
f3112ae Speed up lists, search, dashboard and first load, with benchmark tooling and results
d3d64e3 Add encrypted backup and restore, metrics, CI and production packaging
48ecc3e Add product, user, developer and traceability documentation
14ec6bd Add real-stack browser tests and fix the screens they caught
17add4f Fix the security review findings in the API and schema
ee07796 Add offline sync, conflict handling and installable PWA
8d4c8c2 Add calendar, habits, private documents, analytics and export/import APIs
38a874f Add graph, calendar, journal, library, decision, P2 and analytics screens
f95ffc8 Record the first security review of the backend
95925c1 Add the Akashi Go API, database schema, auth and local stack
531ed66 Add the Akashi web app shell, tasks, notes, projects and search
533eb19 Add Akashi architecture contract, ADRs and execution ledger
```

Branch `main`; remote `origin` = Akashi only ([MR] `git remote -v`); `.gitmodules` absent ([MR] `ls` — no Memora submodule). Worktree was clean at the start of this pass ([MR] `git status --short` empty) and contains only this lane’s uncommitted `docs/` changes at handover. Push status and GitHub CI: **NOT VERIFIED** — this lane did not fetch or compare remote refs, and no CI run link/artifact was handed over (§11). Production resources changed: **none** (no deployment exists; no account/host was created by this lane).

## 11. Blockers, deferred scope, costs, owner actions (§15.1.11)

Full ledger with remediation attempts and impact: [BLOCKERS.md](BLOCKERS.md). Ordered by impact; exact owner actions (no action below requires reconstructing state — commands are in [RESUME.md](RESUME.md)):

1. **Commit, push, and link the GitHub CI run** (orchestrator): the three run-49334367194 failures are fixed and every job re-run green locally [CI] (§6.4); Sections 6.4/12 remain *local* proof until the pushed tree passes GitHub Actions. On failure the workflow now uploads the Playwright HTML/JSON report + traces.
2. **Authorise and provision hosting** (owner): choose provider/region, approve any cost, domain + TLS, database/auth/private-storage (hosted Supabase or the documented Compose production shape in [deployment.md](../deployment.md)); provide credentials through the provider’s secret store — never commit them. Then run the preflight/migration/smoke/rollback sequence in [deployment.md](../deployment.md).
3. **Enable owner MFA + recovery** on the hosted auth project (owner) before any internet exposure ([enterprise-readiness.md](../enterprise-readiness.md) gap 1).
4. **Off-host backups + key custody** (owner): copy encrypted backups to separate authorised storage, store `BACKUP_PASSPHRASE`/`BACKUP_KEY_HEX` outside the repo, schedule daily backup + prune, restore once from the off-host copy ([backup-restore.md](../backup-restore.md)).
5. **Wire metrics/alerts** (owner/dev): collector for `/metrics` plus the thresholds in [operations.md](../operations.md), backup-age alert first.
6. **Physical iPhone test** (owner, §[mobile-pwa.md](../mobile-pwa.md) checklist): install via Safari Add-to-Home-Screen on the deployed HTTPS origin (or LAN rehearsal), exercise offline capture/replay, conflict, logout cleanup; record device/iOS/browser versions.
7. **GitHub CI evidence** (orchestrator/owner): fresh-clone part DONE [CI] (§6.4); push/PR so `.github/workflows/ci.yml` actually runs on the fixed tree, and link the run. Also on this host: free port 55432 (B-16) and `docker compose up -d` to restore the main local stack.
8. **Re-run scans/SBOMs at each release commit** (dev): procedure refreshed [CI] (§6.4/§7) — keep doing it per release using [ci-evidence/README.md](ci-evidence/README.md) commands.
9. **Memora (optional, deferred)** (owner): only if wanted — provide a real authorised instance + published versioned contract; then qualify BND-05/06 separately. Absent that, leave the connector absent.
10. **Measure availability** over a real interval before any 99.5% claim; re-measure restore RTO after data growth.

Costs: no provider is selected and no cost commitment is recorded in this report (per plan §12/§22, provider limits/pricing/region remain an owner decision). Resource sizing actually measured for performance is in §8; production sizing guidance is in [capacity-and-slo.md](../capacity-and-slo.md) / [deployment.md](../deployment.md) (API 2 vCPU/512 MiB profile rehearsed [AR]).

Deferred scope (explicit, not silent): Memora connector (BND-05/06); hosted deployment; physical-device verification; SAML/SCIM/billing/HA/K8s (non-goals, [enterprise-readiness.md](../enterprise-readiness.md)); signed artifacts.

## 12. Signed-off gate matrix (§15.1.12, §23) — scoreless, no averaging

Verdict vocabulary: PASS / FAIL / BLOCKED / NOT VERIFIED / NOT_APPLICABLE (reason). “Commit” is `443fec4…` for every [OV] row. Evidence paths are relative to repo root. Impact states what the verdict prevents.

### 12.1 Features F01–F20

All PASS on [OV] evidence (iPhone profile 39/39 + integration PASS at `443fec4`), per-module limits in §3. Row-level code/test mapping: [TRACEABILITY.md](TRACEABILITY.md). Impact of the Chromium E2E-01 FAIL below is therefore recorded under E2E-01 / local-verdict, not silently spread over F rows that passed on the verified profile — and equally, F PASS does not erase E2E-01.

### 12.2 E2E-01…E2E-14 (§17.2)

| ID | Verdict | Evidence (command / file) | Impact |
|---|---|---|---|
| E2E-01 | **PASS** (all browsers) | [CI] Chromium/Firefox/WebKit 40/40, 0 flaky ([ci-evidence/e2e-summary.json](ci-evidence/e2e-summary.json)). ac4b703 fixed the reload race (wait for the complete response + two offline bugs); this pass fixed the stale `test.fail()` BD-01 test and E2E-01b's WebKit-incompatible route capture. Tests: `tests/e2e/e2e.spec.ts` E2E-01/E2E-01b/BD-01. | — (GitHub re-run pending push, B-05) |
| E2E-02 | PASS | [OV] iPhone profile includes it; `tests/e2e/e2e.spec.ts` | — |
| E2E-03 | PASS (emulation) | [OV] iPhone profile; `tests/e2e/gaps.spec.ts` 320px test | Real device remains BLOCKED (§1). |
| E2E-04 | PASS | [OV] iPhone profile; `tests/e2e/e2e.spec.ts` | — |
| E2E-05 | PASS | [OV] iPhone profile; `tests/e2e/e2e.spec.ts` | — |
| E2E-06 | PASS | [AR] named test now exists in `tests/e2e/gaps.spec.ts`; [OV] iPhone profile + integration denial suites PASS ([testing.md](../testing.md)) | — |
| E2E-07 | PASS | [OV] iPhone profile; `tests/e2e/e2e.spec.ts` | — |
| E2E-08 | PASS | [OV] iPhone profile; `tests/e2e/e2e.spec.ts` | — |
| E2E-09 | PASS | [OV] iPhone profile (export/import part) + [OV] `restore-test` PASS; `tests/e2e/e2e.spec.ts` | Hosted/off-host restore remains §11.4. |
| E2E-10 | PASS | [OV] iPhone profile; `tests/e2e/e2e.spec.ts` | — |
| E2E-11 | PASS | [CI] `tests/e2e/gaps.spec.ts` E2E-11 in all three 40/40 runs; full outage injection is ENT-05 PASS below (not conflated). | — |
| E2E-12 | **PASS (fresh-clone + in-profile) / NOT VERIFIED (GitHub run, hosted rollback)** | [CI] fresh-clone setup + production-build serving pass (§6.4); GitHub CI run pending push (B-05); hosted rollback NOT VERIFIED (B-13). Local rollback rehearsal [AR] in [deployment.md](../deployment.md). | Hosted parts block enterprise COMPLETE. |
| E2E-13 | PASS | [OV] iPhone profile; `tests/e2e/e2e.spec.ts` zero-non-local-requests test = BND-01 browser evidence | — |
| E2E-14 | NOT_APPLICABLE | No connector exists ([memora-integration.md](../memora-integration.md)) | Optional profile only. |

Browser matrix: Chromium **PASS 40/40** [CI]; Firefox **PASS 40/40** [CI]; WebKit **PASS 40/40** [CI] (Playwright Docker image, retained logs/summaries in [ci-evidence/](ci-evidence/README.md)); iPhone-emulation [OV] 39/39 at the older commit (superseded by the 40-test suites); real iPhone **BLOCKED** (B-03).

### 12.3 PERF-01…PERF-12 (§20.2) — all [AR]

| ID | Verdict | Evidence |
|---|---|---|
| PERF-01…PERF-12 | PASS (daily fixture, §8 headlines) | [PERFORMANCE_RESULTS.md](PERFORMANCE_RESULTS.md) + [performance.md](../performance.md) + raw JSON under [perf-raw/](perf-raw/) (e.g. `web.json`, `bundle.json`, `perf11-replay.json`, `perf12-startup.json`, `soak-result.json`) |
| 50-VU latency (characterisation) | FAIL (latency) / PASS (correctness) | [performance.md](../performance.md): 0 failures, budgets exceeded (list p95 229–365 ms, search p95 1,273 ms) |
| Scale 100k latency (characterisation) | FAIL (latency) / PASS (correctness) | [performance.md](../performance.md): 0 failures; search p50 5,854 ms, dashboard p50 1,403 ms |

Impact: mandatory PERF budgets pass on the daily reference fixture [AR]; growth beyond it is characterised, not SLA-qualified. PERF-07 is a lab measurement, not field CWV certification.

### 12.4 ENT-01…ENT-10 (§22.3)

| ID | Verdict | Evidence / reason |
|---|---|---|
| ENT-01 | **BLOCKED** | Token/iss/aud/exp/sig/JWKS-rotation + owner-only onboarding pass [OV] via integration suites ([testing.md](../testing.md)); MFA/recovery enablement is an un-done owner/provider action ([enterprise-readiness.md](../enterprise-readiness.md)). |
| ENT-02 | PASS | [OV] `test-integration` PASS (two-user/RLS denial suites named in [testing.md](../testing.md)). |
| ENT-03 | **PASS** | [CI] integration + axe-in-E2E in fresh clone; scanners re-run 2026-12-15 all 0 findings (§7). |
| ENT-04 | PASS | [OV] `test-integration` PASS (concurrency/idempotency/outbox suites named in [testing.md](../testing.md)). |
| ENT-05 | **PASS** | [CI] `scripts/failure-injection.mjs` 21/21 ([ci-evidence/failure-injection.json](ci-evidence/failure-injection.json)): DB stop → readyz 503 + safe 500, storage stop → 502 `storage_unavailable`, recovery with no data loss. |
| ENT-06 | **PASS (fresh-clone/restore) / NOT VERIFIED (hosted)** | [CI] fresh-clone setup + restore drill PASS; rollback rehearsal [AR] local ([deployment.md](../deployment.md)); hosted upgrade/rollback NOT VERIFIED (B-13). |
| ENT-07 | PASS (daily PERF + no-AI) with §12.3 characterisation FAILs | [AR] [PERFORMANCE_RESULTS.md](PERFORMANCE_RESULTS.md); no-AI inventory in [technology-stack.md](../technology-stack.md) + §4 [MR] grep. |
| ENT-08 | **PASS (emulated browsers) / BLOCKED (real device)** | [CI] Chromium/Firefox/WebKit 40/40 with retained reports; real iPhone BLOCKED (B-03). Screenshots retained (§2); axe is automated checks, not WCAG certification. |
| ENT-09 | **BLOCKED** (alert + attestation parts) | SBOMs/scans fresh [CI] 0 findings in [docs/sbom/](../sbom/); alert delivery defined-not-wired (B-09, [enterprise-readiness.md](../enterprise-readiness.md)); provenance = SBOMs/digests, no signed attestation. |
| ENT-10 | **BLOCKED** | No authorised staging/production target (§11.2); local production-like rehearsal [AR] in [deployment.md](../deployment.md) is the substitute, explicitly not a live verdict. |

### 12.5 BND-01…BND-06 (§5.1)

| ID | Verdict | Evidence |
|---|---|---|
| BND-01 | PASS | [OV]/[CI] E2E-13 in the 40/40 runs; [MR] grep → no Memora matches; native graph/search/export in §3; fresh-checkout part PASS [CI] (E2E-12). |
| BND-02 | PASS (inspection) / GitHub CI run NOT VERIFIED | Akashi-only remote/compose/Dockerfiles/migrations; every CI job run locally [CI]; GitHub run awaits the orchestrator's push (B-05). |
| BND-03 | NOT_APPLICABLE | No connector to fail (plan: document N/A for no-connector builds). |
| BND-04 | NOT_APPLICABLE | No connector; no external traffic in disabled (only) mode — E2E-13 [OV]. |
| BND-05 | BLOCKED (optional profile) | No authorised Memora instance/contract available; connector absent by design. |
| BND-06 | BLOCKED (optional profile) | Same; standalone release/restore independence is evidenced by BND-01/02 + §9, not by an upstream-down drill. |

No upstream changes: Memora repository untouched ([memora-integration.md](../memora-integration.md)); this lane edited only `docs/` in the Akashi repo.

### 12.6 Work packages WP00–WP14 and documentation (§10, §15)

WP00 PASS; WP01 PASS (fresh-clone setup exit 0 [CI]); WP02–WP06 PASS; WP07 PASS standalone / BLOCKED optional; WP08 PASS; WP09 PASS; WP10 PASS (emulation) with real-device BLOCKED; WP11 PASS; WP12 BLOCKED (MFA/alert gaps — scans now fresh [CI]); WP13 PASS locally (restore drill [CI]) / hosted NOT VERIFIED; WP14 BLOCKED (no live deployment; GitHub CI run pending push). Detail: [TRACEABILITY.md](TRACEABILITY.md). Machine-readable mirror: [EXECUTION_STATE.json](EXECUTION_STATE.json).

Documentation inventory (§15): `npm run docs-check` exit 0 [CI] (temp clone and main). OpenAPI lint **PASS: 0 errors** (Spectral 6.17.1 pinned, 146 style warnings retained; [ci-evidence/openapi-spectral.json](ci-evidence/openapi-spectral.json)). Screenshots exist (§2). This report is the §15.1 owner entry point.

---

*End of report. Supporting records: [EVIDENCE.md](EVIDENCE.md) · [BLOCKERS.md](BLOCKERS.md) · [TRACEABILITY.md](TRACEABILITY.md) · [RESUME.md](RESUME.md) · [RELEASE_EVIDENCE_MANIFEST.json](RELEASE_EVIDENCE_MANIFEST.json) · [EXECUTION_STATE.json](EXECUTION_STATE.json).*
