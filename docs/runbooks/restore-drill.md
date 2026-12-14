# Runbook: backup and restore drill

Purpose: prove encrypted backups restore correctly and measure RTO.
Run monthly, before every release, and after any storage/auth change.

## Drill (automated, safe)

```sh
npm run restore-test
```

This takes a fresh encrypted backup of the live stack, restores it into
the isolated `akashi-restore-test` project (ports 35432 / 59002-3 /
59998 / 18080, own volumes), verifies all table counts and blob
checksums against the manifest, boots the restored stack, logs in as
the owner against the restored auth database, and writes
`backups/restore-test-result.json` with measured phase durations
(2026-12-14 reference run: backup 20.4 s, restore 19.7 s, total 51.3 s
for 495 workspaces / 798 items / 109 blobs).

If no `BACKUP_PASSPHRASE`/`BACKUP_KEY_HEX` is configured, the drill
uses an ephemeral passphrase for its disposable backup and prints a
notice. For a production-configured drill, export the real passphrase
first so the backup also proves the real key path.

## Manual restore to the drill project

```sh
BACKUP_PASSPHRASE=... node scripts/restore.mjs backups/<timestamp-dir>
docker compose -p akashi-restore-test -f compose.yaml -f infrastructure/compose.restore-test.yaml ps
```

Restore verifies counts and checksums and exits non-zero on any
mismatch; trust the exit code, then `docker compose -p
akashi-restore-test ... down` when done (keeps drill volumes).

## Real disaster restore

1. Stop writes: stop the api (`docker compose stop api`).
2. Take a fresh backup of whatever state remains, if the stack is up
   enough for `pg_dump` (`npm run backup`); skip if not.
3. Bring up db/minio/auth **without** wiping volumes.
4. Restore the newest good backup with `scripts/restore.mjs` pointed
   at a fresh isolated project first; verify counts/checksums there.
5. Only then promote: restore again into the real project (or rebuild
   the real project's volumes from the verified backup), run
   `npm run migrate`, start api, run `npm run smoke` + owner login.
6. Record actual RPO (`.last-success` of the used backup) and RTO
   (restore start → smoke pass) in the incident notes.

Never run `docker compose down -v` against the live project as part of
a restore test. Drill volumes (`akashi-restore-test_*`) are separate
and may be removed manually when no longer needed.
