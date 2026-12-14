# Runbook: release and rollback

## Release (local / production-profile)

1. Confirm gates in `docs/release-checklist.md` pass on this commit.
2. Tag the currently deployed image as the rollback target:
   `docker tag akashi-api:0.1.0 akashi-api:prev-good`
   (record its image ID; rehearsal used `74a6eecd8f57`).
3. Build the candidate:
   `docker build -f infrastructure/api/Dockerfile -t akashi-api:0.1.0 .`
   Record the new image ID/digest and regenerate SBOMs/re-scan.
4. Take a pre-deploy backup: `npm run backup` (with the real
   passphrase set) and note the directory.
5. Deploy: `docker compose up -d --build api` — the `migrate` gate
   runs goose as `akashi_owner` before `api` starts (BD-02). For the
   production profile add
   `-f infrastructure/compose.production.yaml` (read-only, limits).
6. Verify: `curl http://127.0.0.1:8080/readyz` is 200, then
   `npm run smoke` passes, then check `docker compose logs api` for
   errors. Keep the previous image tagged until step 6 passes.

## Rollback triggers

`/readyz` 503 after migrate exit 0; smoke failure; new 500s on write
paths; owner login broken. When in doubt, roll back first and debug
second — the previous image is known-good.

## Rollback procedure (rehearsed 2026-12-14)

```sh
docker tag akashi-api:prev-good akashi-api:0.1.0
docker compose up -d --no-build api
curl http://127.0.0.1:8080/healthz
npm run smoke
```

The migrate gate re-runs (additive migrations remain; goose reports
"no migrations to run" or applies nothing newer). **Never** run goose
`down` against a database that holds real data to effect a rollback:
schema rollback is forward-fix only. If the schema itself is corrupt,
restore from the pre-deploy backup per `restore-drill.md`.

Rehearsal record: a deliberately broken image (entrypoint exits 1)
was deployed as `akashi-api:0.1.0`; the container went to
`Restarting (1)` and `/healthz` stopped answering. The retag +
`--no-build` rollback above restored health on the first probe and
`npm run smoke` passed. The production profile was verified in the
same session (read-only rootfs, 512 MiB, 2 CPU, smoke passing).
