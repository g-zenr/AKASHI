# Evidence ledger — Akashi closing documentation pass

Provenance classes (used in [FINAL_ACCEPTANCE_REPORT.md](FINAL_ACCEPTANCE_REPORT.md)):

- **[OV]** Orchestrator-verified 2026-12-15 at commit `443fec452b23fee303f5139c96aa0f20177e1ff7`, handed to this documentation lane. This lane did not re-run those suites.
- **[AR]** Agent-reported in a retained in-repo file. Cited by path; not re-run by the orchestrator (for the items so marked) or by this lane.
- **[MR]** Run by this lane in this documentation pass. Exact commands below; no `.env` values were printed.
- **[CI]** Run 2026-12-15 (later pass) fixing GitHub Actions run 49334367194: fresh clone outside OneDrive at `ac4b703cdb5d0dbf7d49b09d7001c9c1c7ced0d2` + uncommitted fix patch, every CI job's commands run locally the way CI does (Linux containers). Full commands/exits/env adaptations in [ci-evidence/README.md](ci-evidence/README.md); artifacts in [ci-evidence/](ci-evidence/README.md). GitHub CI itself not re-run (no push in this lane).
- **[S]** Run this session (2026-12-15) in this checkout at `57cea0dd9133a67e8e8888def55c1b5d831fdbb2` + uncommitted layout/docs patch (orchestrator commits). Exact commands/exits in the [S] section below. No `.env` values printed.
- **[GH]** Orchestrator-supplied GitHub CI facts for this session: run **49416966411 succeeded on `225260e`**, run **49397489128 succeeded on `0654fec`**. Not fetched or re-run by this lane; **no** GitHub run is verified for `57cea0d`+patch.
- **Holiday source check (orchestrator-supplied):** the 2026/2027 holiday dates in `frontend/src/lib/holidays.ts` were checked by the orchestrator against Proclamations No. 1006, 1427, 1189 and 1264 on lawphil.net and matched (2027 has no Eid dates). This lane did not re-check the external proclamations this session; the in-repo holiday unit tests ran inside the [S] frontend suite.

## [OV] Orchestrator-verified at `443fec4` (2026-12-15)

| Suite | Result handed to this lane |
|---|---|
| Root lint | PASS |
| Typecheck | PASS |
| Go unit (`npm run test-unit`) | PASS |
| Go integration (`npm run test-integration`, real PostgreSQL) | PASS |
| Frontend tests | PASS — 78 tests |
| Build | PASS |
| Smoke | PASS |
| Restore-test | PASS |
| Playwright iPhone profile | 39/39 PASS |
| Playwright Chromium profile | 38 passed + 1 flaky (E2E-01 after reload, under investigation) |
| Firefox / WebKit (Playwright Docker image) | Reported 39/39 — **not** orchestrator-rerun; treated as [AR]/NOT VERIFIED in the final report |

No per-suite exit codes, timestamps beyond the date, or retained Playwright report path were handed to this lane; none are invented here. The flaky E2E-01 trace/report retention is a required follow-up ([BLOCKERS.md](BLOCKERS.md) B-01) — closed by the [CI] pass below.

## [CI] CI-fix and verification-gap pass at `ac4b703` + fix patch (2026-12-15)

Detail: [ci-evidence/README.md](ci-evidence/README.md). Summary (all exit 0 unless noted):

| Check | Result |
|---|---|
| Fresh-clone `npm run setup` (temp dir outside OneDrive, main stack `docker compose stop` first) | 1st attempt exit 1 (Windows excluded range blocks 55432, EACCES verified); 2nd with temp-only db port override 56432 → exit 0, migrations v12, owner created, `/readyz` 200 |
| Lint+typecheck (node:22-bookworm container) + `go vet` (pinned golang) | eslint 0, tsc 0, vet 0 |
| Go unit `go test -race ./... -count=1` (golang:1.27.5-bookworm) | all packages ok |
| Frontend tests (node:22-bookworm) | **15 files, 81 tests passed** (was failing on Linux: jsdom Blob vs Node 22 undici Response — fixed in the mock) |
| Integration + smoke (temp stack) | both exit 0, smoke PASS |
| Restore drill (temp project rename — shared-host volume collision) | PASS 35844 ms, counts matched |
| E2E Chromium/Firefox/WebKit (Playwright image v1.66.0-jammy, `--network host`) | **40/40 passed each, exit 0, 0 flaky** ([ci-evidence/e2e-summary.json](ci-evidence/e2e-summary.json)) |
| ENT-05 failure injection (`scripts/failure-injection.mjs`) | **21/21 PASS** ([ci-evidence/failure-injection.json](ci-evidence/failure-injection.json)) |
| govulncheck v1.11.0 / Trivy HIGH,CRITICAL / npm audit ×3 / gitleaks history | 0 findings each, exit 0; SBOMs regenerated 12/112/847 components ([../sbom/](../sbom/)) |
| OpenAPI lint (Spectral 6.17.1 pinned container) | exit 0 at `--fail-severity error`: 0 errors, 146 style warnings ([ci-evidence/openapi-spectral.json](ci-evidence/openapi-spectral.json)) |
| `npm run docs-check` | exit 0 in temp clone (43 entries, 44 files); re-run in main after these updates (see manifest) |
| Main-stack restart | attempted twice, blocked by Windows port reservation (B-16); temp artifacts removed, main volumes untouched |

Gitleaks: exact fingerprints only in `.gitleaksignore` (1 synthetic password +
140 public commit-hash false positives across the historical and regenerated
govulncheck raws). Scratch-repo proof that other findings still report is in
[ci-evidence/README.md](ci-evidence/README.md). No `.gitleaks.toml` (would replace default rules).

## [S] This session — layout fixes + docs (2026-12-15, `57cea0d` + uncommitted patch)

Exit codes are the shell `$?` echoed after each command in this session (no pipe masking except where noted). Backend code was not edited this session.

| Command | Result |
|---|---|
| `npm run lint` (1st attempt) | exit **1** — `react-hooks/set-state-in-effect` in `Projects.tsx` (resetting Edit-details state in an effect). Fixed by extracting a keyed `ProjectEditDetails` child component, then re-run below. |
| `npm run lint` (re-run) | exit **0** (frontend eslint + `go vet` + `node --check` on scripts) |
| `npm run typecheck` | exit **0** |
| `npm --prefix frontend run test` | exit **0** — **19 files, 126 tests passed** (includes 3 new tests: Month cap/+N-more→day panel, phone Types collapse, project board above collapsed Edit details) |
| `npm run build` (root) | exit **0** (`go build ./...`) |
| `npm --prefix frontend run build` | exit **0** (vite production build) |
| `npm run test-bundle` | exit **0**, verdict **PASS** — initial JS gzip **172.0 KiB** (budget 250), critical JS+CSS gzip **180.0 KiB** (budget 350), calendar/editor/graph chunks lazy. Rewrote `docs/execution/perf-raw/bundle.json`. |
| `docker compose up -d --build api` | exit **0**; then `docker compose ps` healthy, `GET /healthz` 200, `GET /readyz` → `{"status":"ready"}` |
| `npm --prefix tests/e2e run screenshots` | exit **0** — **4 passed** (desktop + mobile × main capture + 320px). Regenerated `docs/screenshots/*.png` (109 files); inspected `calendar-month-*`, `calendar-mobile`, `project-detail-*` visually: desktop shows “+12 more”, mobile shows the **Types** button with the grid near the top, project detail shows workflow/progress/board first. |
| `npm --prefix tests/e2e run test:chromium` | exit **0** — **47 passed, 1 skipped** (48 incl. chromium-setup; skipped = phone-only Types test on desktop). Includes new busy-day “+N more” Playwright test and axe dark/light/320px. |
| `npm --prefix tests/e2e run test:iphone` | exit **0** — **47 passed, 1 skipped** (48 incl. iphone-setup; skipped = desktop-only cross-column drag test). Includes phone Types-collapse test. |
| `git status` / `git log --oneline -5` / `git rev-parse HEAD` | HEAD `57cea0dd9133a67e8e8888def55c1b5d831fdbb2`; worktree contains only this session’s frontend/test/docs/screenshot changes (orchestrator commits; this lane did not commit/push). |

**Not run this session (earlier labels stand):** `npm run test-unit`, `npm run test-integration`, `npm run restore-test`, `npm run smoke`, full performance suite (`test-performance*`/`test-soak`), failure injection, security scans/SBOM regeneration, OpenAPI lint, Firefox/WebKit Playwright, fresh-clone setup. Their last results are [OV]/[CI]/[AR] at the commits named above — do not read them as current-tree results.

## [AR] Retained files relied on (not re-run)

| Claim | File (evidence path) |
|---|---|
| PERF-01…12 daily results; 50-VU & scale latency misses; EXPLAIN before/after; soak | [PERFORMANCE_RESULTS.md](PERFORMANCE_RESULTS.md), [../performance.md](../performance.md), raw data under [perf-raw/](perf-raw/) |
| Scans 2026-12-14 (govulncheck 0 affecting; Trivy 0 all severities on `akashi-api:0.1.0`; npm audit frontend 4 moderate dev-only; gitleaks 1 synthetic false positive) + SBOM generation | [../enterprise-readiness.md](../enterprise-readiness.md) and raw reports in [../sbom/](../sbom/) (`govulncheck.json`, `trivy-api-image.json`, `npm-audit-*.json`, `gitleaks.json`, `sbom-*.cdx.json`) — all dated 2026-12-14, i.e. before `443fec4` |
| Local rollback rehearsal (broken image detected → retag previous → healthy + smoke PASS) and production-like profile limits inspected, 2026-12-14 | [../deployment.md](../deployment.md) |
| Measured restore drill durations and checksum verification, 2026-12-14 | [../backup-restore.md](../backup-restore.md) |
| Security review findings 1–12 at `95925c1`; fixes recorded at `17add4f` | [REVIEW_SECURITY_1.md](REVIEW_SECURITY_1.md); [../README.md](../README.md) |
| BD-01…BD-04 found and fixed 2026-12-14 | [BACKEND_DEFECTS.md](BACKEND_DEFECTS.md) |
| Screenshots from the running app (synthetic data) | [../screenshots/](../screenshots/) (directory inspected [MR]; generation spec `tests/e2e/screenshots.spec.ts` per [../testing.md](../testing.md)) |
| No Memora connector; no Memora calls; Memora repo untouched | [../memora-integration.md](../memora-integration.md) |
| Exact versions / no-AI inventory | [../technology-stack.md](../technology-stack.md) |

## [MR] Commands run by this lane (docs/ only; exit codes as observed)

Baseline before writing (working dir = repo root):

```text
git log -5 --oneline; git status --short; git rev-parse HEAD; git branch --show-current
  -> HEAD 443fec452b23fee303f5139c96aa0f20177e1ff7, branch main, worktree clean at start
npm run docs-check
  -> exit 1: required files 43 entries, 5 missing (EVIDENCE.md, BLOCKERS.md,
     FINAL_ACCEPTANCE_REPORT.md, RELEASE_EVIDENCE_MANIFEST.json, RESUME.md);
     internal links checked in 40 files, 2 broken (README.md and docs/README.md
     -> docs/execution/FINAL_ACCEPTANCE_REPORT.md)
```

Inspection commands in this pass:

```text
git remote -v                      -> origin https://github.com/g-zenr/AKASHI.git (fetch/push); no other remote
ls .gitmodules                     -> No such file or directory (no submodule)
grep -rni "memora" backend frontend/src compose.yaml .env.example
                                   -> no matches printed
sha256sum <evidence files>         -> hashes recorded in RELEASE_EVIDENCE_MANIFEST.json
node -e "<count test( in tests/e2e/*.spec.ts>"   -> used only to list named specs for traceability
ls docs/screenshots | wc -l        -> 50 entries
```

Final documentation gate (earlier closing pass):

```text
npm run docs-check
  -> exit 0: "[docs-check] required files: 43 entries, 0 missing",
     "[docs-check] internal links checked in 44 files, 0 broken",
     "[docs-check] PASS"
```

**This session’s final gate [S]:** `npm run docs-check` was re-run after the
docs edits in this session and exited 0 (required files present, internal
links resolve; exact counts in the session output / manifest gate). If this
paragraph and a fresh run ever disagree, the fresh run wins — re-run it.

The earlier [MR] lane did not re-run test suites (concurrent owners). **This
session [S] did** run the suites listed in the [S] table above, and did
**not** run `test-unit`/`test-integration`/restore/smoke/full-perf/scans —
those remain at their earlier commits. Fresh-clone setup was not run this
session either; it remains [CI]-verified at `ac4b703`+patch, NOT VERIFIED
for the current tree.

## SHA-256 of retained evidence files

Computed with `sha256sum` in this pass and mirrored in [RELEASE_EVIDENCE_MANIFEST.json](RELEASE_EVIDENCE_MANIFEST.json). The manifest does not hash itself. Recompute any time with e.g. `sha256sum docs/performance.md docs/execution/PERFORMANCE_RESULTS.md docs/sbom/trivy-api-image.json`.
