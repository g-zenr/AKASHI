# Contributing

Read [AGENTS.md](AGENTS.md) first: it is the rule set for this repository.
[docs/architecture.md](docs/architecture.md) is the build contract, and
[DESIGN.md](DESIGN.md) must be read before any UI change.

## Setup

Prerequisites: Docker with Compose and Node 20+ (see [README.md](README.md)).

```bash
npm run setup   # generates .env secrets, starts the stack, runs migrations, creates the owner account
npm run dev     # builds + starts the stack; then open http://127.0.0.1:5173 or http://127.0.0.1:8080
```

For frontend-only work:

```bash
npm --prefix frontend ci
npm --prefix frontend run dev
```

`.env` is git-ignored and stays untracked; never commit it or any secret.
Use synthetic data only — no real personal data in code, tests, fixtures,
screenshots, or reports.

There is no AI/LLM dependency in the product, and none may be added: no
LLM or AI API, no embeddings, and no model dependency anywhere (see
`AGENTS.md`). Verify package versions against the real registry and pin
them with lockfiles.

## Checks to run before a change

Run the checks that match the area you touched; report the exact commands
and results in your pull request.

```bash
npm run lint               # frontend lint + go vet + script syntax checks
npm run typecheck          # frontend TypeScript, strict
npm run test-unit          # Go unit tests
npm --prefix frontend test # frontend unit/component tests
npm run docs-check         # required docs exist; internal links resolve
```

The full gate is `npm run verify` (lint, unit tests, integration tests with
real PostgreSQL/GoTrue/MinIO in Docker, restore test, smoke test, and
docs-check). Browser tests run against the running stack:
`npm run test-e2e` (Chromium) — see `tests/e2e/README.md`.

## Branches and commits

- Work on a short-lived branch off `main` (the default branch); do not
  commit directly to `main`.
- Keep commits focused on one change, with a short imperative summary
  (for example "Add …" / "Fix …").
- Edit only the directories your change owns; other work happens in
  parallel in this tree.
- No placeholders, TODO stubs, fake data in the UI, or skipped tests
  reported as passing.
- Never force-push; keep lockfiles with dependency changes.
