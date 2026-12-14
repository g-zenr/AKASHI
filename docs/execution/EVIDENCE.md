# Evidence ledger — Akashi closing documentation pass

Provenance classes (used in [FINAL_ACCEPTANCE_REPORT.md](FINAL_ACCEPTANCE_REPORT.md)):

- **[OV]** Orchestrator-verified 2026-12-15 at commit `443fec452b23fee303f5139c96aa0f20177e1ff7`, handed to this documentation lane. This lane did not re-run those suites.
- **[AR]** Agent-reported in a retained in-repo file. Cited by path; not re-run by the orchestrator (for the items so marked) or by this lane.
- **[MR]** Run by this lane in this documentation pass. Exact commands below; no `.env` values were printed.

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

No per-suite exit codes, timestamps beyond the date, or retained Playwright report path were handed to this lane; none are invented here. The flaky E2E-01 trace/report retention is a required follow-up ([BLOCKERS.md](BLOCKERS.md) B-01).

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

Final documentation gate (recorded after the closing files were written; re-run at handover):

```text
npm run docs-check
  -> exit 0: "[docs-check] required files: 43 entries, 0 missing",
     "[docs-check] internal links checked in 44 files, 0 broken",
     "[docs-check] PASS" (observed in this pass after the closing files
     were written; mirrored in RELEASE_EVIDENCE_MANIFEST.json gates.docs_check)
```

No test suites (`test-unit`, `test-integration`, frontend tests, Playwright) were re-run by this lane: another agent owns `frontend/`, `backend/` and `tests/` concurrently, and re-running would contend for the same Compose containers/ports. Fresh-clone setup was **not** run in this pass (procedure and constraints in [RESUME.md](RESUME.md)); therefore it is NOT VERIFIED, not PASS.

## SHA-256 of retained evidence files

Computed with `sha256sum` in this pass and mirrored in [RELEASE_EVIDENCE_MANIFEST.json](RELEASE_EVIDENCE_MANIFEST.json). The manifest does not hash itself. Recompute any time with e.g. `sha256sum docs/performance.md docs/execution/PERFORMANCE_RESULTS.md docs/sbom/trivy-api-image.json`.
