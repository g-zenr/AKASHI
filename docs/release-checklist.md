# Release checklist

Local release candidate gates. Every item must pass (or be explicitly
waived with a reason) before a `COMPLETE` verdict for this scope.
Commands are the exact ones from `package.json`; run from repo root on
a clean checkout after `npm run setup`.

## Gates

- [ ] `npm run lint` — go vet + syntax checks for all scripts
- [ ] `npm run test-unit` — Go unit tests in pinned container
- [ ] `npm run test-integration` — real PostgreSQL/GoTrue/MinIO suites
- [ ] `npm run restore-test` — encrypted backup → isolated restore drill
      (counts + blob checksums + owner login + api smoke; duration recorded)
- [ ] `npm run smoke` — live owner workflow against the main stack
- [ ] `npm run docs-check` — section-15 inventory + internal links
- [ ] `npm --prefix frontend run lint && npm --prefix frontend run typecheck && npm --prefix frontend test`
- [ ] `npm run test-e2e` — Playwright Chromium (full matrix per testing.md)
- [ ] Security scans refreshed: govulncheck, npm audit (no high/critical),
      gitleaks history, Trivy image scan — procedures and pinned images in
      `docs/dependency-inventory.md`; raw reports filed under `docs/sbom/`
- [ ] SBOMs regenerated for the exact image being released
      (`docs/sbom/sbom-*.cdx.json`)
- [ ] Image built from pinned Dockerfile; image ID/digest recorded
      (docs/deployment.md)
- [ ] Production-profile rehearsal: compose.production.yaml deploy,
      limits inspected, smoke passed
- [ ] Rollback rehearsal: previous image tagged, broken deploy detected,
      retag + `--no-build` rollback healthy (runbook: release-rollback.md)
- [ ] Migrations reviewed: additive only; fresh-schema boot proven
      (restore drill boots restored schema through the migrate gate)

## Rollback triggers (any one → roll back the api image)

- `/readyz` stays 503 after migrate exits 0.
- Smoke fails (login, workspace list, create/read/delete, metrics).
- Error rate or latency visibly regresses right after deploy.
- Any write path returns 500s that a fresh-process restart does not clear.

Rollback never runs destructive down-migrations. Schema stays
forward-compatible; if a migration itself is the problem, stop, take a
backup, and follow `docs/runbooks/incident-response.md`.

## Sign-off criteria

- All gates above pass on the exact commit being released, with
  commands + exit codes recorded in the handover evidence.
- No unresolved critical/high scanner findings (moderate dev-dependency
  findings may remain only if tracked with an owner, as in
  enterprise-readiness.md).
- Restore drill result file (`backups/restore-test-result.json`)
  shows `countsMatch: true`, all blobs verified, durations recorded.
- Docs-check passes (all section-15 files present, no broken links).
- No secrets in git history (`gitleaks`), no `.env` committed.

Config approval items that are *not* code gates: production TLS/DNS,
hosted auth MFA, provider selection and off-host backup storage —
owner decisions tracked in `docs/deployment.md` and
`docs/enterprise-readiness.md`.
