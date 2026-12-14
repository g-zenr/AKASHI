# Rules for agents building Akashi

Read `docs/architecture.md` first (the build contract), and `DESIGN.md` before any UI change, then the sections of `docs/execution/MASTER_PLAN.md` your task names. The plan is the requirement; the architecture says how.

- Edit only the directories your task owns. Other agents work in parallel.
- Do not commit, push, deploy, create accounts, or spend money. The orchestrator commits.
- No LLM, AI API, embeddings or model dependency anywhere. Do not touch the Memora repository.
- No secrets or real personal data. Synthetic data only. `.env` stays untracked.
- Verify package versions against the real registry and pin them with lockfiles.
- No placeholders, TODO stubs, fake data in UI, skipped tests reported as passing, or claims you did not run.
- Smallest code that meets the requirement. No speculative abstraction. Few comments.
- Tests assert behavior a user can observe. Integration tests use real PostgreSQL in Docker.
- Do not run `docker system prune`, `docker compose down -v`, or delete volumes you did not create. Stop only processes you started.
- Ports: PostgreSQL 55432, GoTrue 59999, MinIO 59000 and 59001, API 8080, Vite 5173.
- Finish with a report: files changed, exact commands run with exit codes and test counts, what is not done or unverified.
