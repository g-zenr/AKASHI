# Deployment

## Topology

Local/development (the only topology verified end-to-end here) is one
Compose project (`compose.yaml`): PostgreSQL 17, GoTrue (Supabase Auth)
v2.199.0, MinIO (built from pinned upstream source, see
`infrastructure/minio/Dockerfile`), and the Go API container, which
also serves the built frontend (`STATIC_DIR=/frontend-dist`) and
reverse-proxies `/auth/v1/*` to GoTrue in local mode. Ports are bound
to `127.0.0.1` only: PostgreSQL 55432, GoTrue 59999, MinIO 59000/59001,
API 8080 (fixed by `AGENTS.md`). The Vite dev server (5173) is only for
frontend development; it is not needed in the container deployment.

Production shape (master plan section 12/22): static PWA + one small
Go API container + PostgreSQL + private S3 storage behind HTTPS, or
the same Compose stack with `APP_ENV=production`. No production target
was deployed to in this work: there is no authorized host, DNS, or TLS
endpoint in this environment, and creating one is an owner gate. The
production-like rehearsal below is the verified substitute.

## Production configuration fails fast

With `APP_ENV=production` the API refuses to start unless: auth issuer,
JWKS URL and public app URL are `https://`, `DATABASE_URL` sets
`sslmode=require|verify-full`, `LOCAL_AUTH_PROXY=false`, CORS origins
are an explicit non-wildcard list, and `LOG_LEVEL` is not `debug`
(`backend/internal/config/config.go`). A hosted deployment therefore
needs: a TLS terminator (or platform TLS) in front of the API, the
GoTrue/Supabase auth project callbacks set to the public origin, and
the database reachable only over TLS from the API.

## Image

`infrastructure/api/Dockerfile` is multi-stage:

- frontend: `node:22-alpine` pinned by digest, `npm ci` from the
  committed lockfile, `vite build` only;
- backend: `golang:1.27.5-alpine3.24` pinned by digest,
  `CGO_ENABLED=0 go build -trimpath`;
- runtime: `alpine:3.24.4` pinned by digest + build-time
  `apk upgrade` to the latest patches of that pinned release series,
  non-root user `akashi` (uid 10001), `HEALTHCHECK` on `/healthz`.

Run `docker build -f infrastructure/api/Dockerfile -t akashi-api:0.1.0 .`
to build. The current local image ID at rehearsal time was
`74a6eecd8f57` (43.7 MB). Trivy scan of this image: **0 vulnerabilities
at every severity** (after the base bump documented in
`docs/enterprise-readiness.md`); raw report in `docs/sbom/`.

## Production-like profile (rehearsed)

`infrastructure/compose.production.yaml` layers on the base file:

```sh
docker compose -f compose.yaml -f infrastructure/compose.production.yaml up -d --build
```

It sets for `api` (and `migrate`): read-only root filesystem with a
64 MiB `/tmp` tmpfs (export/import spool to temp files — raise the
tmpfs size for very large workspaces), `cap_drop: ALL`,
`no-new-privileges:true`, and resource limits **2 vCPU / 512 MiB**
(128 MiB reservation). MinIO gets 1 vCPU / 512 MiB. Verified locally
2026-12-14 by deploying with `--no-build` and inspecting the running
container: `ReadonlyRootfs=true Memory=536870912 NanoCpus=2000000000
CapDrop=[ALL]`, user `akashi`, and `npm run smoke` passing against it.
Note export spooling needs the tmpfs; the smoke task path does not
exercise large exports.

## Migrations on deploy (BD-02)

Deploys never run schema changes from the app runtime role. Compose
gates `api` on the one-shot `migrate` service
(`condition: service_completed_successfully`); `migrate` runs goose as
`akashi_owner` against `/migrations` baked into the image. A routine
`docker compose up -d --build` therefore migrates first, then starts
the API. Verified live: `akashi-migrate-1` exited 0
(`goose: no migrations to run. current version: 11`) before `api`
started. `/readyz` additionally reports 503 while the schema is behind
the code. Migrations must stay additive/forward-compatible; rollback
never runs destructive down-migrations against production data (see
runbook).

On a hosted platform without Compose, run the same image with
entrypoint `/migrate up` (and `MIGRATION_DATABASE_URL` for the owner
role) as a separate pre-deploy job, then start `/akashi-api` only
after it exits 0.

## Rollback (rehearsed locally 2026-12-14)

Procedure (taught in `docs/runbooks/release-rollback.md`):

1. Keep the previous image tagged (e.g. `akashi-api:prev-good`).
2. Deploy the new image; watch `/healthz` + `/readyz` and run smoke.
3. On failure: retag previous → `akashi-api:0.1.0`, then
   `docker compose up -d --no-build api` (the migrate gate re-runs;
   additive migrations stay in place and remain compatible).

Rehearsal performed: tagged the good image `akashi-api:prev-good`
(image `74a6eecd8f57`), built and deployed a deliberately broken
variant as `akashi-api:0.1.0` (entrypoint exits 1). The api container
went to `Restarting (1)` and `/healthz` stopped answering. Rollback
(retag + `up -d --no-build api`) restored a healthy api on the first
health check and `npm run smoke` passed. Production-profile limits
were also verified in the same session (see above).

## What is not verified

No hosted deployment, TLS endpoint, DNS, or managed provider
(Supabase/Cloudflare) was configured or tested — no authorized target
exists in this environment. Hosting selection (provider limits,
region, backup retention, sleep behaviour, egress) remains an owner
decision gate per master plan section 12. Until then, production
readiness claims rest on the local production-profile rehearsal.
