# Runbook: incident response

Severity guide for this single-owner system: **S1** = data inaccessible
or login impossible; **S2** = major feature broken (writes 500, uploads
failing); **S3** = degraded (slow, alerts firing, one feature off).
S1/S2: stop, preserve evidence, follow the matching section below.

## First five minutes (any incident)

1. Snapshot state before changing anything:
   `docker compose ps`, `docker compose logs --no-color api > /tmp/api-incident.log`
   (use a path outside the repo; logs are redacted by design).
2. Check health: `curl -s http://127.0.0.1:8080/healthz` and `/readyz`.
   healthz OK + readyz 503 points at database/schema; both down points
   at the api container/process.
3. Check metrics (owner token or `METRICS_TOKEN`):
   `curl -H "X-Metrics-Token: $METRICS_TOKEN" http://127.0.0.1:8080/metrics`
   — look at 5xx rate, conflicts, pool saturation, outbox age, backup age.
4. If a deploy just happened, roll back first
   (`docs/runbooks/release-rollback.md`), investigate after.

## API down / crash-looping

`docker compose ps` + `docker compose logs api`. Common causes:
schema behind code (migrate gate should prevent this; `/readyz` shows
503 with reason class only), JWKS unreachable at startup (api fails
fast — check auth service health), bad production config (fail-fast
validation — the error names the variable). Fix config, then
`docker compose up -d api` (migrate gate re-runs first).

## Database down or readyz 503

Check `docker compose ps db` and `docker compose logs db`. Do not
delete or reinitialise the volume. If the data directory is corrupt,
restore from the newest verified backup into the isolated drill
project first (`docs/runbooks/restore-drill.md`), then promote.
Never run `docker compose down -v` on the live project during an
incident.

## Auth broken (login fails for everyone)

Check GoTrue health (`http://127.0.0.1:59999/health`), then owner login
directly against GoTrue, then through the api proxy. Distinguish:
proxy 429s on password grants = login limiter (burst 5/min/IP; refresh
grants have their own bucket since BD-03); 401s everywhere after a key
rotation = JWKS/signing-key mismatch (see credential-rotation.md);
403 `not_provisioned` = `AKASHI_OWNER_EMAIL` changed/missing.

## Storage failures (documents 502)

`storage_unavailable` means S3 config incomplete or MinIO down.
Check minio health (`http://127.0.0.1:59000/minio/health/live`), bucket
exists (`minio-init` completed), and the four `STORAGE_*` vars are all
set. Blob-delete failures queue to the outbox; watch
`akashi_outbox_oldest_pending_age_seconds` — a growing backlog with a
healthy MinIO usually means credential drift.

## Suspected credential leak

Rotate first (runbook: credential-rotation.md), then investigate.
Relevant evidence: `security.*` log lines, `audit_events` (export /
import / download / purge actions), gitleaks scan of history.
Assume anything that was in `.env` is compromised; backups encrypted
under a leaked passphrase must be re-encrypted under a new key
(restore + re-backup, then securely delete old plaintext-adjacent
copies per owner policy).

## After the incident

Record: timeline, root cause, data-loss window (last `.last-success`
before the incident bounds it), actions taken, and any doc/runbook
changes needed. If data was restored, state the measured RPO/RTO
against the 24 h / 2 h objectives.
