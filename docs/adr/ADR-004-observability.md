# ADR-004: Protected metrics endpoint and DB audit events

Status: accepted (2026-12-14)

## Decision

`GET /metrics` serves Prometheus text format from an in-process,
zero-dependency registry (`backend/internal/api/metrics.go`). Labels
are matched route patterns and status classes only. Authentication is
dual-mode: `METRICS_TOKEN` (header/bearer, constant-time compare) for
external scrapers, otherwise the owner JWT only. Security-relevant
lifecycle events are written to the existing `audit_events` table
(insert-only, own-rows RLS): export, import, document upload/download,
purge (pre-existing), provisioning (pre-existing), and denied metrics
access. Pre-authentication failures (no identity for RLS) go to
structured logs as `security.*` events instead.

## Alternatives

- OpenTelemetry/Prometheus client libraries: rejected for now — they
  would add dependencies and a collector contract the single-owner
  deployment does not yet have; hand-rolled exposition of the handful
  of series in 21.2 is smaller and testable.
- Unauthenticated `/metrics`: rejected — route/error/pool telemetry is
  operationally sensitive and the endpoint aggregates DB queries.
- Logging-only audit (no DB table): rejected — the table gives
  tamper-resistant (insert-only grant), queryable, backup-carried
  records distinct from the user-visible activity feed.

## Consequences

No new Go dependencies; outbox metrics are owner-RLS-scoped (token
scrapes omit them, documented). Audit growth is unbounded until an
owner-run retention purge is defined. Alerting thresholds are defined
in `docs/operations.md` but delivery depends on the future hosting
provider, not this code.
