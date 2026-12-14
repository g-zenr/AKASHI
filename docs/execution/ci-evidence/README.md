# CI evidence — run 49334367194 fixes and verification gaps (2026-12-15)

Provenance: **[CI]** run locally in this session, exact commands and exit codes below.
Base commit `ac4b703` plus the uncommitted fix
patch in this working tree (backend unchanged by the patch). No `.env` values
were printed. GitHub Actions itself was **not** re-run (no push permitted);
the next push/PR by the orchestrator is the CI confirmation.

## Root causes fixed

| Job | Root cause | Fix |
|---|---|---|
| a) Unit `analyticsSettings.test.tsx:108` | Test mock built `new Response(jsdomBlob)`; Node 22 undici throws `object.stream is not a function` (jsdom Blob has no `.stream()`), surfaced as “Could not reach the server”. Passed only on Windows/Node 26. | `frontend/src/test/mockApi.ts`: exports mock returns a string body with `application/zip` content-type. Same assertion, same blob type downstream. |
| b) gitleaks | 71 non-suppressed findings: 1 synthetic test password (95925c1) + 70 public Go commit hashes in the committed raw `docs/sbom/govulncheck.json` matching `sourcegraph-access-token`. A custom `.gitleaks.toml` would replace all default rules (verified: scanner then finds nothing) — rejected. | `.gitleaksignore` with exact fingerprints only: 1 password fingerprint, 70 historical govulncheck fingerprints, 70 global fingerprints for the regenerated raw stream in this directory. Scratch-repo tests proved other commits/paths/secrets are still reported. |
| c) E2E Chromium | CI at 1742fac predates ac4b703 (E2E-01 race fix). Two further Linux-only defects found while reproducing at HEAD: (i) BD-01 test was `test.fail()` with a strict-mode-violating locator, so its dashboard assertion never ran and a pass would invert to unexpected-pass failure; (ii) E2E-01b captured mutationIds via `page.route` + `postDataJSON()`, which yields nothing in WebKit for service-worker-controlled pages. HTML report also never generated (`list` reporter only), so the uploaded artifact held traces only. | BD-01: removed `test.fail()`, exact `Entry` label, positive-control task so the section renders. E2E-01b: block sync with `context.setOffline`, read queued mutationId from IndexedDB. Reporter: `list` + `html` + `json` to `playwright-report/`; CI uploads `playwright-report` + `test-results` on failure (`if-no-files-found: ignore`). |

## Fresh-clone setup (gap 1)

Clone: `git clone <main repo> %USERPROFILE%/AppData/Local/Temp/opencode/akashi-ci-evid/repo`
outside OneDrive, fix patch applied. Main stack stopped first with
`docker compose stop` (exit 0, volumes preserved, never `down -v`).

| Command | Exit |
|---|---|
| `npm run setup` (1st attempt) | 1 — db bind `127.0.0.1:55432` EACCES: Windows excluded range 55399–55498 (`netsh interface ipv4 show excludedportrange`) contains the fixed port; deleting it needs elevation |
| `npm run setup` (2nd, temp-only `compose.override.yaml` mapping db→56432; internal `@db:5432` unaffected) | 0 — migrations to version 12, owner created, API healthy, `/readyz` 200 |

Temp-only adaptations (not in the repo): db host port 56432 in the temp
clone's `compose.override.yaml` + its `.env` DATABASE_URLs; restore-drill
project renamed to `akashi-restore-test-tmp4933` in the temp clone only
(the shared host already had main's drill volumes initialized with main's
passwords — collision reproduced as `password authentication failed for
user akashi_owner`); temp stack `PUBLIC_APP_URL`/`ALLOWED_ORIGINS` gained
`host.docker.internal:8080` for an early container attempt (later E2E used
`--network host` at 127.0.0.1 instead). CI/E2E on a fresh Linux runner needs
none of these.

## CI jobs run locally the way CI does

| Job | Commands (environment) | Exit / counts |
|---|---|---|
| lint | `npm ci`, `eslint .`, `tsc` typecheck (node:22-bookworm container, Linux volume copy); `go vet ./...` (pinned golang alpine) | all 0 |
| unit | `go test -race ./... -count=1` (golang:1.27.5-bookworm, gcc/cgo); `npm test` frontend (node:22-bookworm) | go: all packages ok; frontend: **15 files, 81 tests passed** |
| integration | `npm run test-integration`, `npm run smoke` (temp clone host scripts vs temp stack) | both 0; smoke PASS |
| restore | `npm run restore-test` (temp project rename, see above) | 0 — PASS in 35844 ms, counts matched |
| e2e | `npx playwright test --project=chromium\|firefox\|webkit` in `mcr.microsoft.com/playwright:v1.66.0-jammy` (`--network host`, `AKASHI_BASE_URL=http://127.0.0.1:8080`) | **40/40 passed each, exit 0** ([e2e-summary.json](e2e-summary.json), logs `e2e-{chromium,firefox,webkit}.log`) |
| security | govulncheck / npm audit / Trivy / Syft / gitleaks (pinned containers from `ci.yml`, see below) | all gates 0 |
| docs | `npm run docs-check` (temp clone, and main after docs update) | 0 |

## Gap 2 — ENT-05 failure injection

`node scripts/failure-injection.mjs` (also `npm run failure-injection`),
**21/21 PASS, exit 0** — evidence [failure-injection.json](failure-injection.json):
DB stop → `/readyz` 503 `not_ready`, `/healthz` 200, API 500 `internal_error`
with no leaked internals; DB restart → ready, probe task intact. MinIO stop →
`/readyz` stays 200 (DB-only probe, as documented), upload 502
`storage_unavailable`, no phantom document; MinIO restart → upload + download
byte-identical. Script always restarts db+minio in `finally`.

## Gap 3 — scans and SBOMs at current commit

| Scan | Command (pinned) | Result |
|---|---|---|
| govulncheck v1.11.0 | golang:1.27.5-alpine3.24 container, `-format json ./...` | exit 0, **0 findings**; raw stream [govulncheck.json](govulncheck.json) (212 objects, 13 modules); compact summary in `docs/sbom/govulncheck.json` |
| Trivy v0.77.0 | `image akashi-api:ci --severity HIGH,CRITICAL --exit-code 1` (image `sha256:eae0b4da…`, built from temp clone) | exit 0, **0 HIGH/CRITICAL**; report `docs/sbom/trivy-api-image.json` |
| npm audit | node:22-alpine container per directory, `--audit-level=high` | root/frontend/e2e all exit 0, **0 vulns at every severity** (frontend moderates gone via `glob` override); reports `docs/sbom/npm-audit-*.json` |
| gitleaks v8.30.1 | history scan `--log-opts=--all --redact` | exit 0, **0 findings** (15 commits); summary `docs/sbom/gitleaks.json` |
| Syft v1.57.2 SBOMs | backend dir / frontend dir / `akashi-api:ci` image | regenerated in `docs/sbom/`: backend 12, frontend 112, api-image 847 components |

## Gap 4 — OpenAPI lint

`@stoplight/spectral-cli@6.17.1` in the digest-pinned `node:22-alpine` image,
ruleset [`.spectral.yaml`](../../../.spectral.yaml) (`extends: spectral:oas`):
`lint docs/openapi.yaml --fail-severity error` → **exit 0, 0 errors,
146 warnings** ([openapi-spectral.json](openapi-spectral.json): operationId
48, operation-tags 48, operation-description 44, operation-success-response 5,
info-contact 1 — style warnings accepted, not hidden). The one error
(`oas3-schema` at the graph `root` parameter) was an unquoted comma inside a
flow-mapping description creating spurious properties; fixed by quoting it
(and the same latent issue in the workspace `archived` field).

## Gap 5 — Firefox/WebKit

Covered by the E2E rows above: 40/40 in each browser in the Playwright
Docker image, summaries in [e2e-summary.json](e2e-summary.json) with per-browser
logs alongside. This replaces the earlier agent-reported Firefox/WebKit claim
with retained artifacts. WebKit is not a physical iPhone (still BLOCKED).

## Cleanup and main-stack restart

Temp containers (`repo-*`, drill `akashi-restore-test-tmp4933-*`), temp
volumes (`repo_*`, `akashi-ci-work`, drill volumes), the `akashi-api:ci`
image, and the temp clone directory were removed (only artifacts created
for this verification). Main stack restart was attempted twice
(`docker compose up -d`): blocked by the same Windows excluded port range —
`listen tcp4 127.0.0.1:55432: bind: An attempt was made to access a socket
in a way forbidden by its access permissions` (EACCES verified
independently; release needs elevation or a Docker/WSL restart, neither
done here to avoid stopping unrelated stacks). Main containers exist in
Created state, volumes untouched. Recovery: free 55432 (elevated
`netsh interface ipv4 delete excludedportrange protocol=tcp startport=55399
numberofports=100`, or restart Docker Desktop), then `docker compose up -d`.

## Still unverified

GitHub Actions re-run (needs orchestrator push), live deployment/hosted
Supabase, physical iPhone, owner MFA/off-host backup/alert wiring, Memora
optional profile, 50-VU/scale latency characterisation (unchanged from
[../../performance.md](../../performance.md)).
