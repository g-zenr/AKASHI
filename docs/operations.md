# Operations

Operator-facing behaviour of the running system: health, logs, metrics,
audit, alerting thresholds, and routine procedures. Incident steps live
in `docs/runbooks/`.

## Health and readiness

- `GET /healthz` — liveness only, no dependencies. Used by the Docker
  `HEALTHCHECK` (5 s interval).
- `GET /readyz` — readiness: PostgreSQL ping plus a schema-migrated
  check (`app_bump_change_seq` exists; protects against the BD-02
  failure mode). Result cached 2 s so unauthenticated polling cannot
  force a pool checkout per request. 503 body is `{"status":"not_ready"}`
  with no internal detail.

## Logs

Structured JSON via Go `slog` (`backend/internal/logging`): one
`request completed` line per request with request id (also returned as
`X-Request-Id`), method, matched route pattern, status, duration ms.
Security events are logged as `security.auth_failed`,
`security.not_provisioned`, `security.metrics_denied`, and
`auth proxy error` warnings. Log redaction (`logging.RedactAny`) strips
credentials/URLs from error values; note content, tokens, passwords and
file bytes are never logged by design. `LOG_LEVEL=debug` is rejected in
production by config validation.

Useful commands (run from the repo root; these only read state):

```sh
docker compose ps
docker compose logs -f api
npm run smoke
```

## Metrics

`GET /metrics` returns Prometheus text exposition (0.0.4). It is
protected (master plan 21.2): with `METRICS_TOKEN` set, scrapers send
`X-Metrics-Token` or `Authorization: Bearer <token>` (constant-time
compare); without it, only the owner JWT (`AKASHI_OWNER_EMAIL`) works
and other authenticated users receive 403 (the attempt is
audit-logged). Unauthenticated requests get 401. Labels are the matched
route pattern and a status class only — cardinality is bounded and no
workspace/item identifiers appear.

Series emitted (verified by unit + integration tests and smoke):

| Series | Meaning |
|---|---|
| `akashi_http_requests_total{route,status}` | Requests by route pattern and status class (`2xx`…) |
| `akashi_http_errors_total` | HTTP 5xx responses |
| `akashi_http_conflict_responses_total{route}` | HTTP 409 responses (optimistic-concurrency / idempotency conflicts) |
| `akashi_http_request_duration_seconds_sum{route}` / `_count` | Latency accumulation per route |
| `akashi_http_requests_in_flight` | Requests currently handled |
| `akashi_process_uptime_seconds` | Seconds since process start |
| `akashi_go_memstats_alloc_bytes` | Go heap allocated |
| `akashi_db_pool_total_conn`, `_idle_conn`, `_constructing_conn`, `_acquire_count_total` | pgxpool saturation signals |
| `akashi_outbox_pending{scope="owner_workspaces"}`, `akashi_outbox_oldest_pending_age_seconds` | Worker backlog (owner-JWT path only; RLS-scoped) |
| `akashi_backup_age_seconds` | Seconds since `BACKUP_DIR/.last-success` (omitted until first backup) |

Not emitted: storage-error counters (no storage-error classification in
the HTTP layer — storage failures surface as 502s in
`akashi_http_requests_total{status="5xx"}` per route), host/CPU metrics
(no node exporter in this stack), and any Memora connector series (no
connector exists in the native build). No metrics provider/collector is
configured in this environment; scrape manually or point Prometheus at
`/metrics` with a token. Alert delivery is therefore **not** set up —
thresholds below are the proposed triggers to wire to whatever alerting
the hosting target provides, not an implemented pipeline.

## Alert thresholds (proposed, from master plan 21.2)

| Signal | Threshold | Series/source |
|---|---|---|
| Readiness failure | `/readyz` non-200 for 5 min | health probe |
| Error rate | 5xx > 1% over 5 min (with meaningful traffic) | `akashi_http_errors_total` rate |
| Latency | p95 above target for 10 min | duration sum/count per route |
| Worker backlog | oldest outbox row > 5 min | `akashi_outbox_oldest_pending_age_seconds` |
| Backup freshness | last success > 26 h ago | `akashi_backup_age_seconds` |
| Capacity | DB/storage > 80% | host/provider metrics (not in `/metrics`) |

At single-owner volumes, percentage alerts need a minimum-traffic guard
to avoid noise; prefer absolute counts until volume is known.

## Audit events

`audit_events` is insert-only for the runtime role (no UPDATE/DELETE
grant; SELECT own rows only under RLS). Rows carry actor, workspace,
action, target id, result and timestamp — never content. Actions
written today:

| Action | When | Result |
|---|---|---|
| `user.provision` | First sign-in creates the owner user + default workspace | `ok` |
| `item.purge` | Permanent delete (inside the mutation transaction) | `ok` |
| `workspace.export` | Workspace zip export, before streaming | `ok` |
| `workspace.import` | Import completed | `ok` / `partial` (per-item errors present) |
| `document.upload` | Document multipart upload stored | `ok` |
| `document.download` | Document blob downloaded | `ok` |
| `metrics.access` | Non-owner JWT tries `/metrics` | `denied` |

Failed authentication before an identity exists cannot be RLS-inserted;
it is recorded as structured log events instead (`security.auth_failed`,
`security.not_provisioned`). Retention: audit rows are kept for the
life of the workspace inside the database (and therefore inside every
encrypted backup); there is no automatic purge job. If a retention
limit is ever required, delete by age with the owner database role in a
maintenance window and record it as an incident/runbook action — until
then, growth is one small row per listed event and is included in the
row-count verification of every restore drill.

User-visible `activity` is a separate table (content-free feed joined
to titles at read time); audit is the security record, activity is the
product feed.

## Routine operations

- Restart api only: `docker compose restart api` (volumes untouched).
- Migrate manually: `npm run migrate` (= compose `migrate up` as owner).
- Backup: `npm run backup`; drill: `npm run restore-test`
  (`docs/backup-restore.md`).
- Dependency updates: monthly cadence, bump via lockfiles, then run
  `npm run verify` plus the security scans in
  `docs/dependency-inventory.md`. Critical fixes are out-of-band.
- Single points of failure at this scale: the single PostgreSQL
  instance and the single API container. There is no HA; recovery is
  restore-from-backup (RTO measured in `docs/backup-restore.md`).
  Availability objective for an authorized deployment is 99.5%
  monthly (master plan 21.2) — not yet measured over a real interval,
  so no SLO claim is made.
