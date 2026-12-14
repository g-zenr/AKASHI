# Dependency inventory

Exact versions in use, where they are pinned, and how they were
scanned (2026-12-14). Machine-readable SBOMs (CycloneDX, Syft 1.57.2)
are in `docs/sbom/`: `sbom-backend.cdx.json` (12 components),
`sbom-frontend.cdx.json` (112), `sbom-api-image.cdx.json` (847, includes
OS packages). Raw scan reports sit alongside them
(`govulncheck.json`, `trivy-api-image.json`, `npm-audit-*.json`,
`gitleaks.json`).

## Backend (Go) — `backend/go.mod` / `go.sum`

Go toolchain 1.27 (`go 1.27`; Docker/CI pin `golang:1.27.5-alpine3.24`
by digest). Direct dependencies:

| Module | Version | Purpose |
|---|---|---|
| `github.com/golang-jwt/jwt/v5` | v5.4.0 | JWT verification (JWKS) |
| `github.com/jackc/pgx/v5` | v5.13.0 | PostgreSQL driver + pool |
| `github.com/pressly/goose/v3` | v3.30.2 | Migrations |
| `github.com/teambition/rrule-go` | v1.8.2 | Recurrence rules |

Indirect: `pgpassfile`, `pgservicefile`, `puddle/v2`, `interpolate`,
`go.uber.org/multierr`, `golang.org/x/sync`, `golang.org/x/text` (versions
in `go.sum`). No AI/LLM, embedding, or analytics SDK anywhere. License
inventory is carried in the CycloneDX SBOM components.

## Frontend — `frontend/package.json` / `package-lock.json`

Runtime: React 19.3.1, react-router-dom 7.18.7, @tanstack/react-query
5.108.7, @supabase/auth-js 2.120.0, Tiptap 3.35.2 (core + link),
FullCalendar 6.1.22, Cytoscape 3.35.1, Recharts 3.11.3, Dexie 4.4.7,
lucide-react 1.91.0. Build/dev: Vite 8.4.2, TypeScript 6.0.3, ESLint
9.39.5, Tailwind via @tailwindcss/vite 4.3.5, vite-plugin-pwa 2.0.0,
Vitest 5.1.2, Testing Library 16.3.3/6.x. Root `package.json` has **no**
dependencies (scripts only). `tests/e2e` pins `@playwright/test` 1.66.0
and `axe-core` 4.14.1.

## Containers and tools (digest-pinned)

| Image | Tag | Digest (sha256:) | Verified |
|---|---|---|---|
| `golang:1.27.5-alpine3.24` | 1.27.5-alpine3.24 | `73ccbb50bd7aee45389a12248d61e76f144a841429551fd6208201b535b09868` | build, unit, govulncheck host |
| `node:22-alpine` | 22-alpine | `2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498` | frontend build, npm audit |
| `alpine:3.24.4` | 3.24.4 | `f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf` | api runtime (bumped from vulnerable 3.22.1) |
| `postgres:17.12-alpine3.24` | 17.12-alpine3.24 | (tag-pinned in compose) | database |
| `supabase/gotrue:v2.199.0` | v2.199.0 | (tag-pinned in compose) | auth |
| MinIO `RELEASE.2025-10-15T17-29-55Z`, mc `RELEASE.2025-08-13T08-35-41Z` | — | built from pinned upstream git tags | `infrastructure/minio/Dockerfile` (official images were withdrawn; see its header) |
| `aquasec/trivy:0.77.0` | latest at scan | `6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36` | image scans |
| `ghcr.io/gitleaks/gitleaks` v8.30.1 | latest at scan | `c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f` | history secret scan |
| `anchore/syft` 1.57.2 | latest at scan | `e97e20b6e6d1699c60296b66ab337941724f9bd06ac279d893eda89601fc4b2a` | SBOMs |
| `golang.org/x/vuln/cmd/govulncheck` | v1.11.0 | module-pinned in scan command | Go vuln scan |

CI actions are pinned to commit SHAs in `.github/workflows/ci.yml`
(checkout v7.0.1 `3d3c42e5…`, setup-go v7.1.0 `d8cbb804…`, setup-node
v7.2.0 `8fccf151…`, upload-artifact v7.0.2 `cf430e03…` — resolved via
the GitHub API on 2026-12-14).

## Scan status (2026-12-15)

See `docs/enterprise-readiness.md` for the full table. Summary:
govulncheck 0 findings; Trivy api-image 0 HIGH/CRITICAL; npm audit
0 at every severity in root/frontend/e2e (frontend moderates cleared
by the `glob` override); gitleaks history exit 0 with exact
fingerprints only in `.gitleaksignore` (synthetic test password +
public commit-hash false positives in govulncheck advisory URLs).

## Upgrade procedure

1. Bump one thing at a time in its lockfile (`go.mod`/`package-lock.json`),
   never hand-edit lockfiles.
2. For base images, look up the new digest
   (`docker buildx imagetools inspect <image>`) and update tag+digest
   together in the Dockerfile/compose/CI env.
3. Rebuild the api image, re-run Trivy + Syft, replace `docs/sbom/`.
4. Run `npm run lint`, `test-unit`, `test-integration`, `restore-test`,
   `smoke`; govulncheck + npm audit must show no new high/critical.
5. Record the change here (versions/digests) in the same commit.
