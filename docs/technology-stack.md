# Akashi technology stack

Versions below are the **pinned** versions in this tree: `frontend/package.json` + `frontend/package-lock.json` (lockfileVersion 3), `backend/go.mod` + `backend/go.sum`, `tests/e2e/package.json` + lockfile, `compose.yaml` image tags, and `infrastructure/*/Dockerfile` base images. Licenses were checked against the registries as recorded in the lockfiles (npm `license` fields) and, for Go modules, the `LICENSE` file in the resolved module cache; two npm packages were additionally spot-checked live with `npm view` during this documentation pass (`react@19.3.1`, `@supabase/auth-js@2.120.0` → both MIT). Container base `node:22-alpine` floats on the 22 minor line (not patch-pinned) — recorded honestly below.

## Runtime shape

One Go modular monolith (`backend/`), one React PWA (`frontend/`), PostgreSQL, a private S3 bucket (MinIO locally; any S3-compatible private bucket via `STORAGE_*` envs), and Supabase Auth GoTrue (real image locally). No Redis, no queue service, no AI dependency. Go serves `frontend/dist` when `STATIC_DIR` is set; locally Go reverse-proxies `/auth/v1/*` to GoTrue. See `docs/architecture.md`.

## Frontend (`frontend/package.json`, Node >=20)

Exact-pinned dependencies (no `^` ranges in the manifest):

| Package | Version | License | Role |
|---|---|---|---|
| react / react-dom | 19.3.1 | MIT | UI runtime |
| react-router-dom | 7.18.7 | MIT | Routing (lazy routes in `src/App.tsx`) |
| @tanstack/react-query | 5.108.7 | MIT | Server state (`src/api/hooks.ts`) |
| @dnd-kit/core / sortable / utilities | 6.3.1 / 10.0.0 / 3.2.2 | MIT | Task-board drag and drop (`src/components/TaskBoard.tsx`, lazy chunk) |
| @supabase/auth-js | 2.120.0 | MIT | Official GoTrue client (`src/auth/AuthContext.tsx`) |
| @tiptap/react, @tiptap/starter-kit, @tiptap/extension-link | 3.35.2 | MIT | Rich-text note editor (lazy per note); JSON stored in `data.content`, plain-text `body` projection |
| cytoscape | 3.35.1 | MIT | Graph canvas (`src/screens/GraphCanvas.tsx`), lazy |
| dexie | 4.4.7 | Apache-2.0 | IndexedDB offline cache + mutation queue (`src/offline/`) |
| lucide-react | 1.91.0 | ISC | Icons |
| recharts | 3.11.3 | MIT | Analytics charts with table equivalents |
| @fullcalendar/core, /react, /daygrid, /timegrid, /interaction | 6.1.22 | MIT | Calendar views (open-source plugins only) |

Dev/build tooling: vite 8.4.2 (MIT), vite-plugin-pwa 2.0.0 (MIT), tailwindcss 4.3.5 + @tailwindcss/vite 4.3.5 (MIT), typescript 6.0.3 (Apache-2.0), eslint 9.39.5 with jsx-a11y/react-hooks plugins, vitest 5.1.2 (MIT) + @testing-library/* + axe-core 4.14.1 (MPL-2.0) + fake-indexeddb 6.2.9 + jsdom 31.3.0. The `rollup` devDependency aliases `npm:@rollup/wasm-node@4.71.0` for Workbox service-worker generation only (Windows Application Control blocks the native Rollup binary on the dev host; the app itself bundles with Rolldown via Vite 8) — see `frontend/README.md`.

Notable absences (deliberate): no React Hook Form / Zod runtime validation in the shipped bundle (server validation in `backend/internal/registry` is authoritative; forms validate inputs and surface server `fields`), no date library (native `Intl` + `src/lib/dates.ts`). Board drag-and-drop uses @dnd-kit; the same moves are available by keyboard (`Alt+Arrow` on focused cards) and via card menus.

## Backend (`backend/go.mod`, `go 1.27`; built with Go 1.27.5)

| Module | Version | License | Role |
|---|---|---|---|
| github.com/jackc/pgx/v5 | v5.13.0 | MIT | PostgreSQL driver + pool (explicit SQL, no ORM) |
| github.com/golang-jwt/jwt/v5 | v5.4.0 | MIT | JWT parsing; signature/issuer/audience/expiry verified in `backend/internal/auth` against JWKS (RS256/ES256/EdDSA) |
| github.com/pressly/goose/v3 | v3.30.2 | MIT | Versioned SQL migrations (`backend/cmd/migrate`, `database/migrations/00001–00013`) |
| github.com/teambition/rrule-go | v1.8.2 | MIT | RRULE validation/expansion for recurring tasks/events |

Indirect dependencies are pinned in `go.sum` (pgpassfile, pgservicefile, puddle, interpolate, multierr, x/sync, x/text). Routing uses the standard `net/http` `ServeMux` (`backend/internal/api/server.go`) — no web framework. S3 access is a small hand-rolled SigV4 client (`backend/internal/storage/s3.go`, stdlib only). Logging is `log/slog` structured JSON with redaction (`backend/internal/logging`).

## Infrastructure (`compose.yaml`, Dockerfiles)

| Image | Tag / source | Notes |
|---|---|---|
| postgres | `postgres:17.12-alpine3.24` | Local DB on 127.0.0.1:55432; roles `akashi_owner` (migrations) / `akashi_app` (runtime) |
| GoTrue | `supabase/gotrue:v2.199.0` | Real auth server on 127.0.0.1:59999; RS256 JWKs via `GOTRUE_JWT_KEYS`; sign-up disabled |
| MinIO server | `RELEASE.2025-10-15T17-29-55Z` built from `github.com/minio/minio` source (`infrastructure/minio/Dockerfile`) | Official registry images were withdrawn in late 2025 (verified 2026-12-14 per Dockerfile comment); built image `akashi-minio:RELEASE.2025-10-15T17-29-55Z`, ports 59000/59001 |
| MinIO client | `RELEASE.2025-08-13T08-35-41Z` built from source | One-shot bucket creation (`minio-init`) |
| API | built from `infrastructure/api/Dockerfile` as `akashi-api:0.1.0` | `golang:1.27.5-alpine3.24` (Go build) + `node:22-alpine` (frontend build, minor-floating) + `alpine:3.22.1` runtime (non-root `akashi` user, healthcheck) |

MinIO itself is AGPL-3.0 upstream; it is used here as a local development storage substitute behind the S3 interface — production storage is any private S3 bucket, and no MinIO code is vendored into Akashi. This distinction is recorded so the AGPL does not silently become Akashi's license.

## Browser tests (`tests/e2e/package.json`)

`@playwright/test` 1.66.0 (Apache-2.0), `axe-core` 4.14.1 (MPL-2.0), `playwright`/`playwright-core` 1.66.0 (Apache-2.0). Projects: chromium (system Chrome on Windows), firefox, webkit, iphone-emulation. Browsers are installed with `npm run install-browsers` (`playwright install chromium firefox webkit`).

## Compatibility and upgrade procedure

1. Bump the exact version in `frontend/package.json` (or `backend/go.mod`), run `npm install` / `go mod tidy` to refresh the lockfile, and commit both together. Never commit a manifest change without its lockfile.
2. Re-run the affected suites: `npm test` + `npm run typecheck` + `npm run lint` (frontend), `npm run test-unit` (Go), `npm run test-integration` (DB/auth/storage), browser E2E for UI-affecting bumps. See [testing.md](testing.md) for exact commands.
3. For container base images, update the tag in `compose.yaml`/`Dockerfile`, rebuild (`docker compose build`), run migrations, and re-run integration + E2E smoke. Record the change in `CHANGELOG.md`.
4. Datasets/toolchains used to produce this table: Node v26.13.1 / npm 11.20.0 and Go 1.27.4 on the documentation host (Docker builds pin Go 1.27.5 / Node 22 — the frontend build stage does not patch-pin Node, so `node:22-alpine` resolutions can drift within the 22 line; tightening that pin is a build-hardening item, not verified here).

## No-AI inventory statement

No LLM, AI API, embedding model, vector database, or inference dependency appears in `frontend/package-lock.json`, `backend/go.mod`/`go.sum`, `compose.yaml`, or the Dockerfiles. A text search for `openai|anthropic|embedding|llm|ollama` across `backend/`, `frontend/src/`, and the manifests during this pass matched only test-mock identifiers (`installMockFetch`), not any AI service. (Full dependency-inventory/SBOM artifacts are owned by the qualification lane; this table is the human-readable inventory, not an SBOM.)
