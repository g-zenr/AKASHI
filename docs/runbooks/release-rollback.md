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

If migration 00013 is applied and the target image predates the task
board statuses (`backlog`, `in_review`), the old image's registry
validation rejects those statuses on update. Convert them before the
old image starts, in this order:

1. Stop the api so no writer runs during conversion:
   `docker compose stop api`
2. Preview the count of tasks that will move:
   ```sql
   SELECT count(*) FROM items WHERE type='task' AND status IN ('backlog','in_review');
   ```
3. Run the reviewed SQL as `akashi_owner` (BYPASSRLS) in one
   transaction, in a session connected as that role (e.g.
   `docker compose exec -T db psql -v ON_ERROR_STOP=1 -U akashi_owner -d akashi`;
   check with `SELECT current_user;` first — as `akashi_app` the
   preview would silently match 0 rows). Safe to re-run after a
   failure; it only touches rows still in `backlog`/`in_review`:
   ```sql
   BEGIN;
   DO $$
   DECLARE r record; seq bigint;
   BEGIN
     FOR r IN
       SELECT workspace_id, id FROM items
       WHERE type='task' AND status IN ('backlog','in_review')
       ORDER BY workspace_id, id
       FOR UPDATE
     LOOP
       UPDATE workspaces SET change_seq = change_seq + 1
       WHERE id = r.workspace_id RETURNING change_seq INTO seq;
       UPDATE items SET status='todo', version=version+1, change_seq=seq, updated_at=now()
       WHERE workspace_id=r.workspace_id AND id=r.id;
     END LOOP;
   END $$;
   COMMIT;
   ```
   This maintains the `backend/internal/store/apply.go` invariants:
   version+1 per row, each moved row gets its own change_seq from its
   workspace counter (never one seq shared across rows — the sync
   cursor is `change_seq > since`), updated_at=now(). No revision or
   activity rows are fabricated by this operational SQL. It is lossy:
   `backlog`/`in_review` collapse to `todo` and are not restored on
   re-upgrade.
4. Verify zero remain in `backlog`/`in_review`:
   ```sql
   SELECT count(*) FROM items WHERE type='task' AND status IN ('backlog','in_review');
   ```
5. Only then retag the previous image and start it (add
   `-f infrastructure/compose.production.yaml` on a production-profile
   host, as in Release step 5):
   ```sh
   docker tag akashi-api:prev-good akashi-api:0.1.0
   docker compose up -d --no-build api
   curl http://127.0.0.1:8080/healthz
   npm run smoke
   ```

If 00013 was never applied, steps 1-4 are unnecessary; retag and
restart as in step 5. The migrate gate re-runs (additive migrations
remain; goose reports "no migrations to run" or applies nothing newer).
**Never** run goose `down` against a database that holds real data to
effect a rollback: schema rollback is forward-fix only, and plain goose
`down` would also skip the invariant-preserving conversion above. If
the schema itself is corrupt, restore from the pre-deploy backup per
`restore-drill.md`.

Rehearsal record: a deliberately broken image (entrypoint exits 1)
was deployed as `akashi-api:0.1.0`; the container went to
`Restarting (1)` and `/healthz` stopped answering. The retag +
`--no-build` rollback above restored health on the first probe and
`npm run smoke` passed. The production profile was verified in the
same session (read-only rootfs, 512 MiB, 2 CPU, smoke passing).
