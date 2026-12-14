# Akashi — agent notes

Follow [AGENTS.md](AGENTS.md) (the rules for agents in this repo). Read
[docs/architecture.md](docs/architecture.md) before changing code (the
build contract) and [DESIGN.md](DESIGN.md) before any UI change.

## Essential commands

```bash
npm run setup         # generate .env, start the Docker stack, migrate, create owner
npm run dev           # build + start the stack (API :8080, Vite :5173)
npm run lint          # frontend lint + go vet + script syntax checks
npm run typecheck     # frontend TypeScript (strict)
npm run test-unit     # Go unit tests
npm run docs-check    # required docs exist; internal links resolve
npm run verify        # full gate: lint, unit, integration, restore-test, smoke, docs-check
```

Frontend-only: `npm --prefix frontend ci`, then `npm --prefix frontend run dev` / `test` / `run build`.
