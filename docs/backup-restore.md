# Backup and restore

Akashi backs up three things together, under one versioned manifest:
the application database (`akashi`), the GoTrue auth database
(`akashi_auth`), and every object in the private document bucket. Each
payload is encrypted with AES-256-GCM (chunked framing, per-chunk random
nonces — see `scripts/backup-lib.mjs`) and checksummed with SHA-256.
Plaintext staging files are deleted after encryption; only `.enc`
payloads plus `manifest.json` remain.

## Commands (all run and verified 2026-12-14)

```sh
npm run backup                       # scripts/backup.mjs
npm run restore <backupDir>          # scripts/restore.mjs (drill target by default)
npm run restore-test                 # automated drill, see below
```

`backup.mjs` requires exactly one key source in the environment:

- `BACKUP_PASSPHRASE` — stretched with SHA-256 into the 32-byte key, or
- `BACKUP_KEY_HEX` — 64 hex characters (32 bytes).

Generate a key with Node (never commit it):

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Losing the key/passphrase makes every backup unrecoverable. Store it
outside this repository (`npm run restore-test` is the exception: when
no key is configured it uses an ephemeral passphrase for that one
disposable drill backup and says so).

`BACKUP_DIR` selects the output root (default `backups/`, gitignored).
Each run creates `backups/<UTC timestamp>-<random>/` containing
`manifest.json`, `db.dump.enc`, `db-auth.dump.enc` and `blobs/*.bin.enc`,
and updates `backups/.last-success` (read by the metrics endpoint as
`akashi_backup_age_seconds`). The backup directory is created mode
`0700` where the OS supports it (best-effort on Windows). Treat the
manifest as sensitive: it lists blob keys (workspace/item UUIDs) and
row counts, though no content.

## Consistency and race handling

`pg_dump` produces a consistent snapshot per database. Blobs are then
listed and downloaded; object keys are deterministic per document item,
so a blob downloaded after the dump may be newer than the row that
references it if a write lands mid-backup. For personal-scale use the
operator procedure is to take the backup during a quiet period (or
briefly stop writes); the manifest records each blob's SHA-256 at
download time, and restore verifies every decrypted blob against it,
so any skew is detected rather than silently restored. Orphan blobs
with no referencing row are backed up and restored harmlessly.

## Retention

Retention proposal (master plan 21.2): **7 daily / 4 weekly / 3 monthly**.
`npm run backup` never deletes anything by itself. Pruning is explicit:

```sh
node scripts/backup.mjs --prune-retention   # BACKUP_RETENTION_DAYS overrides 7
```

It keeps every backup younger than the daily window, the newest backup
of each of the next 4 ISO weeks, and the newest of each of the next 3
months, and deletes the rest. Pruned directory names are reported in
the JSON summary.

## Scheduling (instructions — not executed in this environment)

Daily backup with pruning, keeping the passphrase out of the command
line (set it in the user environment / secret store first):

- Windows Task Scheduler: program `node`, arguments
  `scripts/backup.mjs --prune-retention`, start-in = repository root,
  trigger daily. Run whether the owner is logged on or not, with the
  matching user environment.
- Linux/cron equivalent:
  `0 3 * * * cd /path/to/Akashi && /usr/bin/node scripts/backup.mjs --prune-retention >> backups/backup.log 2>&1`

Alert on `akashi_backup_age_seconds > 93600` (26 h) — see
`docs/operations.md`. Backups should be copied off-host to separate
authorized storage; the local `backups/` directory alone does not
protect against host loss. (Copying to a specific provider was not
performed here: no authorized off-host target exists in this
environment.)

## Restore

`scripts/restore.mjs <backupDir>` defaults to the isolated drill
project (`akashi-restore-test`, ports and volumes in
`infrastructure/compose.restore-test.yaml`). It decrypts and
SHA-256-verifies both dumps, `pg_restore`s them with
`--clean --if-exists` (re-runnable without deleting volumes), uploads
every blob (deleting target keys that are not in the manifest), then
verifies: per-table row counts against the manifest, `auth.users`
count, and a re-downloaded checksum for every blob. Any mismatch
fails the restore with a non-zero exit.

To restore onto a different isolated target, pass
`--project <name> --endpoint <minio-url>`; the target cluster must
have been initialised by the normal compose init (roles/databases)
using the same `.env` passwords as the source, because dump object
ownership (`akashi_owner`, `gotrue`) is preserved.

> Never restore over the live stack as a test. Restores go to the
> isolated project; the live stack is only restored to during a real
> disaster, after a fresh backup of the current state.

## Measured drill (2026-12-14, `npm run restore-test`)

The drill takes a fresh encrypted backup, restores it into
`akashi-restore-test` (PostgreSQL `127.0.0.1:35432`, MinIO
`127.0.0.1:59002/59003`, GoTrue `127.0.0.1:59998`, API
`127.0.0.1:18080` — chosen to avoid Windows reserved port ranges),
boots the restored auth + API through the normal compose migration
dependency, logs the owner in against the restored auth database,
and checks `/healthz`, `/readyz`, `/config` and `/workspaces`.
Result file: `backups/restore-test-result.json` (gitignored).

Measured on the reference dataset in the local stack at that time
(495 workspaces, 798 items, 109 document blobs):

| Phase | Duration |
|---|---|
| Backup (2 dumps + 109 blobs, encrypted) | 20,398 ms |
| Restore (decrypt, 2× pg_restore, 109 blob uploads + verify) | 19,730 ms |
| Drill total (incl. auth/API boot + login smoke) | 51,343 ms |

All 14 application table counts and `auth.users` (3) matched the
manifest; all 109 blob checksums matched after restore.

RPO/RTO statement: with a daily schedule the RPO is ≤ 24 h (time since
`.last-success`). The measured restore phase above (19.7 s for this
dataset, 51.3 s including boot and smoke) is well inside the 2 h RTO
objective for the reference dataset; re-measure after significant data
growth. Export/import is a separate path (workspace zip via
`POST /exports` + `POST /imports`) and is integration-tested
independently of backup restore.

Drill volume hygiene: the drill project keeps its own volumes
(`akashi-restore-test_akashi-pgdata`, `akashi-restore-test_akashi-miniodata`)
between runs; re-runs overwrite via `pg_restore --clean` and bucket
mirror-delete. No `docker compose down -v` is ever run by these
scripts. Removing the drill volumes is a manual operator decision
(`docker volume rm akashi-restore-test_akashi-pgdata
akashi-restore-test_akashi-miniodata` after `docker compose -p
akashi-restore-test ... down`).
