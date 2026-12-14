# Enterprise readiness

Mapping of master plan 21.1/21.2 requirements to evidence gathered
2026-12-14. "Enterprise-ready" here means a secure, operable,
documented private product — not enterprise SaaS certification. No
compliance certification (SOC 2, ISO 27001, PCI, …) is claimed.

## 21.1 Identity and security gates

| Requirement | Status | Evidence |
|---|---|---|
| Owner-only onboarding, no default password, signup closed | **Met** (local) | GoTrue `GOTRUE_DISABLE_SIGNUP=true`; API provisions only `AKASHI_OWNER_EMAIL`; signup-through-proxy test expects 422 |
| Issuer/audience/expiry/subject/signature/JWKS rotation validation | **Met** | auth verifier + tests (wrong iss/aud/sig, expired, anonymous, unverified email rejected); JWKS cache capped 1 h, rotated keys stop verifying |
| Session revocation / refresh rotation | **Met** (provider) | GoTrue refresh-token rotation enabled in compose; short 1 h JWT exp |
| MFA for owner | **Gap — owner action** | GoTrue supports TOTP; enabling it needs the hosted auth project settings. Required before production exposure (see threat model) |
| Bearer-token XSS/CSRF posture documented | **Met** | `docs/architecture.md` + threat model; CSP headers tested |
| Deny-by-default authorization on every route incl. graph/search/sync/export/files | **Met** | RLS + integration denial suites run this session (`npm run test-integration` pass) |
| Runtime cannot own tables / DDL / bypass RLS | **Met** | `akashi_app` role; config rejects owner/postgres DSNs for the API; migrator separate (BD-02) |
| CORS allowlist, TLS policy, security headers | **Met** (config) | Production validation fails fast on non-https/wildcard/plaintext DB; HSTS emitted on TLS connections |
| Rate limits on login-sensitive routes | **Met** | Password bucket burst 5/min, refresh burst 30/min separate (BD-03); GoTrue-side limits pinned |
| No stack traces/secrets in client errors or logs | **Met** | Sanitised problem responses with request ids; log redaction tests pass |
| ASVS-style self-assessment, no unresolved critical/high | **Met** | This file + threat model; scans below (all high/critical fixed) |
| SBOM + dependency/license inventory, pinned CI, secret hygiene | **Met** | `docs/sbom/` (3 CycloneDX SBOMs), `docs/dependency-inventory.md`, CI actions pinned to SHAs |

## 21.2 Reliability and operations

| Area | Status | Evidence |
|---|---|---|
| `/healthz` liveness, `/readyz` readiness (bounded, no sensitive output) | **Met** | `/readyz` also checks schema-migrated (BD-02); cached 2 s |
| Structured JSON logs, request ids, redaction, no debug in prod | **Met** | logging tests; prod config rejects debug |
| Metrics: rate/error/duration, DB pool, worker backlog, sync conflicts, backup age; protected endpoint | **Met** (in-app) | `/metrics` series listed in `docs/operations.md`; unit + integration tests. Collector/alert delivery is external (see gaps) |
| Audit events with actor/workspace/action/target/result, no payload | **Met** | `user.provision`, `item.purge`, `workspace.export/import`, `document.upload/download`, `metrics.access` denied; auth failures in structured logs. Retention defined in operations.md |
| Availability objective 99.5% | **Not yet measured** | No monitored interval exists yet; no claim made |
| RPO ≤ 24 h, RTO ≤ 2 h (reference dataset) | **Met** (measured) | Daily schedule procedure + drill: restore phase 19.7 s measured (`docs/backup-restore.md`) |
| Alerting triggers defined | **Defined, not wired** | Threshold table in operations.md; no provider configured in this environment |
| Resilience: timeouts, idempotency, bounded leases, no retry storms | **Met** (existing behaviour) | Request timeouts, outbox worker bounds, mutation receipts — covered by existing suites |
| Data lifecycle: export/import, trash/restore/purge, retention consequences | **Met** | Export/import integration tests; purge scrubs receipts; backup retention in backup-restore.md |
| Rotation drill, migration rehearsal, rollback runbook | **Met** (documented + rehearsed) | `docs/runbooks/credential-rotation.md`, rollback rehearsal in deployment.md; credential rotation itself is a documented procedure, not yet executed against hosted services |

## Scan summary (2026-12-15, raw reports in `docs/sbom/`)

| Scanner (pinned) | Target | Result |
|---|---|---|
| govulncheck v1.11.0 (`golang:1.27.5-alpine3.24@sha256:73ccbb50…`) | Go modules | Exit 0, **0 findings** (summary in `docs/sbom/govulncheck.json`; raw stream in `docs/execution/ci-evidence/govulncheck.json`) |
| Trivy 0.77.0 (`aquasec/trivy@sha256:6c905f47…`) | `akashi-api:ci` | **0 HIGH/CRITICAL** (exit-code gate). Earlier history: Alpine 3.22.1 base had 2 CRITICAL + 29 HIGH, fixed by the 3.24.4 base bump |
| npm audit (`node:22-alpine@sha256:2dcba0c1…`) | root, frontend, tests/e2e | **0 vulnerabilities at every severity in all three** (frontend moderates cleared by the `glob` override) |
| gitleaks v8.30.1 (`ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0…`) | full git history (15 commits) | Exit 0, **0 findings**. Exact fingerprints only in `.gitleaksignore` (synthetic test password + public commit-hash false positives in govulncheck advisory URLs, each verified); no `.gitleaks.toml`, no broad ignores |
| Syft 1.57.2 (`anchore/syft@sha256:e97e20b6…`) | backend, frontend, api image | CycloneDX SBOMs regenerated (12 / 112 / 847 components) |

No scanner findings were hidden with broad ignore rules; the only
ignores are exact, auditable gitleaks fingerprints listed in
`.gitleaksignore` with their justification.

## Unsupported enterprise features (explicit non-goals)

SAML/SCIM, billing, multi-region HA, Kubernetes deployment, and a
large-scale IAM service are **not** implemented (master plan 21
states they are not required). Initial onboarding is owner-only;
multi-user expansion would need invite flows on top of the existing
membership model. Signed release artifacts/attestations are **not**
produced (no registry/OIDC signing configured); SBOMs + image digests
+ CI provenance records are the substitute, recorded as a limitation.

## Remaining gaps before production exposure

1. Owner enables MFA on the hosted auth project; sets real TLS/DNS.
2. Wire `/metrics` into a collector + the alert thresholds in
   operations.md (backup-age alert at minimum).
3. Copy backups off-host to the chosen authorized storage and run one
   restore from there.
4. Measure availability over a real interval before any SLO claim.
