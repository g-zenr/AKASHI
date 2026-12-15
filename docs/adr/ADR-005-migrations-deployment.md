# ADR-005: Migrations gate the api start; production-like compose profile

Status: accepted (2026-12-14, closes BD-02)

## Decision

The one-shot `migrate` service (goose as `akashi_owner`, migrations
baked into the image) gates `api` startup in compose via
`depends_on: condition: service_completed_successfully`. The api
runtime role never runs DDL. `/readyz` additionally verifies a
migrated schema (`app_bump_change_seq` exists). Production hardening
is a layered compose override (`infrastructure/compose.production.yaml`):
read-only rootfs + tmpfs, `cap_drop: ALL`, `no-new-privileges`, and
2 vCPU / 512 MiB limits for the api.

## Alternatives

- Run migrations in-process at api startup: rejected — the runtime DSN
  is `akashi_app` (no DDL by design); giving the api the owner
  credentials widens the blast radius for the common case.
- Entrypoint wrapper script in the api image: same credential problem,
  plus hides migration failures inside the app container's lifecycle.
- Manual "remember to run migrate" runbook step: this is exactly what
  failed in BD-02 (schema version 11 code against an older schema,
  all writes 500).

## Consequences

`docker compose up -d --build api` can no longer serve traffic against
a behind-the-code schema: migrate either succeeds first or the api
does not start. On non-Compose hosts the same split applies (run the
image's `/migrate up` as a job with owner credentials, then start the
api). Rollback is normally image-only (retag previous + `--no-build` up),
and migrations stay additive so old code tolerates the newer schema
except where a migration adds values old code rejects. Migration 00013
adds task statuses `backlog` and `in_review` that an image predating it
rejects on update, so before starting that older image: stop the api,
run the reviewed conversion SQL in `docs/runbooks/release-rollback.md`
as `akashi_owner`, verify none remain, then retag and start. That
conversion is lossy (`backlog`/`in_review` become `todo`, not restored
on re-upgrade), and plain goose `down` remains forbidden against real
data.
