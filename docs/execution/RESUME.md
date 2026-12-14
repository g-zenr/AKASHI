# Resume — Akashi (exact next steps)

State at handover: branch `main`, tested commit `443fec452b23fee303f5139c96aa0f20177e1ff7` (orchestrator-verified 2026-12-15, see [FINAL_ACCEPTANCE_REPORT.md](FINAL_ACCEPTANCE_REPORT.md) §6.1), plus uncommitted `docs/` closing documents from this pass. Overall verdict PARTIAL/BLOCKED. Read [BLOCKERS.md](BLOCKERS.md) before claiming COMPLETE. Never print or commit `.env` values.

## 1. Re-establish state (any new session, 2 minutes)

```text
git status --short
git log -5 --oneline
git remote -v
npm run docs-check          # must exit 0 after the closing docs are present
```

## 2. Run the app locally

```text
npm run setup               # .env (0600, generated if absent), stack up, migrate, owner created
npm run dev                 # if setup already ran; streams API logs
open http://127.0.0.1:8080  # sign in with AKASHI_OWNER_EMAIL / password from your local .env
```

Trees/commands reference: [../development.md](../development.md), [../user-guide.md](../user-guide.md). If you hand-roll `docker compose up`, run `npm run migrate` first (BD-02 migration gate, [BACKEND_DEFECTS.md](BACKEND_DEFECTS.md)).

## 3. Full local verification sequence (same commands CI uses)

```text
npm run lint
npm run typecheck
npm run test-unit
npm run test-integration
npm --prefix frontend test
npm run build
npm run restore-test
npm run smoke
npm run docs-check
npm run test-e2e            # Playwright Chromium profile, real stack must be running
```

Browser matrix completion (B-06): run Firefox/WebKit in the Playwright Docker image / a Linux host, retain the report — do not rely on the Windows host where Application Control blocks the unsigned browsers ([../testing.md](../testing.md)).

## 4. Fix-first task: Chromium E2E-01 flake (B-01)

```text
npm run test-e2e            # reproduce; retain Playwright trace/report for the failing E2E-01 run
```

Record: exact failing step (“after reload”), trace path, rerun count, root cause, fix commit. Only a clean full Chromium run changes E2E-01 from FAIL.

## 5. Fresh-clone verification (B-04) — NOT YET RUN, do it in a temp dir

```text
# stop this checkout's stack first so containers/ports are NOT reused concurrently
docker compose down         # keeps volumes; never -v against volumes you did not create
git clone <origin-url> <temp-dir>/akashi-fresh   # or copy the committed tree (uncommitted docs excluded until committed)
cd <temp-dir>/akashi-fresh
npm run setup
npm run lint && npm run typecheck && npm run test-unit && npm run test-integration
npm --prefix frontend test && npm run build && npm run restore-test && npm run smoke && npm run docs-check
```

Record every exit code + test count in [EVIDENCE.md](EVIDENCE.md). Ports are fixed by AGENTS.md (PG 55432, GoTrue 59999, MinIO 59000/59001, API 8080, Vite 5173) — that is why the main stack must be stopped first.

## 6. Performance / scans refresh

```text
npm run test-performance-smoke
npm run test-performance
npm run test-soak
npm run test-bundle
```

Scanners: follow the pinned procedures in [../dependency-inventory.md](../dependency-inventory.md) (govulncheck, Trivy, npm audit, gitleaks, Syft); file raw reports under `docs/sbom/` and update [../enterprise-readiness.md](../enterprise-readiness.md). Plainly retain the 50-VU/scale results — do not relabel misses as PASS ([../performance.md](../performance.md)).

## 7. Deployment path (only with owner authorisation — B-02/B-08/B-10)

Follow [../deployment.md](../deployment.md) + [../release-checklist.md](../release-checklist.md) + [../runbooks/release-rollback.md](../runbooks/release-rollback.md): provider/domain/TLS, hosted DB/auth/private storage, `APP_ENV=production` fail-fast checks (https issuer/JWKS/URLs, DB `sslmode=require|verify-full`, no local auth proxy, non-wildcard CORS), MFA on, migrate-as-owner job, smoke, backup+off-host copy, rollback rehearsal on the real target. No account creation, spend, or public exposure without explicit owner approval.

## 8. Real iPhone (B-03)

On a physical iPhone against the deployed HTTPS origin, following [../mobile-pwa.md](../mobile-pwa.md): Add to Home Screen, sign in, offline capture → reload → reconnect replay, conflict surface, sign-out cache cleanup. Record device model, iOS and Safari versions. Emulation results do not substitute.

## 9. Optional Memora (B-07) — do not start without owner input

Needs a real authorised instance + published versioned contract; qualify BND-05/06 separately per [../memora-integration.md](../memora-integration.md). Until then: no connector, no Memora calls, standalone only.

## Incomplete-tasks index

B-01 E2E-01 flake → B-04 fresh clone → B-05 GitHub CI run → B-06 Firefox/WebKit retained reports → B-11 scan/SBOM refresh at release commit → B-02/B-08/B-10/B-09/B-03/B-13 hosted deployment, MFA, off-host backup, alerts, real iPhone, hosted rollback → B-07 Memora (optional). Full detail: [BLOCKERS.md](BLOCKERS.md).
