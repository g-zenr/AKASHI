# Security policy

## Supported versions

Akashi is pre-release. The only supported version is `0.1.0` (the version in
`package.json`), developed on the `main` branch. There are no tagged releases
yet, so no older version receives security fixes.

## Reporting a vulnerability privately

Do not open a public issue for a security problem.

Report it through GitHub private vulnerability reporting: open the
repository's **Security** tab and choose **"Report a vulnerability"**
(private advisory). The repository owner must enable private vulnerability
reporting in the repository settings first; until it is enabled, that option
will not be available.

Please include the affected component and version, the steps to reproduce,
and the impact you observed. Use synthetic data only — never include real
secrets, credentials, or personal data in a report. No response or
disclosure timeframe is promised.

## Scope

In scope, for code in this repository:

- authentication and session handling (owner sign-in, JWT verification);
- workspace isolation and authorization (cross-workspace access, IDOR);
- the Go API (`backend/`), including document upload/download and
  workspace export/import;
- the frontend (`frontend/`), including XSS and CSP-relevant rendering;
- sync, idempotency, and conflict handling;
- backup and restore scripts in `scripts/`.

Out of scope: deployment-specific misconfiguration of a self-hosted
instance (for example a weak owner password or an instance exposed without
the owner-account MFA step described in the threat model), and compromise
of the host machine itself.

## Further reading

- [Security threat model](docs/security-threat-model.md) — assets, trust
  boundaries, threats, controls, and residual risks.
- [Privacy and data lifecycle](docs/privacy-data-lifecycle.md) — what is
  stored where and how deletion works.
