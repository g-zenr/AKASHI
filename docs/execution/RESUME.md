# Resume — Akashi (exact next steps)

State at handover: branch `main`, current code `81caf012444844bc84975241dcb85bc81a8fadf2` pushed to `main` (this docs-only update sits uncommitted on top of it; no code change). Orchestrator-verified on `81caf01` [OC]: lint/typecheck/Go unit (`test-unit`)/Go integration (`test-integration`)/build/test-bundle/docs-check exit 0, frontend **127 passed**, Playwright Chromium **48 passed + 1 skipped** and iPhone **47 passed + 2 skipped** — see [EVIDENCE.md](EVIDENCE.md) §[OC]. GitHub CI run **49442289906 concluded success on `81caf01`**; run 49435752741 succeeded on parent `a141ca5` [GH] (B-05 resolved). The project board squeeze bug in `a141ca5` is fixed in `81caf01`. One agent-run frontend failure in `login.test.tsx` did not recur in three reruns — possible flake, watch for recurrence. Earlier [S] session at `57cea0d`+patch (frontend 126, Chromium/iPhone 47+1 skipped each) produced `a141ca5`; earlier [CI] fresh-clone pass at `ac4b703`+patch (all suites incl. Firefox/WebKit 40/40, ENT-05, scans, OpenAPI lint) was **not** re-run on `81caf01`. Overall verdict remains PARTIAL/BLOCKED (no live deployment, no physical iPhone, MFA/backups/alerts and GitHub PVR still open). Read [BLOCKERS.md](BLOCKERS.md) before claiming COMPLETE. Never print or commit `.env` values. **This host:** the stack ran in the [S] session using the `AKASHI_DB_PORT` override (B-16 worked around); only free the default 55432 if you use the default port.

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

Browser matrix: [OC] on `81caf01` — Chromium 48 passed + 1 skipped, iPhone 47 passed + 2 skipped; [S] earlier — Chromium/iPhone each 47 passed + 1 skipped on this host via system Chrome (see playwright config win32 channel); [CI] earlier — Firefox/WebKit/Chromium each 40/40 in the Playwright Docker image (do not rely on the Windows host where Application Control blocks unsigned *bundled* browsers, [../testing.md](../testing.md)). E2E in a container on this host: `docker run --rm --network host -e AKASHI_BASE_URL=http://127.0.0.1:8080 -v <repo>:/work/repo -w /work/repo/tests/e2e mcr.microsoft.com/playwright:v1.66.0-jammy npx playwright test --project=<browser>` — `--network host` keeps the secure-context origin (service workers/offline reload need it).

## 4. Resolved: Chromium E2E-01 flake (B-01), fresh clone (B-04)

Both closed 2026-12-15 [CI]: E2E-01 was a test race (fixed in ac4b703) plus a stale `test.fail()` BD-01 test and a WebKit-incompatible route capture in E2E-01b (both fixed in the patch); fresh-clone setup + every CI job ran green in a temp clone outside OneDrive. Full record: [ci-evidence/README.md](ci-evidence/README.md). GitHub CI has since succeeded on the current code — run **49442289906 on `81caf01`** (pushed to `main`) and run 49435752741 on `a141ca5`, plus earlier runs at `225260e`/`0654fec` [GH] (B-05 resolved; CI uploads `playwright-report/` + `test-results/` on failure). The project board squeeze bug in `a141ca5` is fixed in `81caf01`.

## 5. Fresh-clone verification (repeatable)

```text
# stop this checkout's stack first so containers/ports are NOT reused concurrently
docker compose stop         # keeps volumes; never down -v against volumes you did not create
git clone <origin-url> <temp-dir>/akashi-fresh
cd <temp-dir>/akashi-fresh
npm run setup
npm run lint && npm run typecheck && npm run test-unit && npm run test-integration
npm --prefix frontend test && npm run build && npm run restore-test && npm run smoke && npm run docs-check
npm run failure-injection docs/execution/ci-evidence/failure-injection.json   # ENT-05
```

Record every exit code + test count in [EVIDENCE.md](EVIDENCE.md). Ports are fixed by AGENTS.md (PG 55432, GoTrue 59999, MinIO 59000/59001, API 8080, Vite 5173) — that is why the main stack must be stopped first. On this Windows host 55432 may be OS-reserved (B-16); on Linux/CI it is free.

## 6. Performance / scans refresh

```text
npm run test-performance-smoke
npm run test-performance
npm run test-soak
npm run test-bundle
```

Scanners: follow the pinned procedures in [../dependency-inventory.md](../dependency-inventory.md) (govulncheck, Trivy, npm audit, gitleaks, Syft); file reports under `docs/sbom/` (+ raw govulncheck stream under [ci-evidence/](ci-evidence/README.md)) and update [../enterprise-readiness.md](../enterprise-readiness.md). Gitleaks ignores are exact fingerprints in `.gitleaksignore` only — never add a `.gitleaks.toml` (it would replace the default ruleset) or a broad path/regex ignore. OpenAPI lint: `npx -y @stoplight/spectral-cli@6.17.1 lint docs/openapi.yaml --ruleset .spectral.yaml --fail-severity error` (pinned container per [ci-evidence/README.md](ci-evidence/README.md)). Plainly retain the 50-VU/scale results — do not relabel misses as PASS ([../performance.md](../performance.md)).

## 7. Deployment path (only with owner authorisation — B-02/B-08/B-10)

Follow [../deployment.md](../deployment.md) + [../release-checklist.md](../release-checklist.md) + [../runbooks/release-rollback.md](../runbooks/release-rollback.md): provider/domain/TLS, hosted DB/auth/private storage, `APP_ENV=production` fail-fast checks (https issuer/JWKS/URLs, DB `sslmode=require|verify-full`, no local auth proxy, non-wildcard CORS), MFA on, migrate-as-owner job, smoke, backup+off-host copy, rollback rehearsal on the real target. No account creation, spend, or public exposure without explicit owner approval.

## 8. Real iPhone (B-03)

On a physical iPhone against the deployed HTTPS origin, following [../mobile-pwa.md](../mobile-pwa.md): Add to Home Screen, sign in, offline capture → reload → reconnect replay, conflict surface, sign-out cache cleanup. Record device model, iOS and Safari versions. Emulation results do not substitute.

## 9. Optional Memora (B-07) — do not start without owner input

Needs a real authorised instance + published versioned contract; qualify BND-05/06 separately per [../memora-integration.md](../memora-integration.md). Until then: no connector, no Memora calls, standalone only.

## Incomplete-tasks index

B-17 enable GitHub private vulnerability reporting → B-02/B-08/B-10/B-09/B-03/B-13 hosted deployment, MFA, off-host backup, alerts, real iPhone, hosted rollback → B-07 Memora (optional). B-16 worked around via `AKASHI_DB_PORT` override [S]. Resolved 2026-12-15: B-05 (commit/push + GitHub CI run 49442289906 success on `81caf01`) [OC]/[GH]; B-01, B-04, B-06, B-11, B-14, B-15 [CI] (see [BLOCKERS.md](BLOCKERS.md)). Possible flake to watch (not a blocker): single agent-run `login.test.tsx` failure, absent in three reruns and in the [OC] 127/127 frontend run. Full detail: [BLOCKERS.md](BLOCKERS.md).
