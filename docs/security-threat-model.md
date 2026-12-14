# Security threat model

Self-assessment against master plan sections 8 and 21.1 (OWASP ASVS
was used as the control checklist structure; no certification is
claimed). Evidence references are to tests and scans actually run on
2026-12-14; see `docs/enterprise-readiness.md` for the gate matrix and
`docs/sbom/` for raw scan reports.

## Assets and trust boundaries

Assets: owner credentials and sessions (GoTrue), workspace contents
(items, notes, documents), document blobs, audit trail, backups.

Boundaries:

1. **Browser ↔ API** — bearer JWT in browser storage (no cookies, so
   no CSRF surface; XSS is the carrying risk, contained by CSP
   `script-src 'self'`, no raw HTML rendering, safe download
   dispositions). Tokens are short-lived (GoTrue `GOTRUE_JWT_EXP=3600`)
   with refresh rotation enabled in compose.
2. **API ↔ PostgreSQL** — runtime role `akashi_app` (not owner, no
   `BYPASSRLS`, no DDL), transaction-local `app.user_id/subject/issuer`
   settings, forced RLS on every workspace table, composite scoped
   FKs. Migrations use the separate `akashi_owner` role.
3. **API ↔ object storage** — private bucket, SigV4, keys derived
   deterministically from workspace+item ids; downloads are
   authorized server-side per request and streamed (never public URLs).
4. **CI/CD and dependencies** — pinned actions/containers, least
   privilege (`contents: read`), no deployment secrets in CI.
5. **Backups** — encrypted at rest (AES-256-GCM), keys held outside
   the repo; manifest integrity by SHA-256.

## Threats and controls

| Threat | Controls (implemented) | Evidence |
|---|---|---|
| Cross-workspace access / IDOR | RLS forced + membership policies; foreign ids are 404; composite FKs | integration suites (`TestCrossWorkspaceDenialEveryRoute`, RLS/negative tests) |
| Auth bypass (forged/expired/wrong-aud tokens, anonymous, unverified email, signup) | JWKS RS256 verification of signature/iss/aud/exp/sub/role claims; signup disabled; only `AKASHI_OWNER_EMAIL` provisioned | auth unit + security integration tests; signup-closed test in flows suite |
| Brute-force login | GoTrue rate limits pinned in compose + proxy limiter: password grants burst 5/min/IP separate from refresh grants burst 30/min (BD-03), computed `Retry-After` | `TestTokenRateLimitSeparatesRefreshGrant` |
| SQL injection | Parameterised pgx queries throughout; dynamic SQL only from fixed templates with bound args | code review + integration suites |
| XSS from notes/links/metadata | React text rendering (no raw HTML), CSP `default-src 'self'`, `frame-ancestors 'none'`, nosniff | header tests (`TestSecurityHeadersAndCORS`); frontend axe suite (other lane) |
| CSRF | Bearer-token architecture (no ambient cookie auth); strict CORS allowlist (no wildcard in prod, config-enforced) | config validation tests |
| Upload abuse / malicious files | 25 MiB cap, extension allowlist + content sniffing, text-file validation, SHA-256 stored, `attachment` disposition, private bucket | document integration tests (invalid type/size, unauthorized fetch) |
| Path traversal | Sanitised filenames, deterministic object keys, zip-entry validation on import (names, sizes, bomb ratios) | export/import integration tests |
| SSRF / open redirect | No arbitrary URL fetching anywhere (bookmarks store URLs only); no redirects from user input | code inspection; no outbound fetch paths in backend |
| Sync replay / idempotency abuse | Mutation receipts with request-hash binding (`409 mutation_reused`), workspace-locked seq allocation, baseVersion required on updates | store/apply tests, sync integration tests |
| Token theft / session misuse | Short-lived JWTs, JWKS rotation with cache bounds, refresh rotation on; tokens never logged (redaction) | auth tests; log redaction tests |
| Metrics/information disclosure | `/metrics` protected by token or owner JWT; route-pattern labels only | `TestMetricsEndpointProtectedByToken`, `TestMetricsProtectedAndExportAudited` |
| Backup exposure | AES-256-GCM encryption, SHA-256 manifest, gitignored `backups/`, key outside repo | restore drill (decrypt + verify) 2026-12-14 |
| Dependency compromise | Lockfiles, digest-pinned base images, SBOMs, pinned CI actions, scheduled scans | `docs/sbom/` + `docs/dependency-inventory.md` |
| Schema-behind-code silent failure | Compose migrate gate + `/readyz` schema check (BD-02) | live redeploy + drill boot |
| Dashboard data leakage across types (BD-01) | Task-only buckets | `TestSearchDashboardActivityPremium` |

## Findings from 2026-12-14 scans

Raw reports in `docs/sbom/`; summary and remediation status in
`docs/enterprise-readiness.md`. Headlines:

- **govulncheck v1.11.0** (pinned Go container): exit 0, zero findings
  affecting the code at symbol level.
- **Trivy 0.77.0** on `akashi-api`: initially 2 CRITICAL + 29 HIGH in
  the Alpine 3.22.1 base → runtime base bumped to Alpine 3.24.4 +
  build-time `apk upgrade` → **0 vulnerabilities at all severities** on
  rescan. No ignore rules were added.
- **npm audit**: root and `tests/e2e` clean; frontend has 4 moderate
  findings in dev-only transitive deps (`glob`/`minimatch` via
  `workbox-build`/`vite-plugin-pwa`), 0 high/critical. The frontend
  lockfile is owned by the frontend lane; remediation is an upstream
  `vite-plugin-pwa` bump there, tracked in enterprise-readiness.
- **gitleaks v8.30.1** over full git history: 1 finding — a synthetic
  test password (`evil-pass-12345`, pre-existing, in a signup-must-fail
  test). Marked `# gitleaks:allow` with justification in the working
  tree; report kept redacted in `docs/sbom/gitleaks.json`. No real
  secrets were found in history, logs, or the scanned image (Trivy
  secret scanning also enabled).

## Residual risks and accepted limits

- **Browser token storage**: bearer tokens in browser storage are
  readable by any XSS that achieves script execution; CSP and
  no-raw-HTML are the mitigations. A cookie-session redesign is out of
  scope for this architecture (documented tradeoff in
  `docs/architecture.md`).
- **Single owner, no MFA enforced by the app**: GoTrue supports TOTP
  MFA; enabling it for the owner account is a hosted-deployment step
  (requires the provider project settings) and remains an owner action
  before production exposure. Until then, password strength + login
  rate limits are the controls.
- **No malware scanning of uploads**: allowlist + sniffing only;
  documents download as attachments. Acceptable for a single-owner
  personal system; revisit before any sharing feature.
- **Host compromise** defeats at-rest encryption keys held on the same
  host; backups must be copied off-host (procedure in
  `docs/backup-restore.md`, not yet wired to a provider).
- **Audit retention** is unbounded by design today (see
  `docs/operations.md`); a future retention purge needs an owner-role
  runbook action.
- No SOC 2 / ISO 27001 / PCI or similar compliance is claimed; this is
  a private single-owner system assessed against ASVS-style controls.

## Approval requirement

Production exposure (public URL, real TLS, hosted auth) requires owner
approval after: MFA enabled on the owner account, a real backup
restore from the hosted provider's storage, and a clean
high/critical scan pass against the deployed digests.
