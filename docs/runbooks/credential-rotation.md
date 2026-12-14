# Runbook: credential rotation

All secrets live in `.env` (local) or the hosting platform's secret
store (production). Nothing below requires a code change. After any
rotation: restart affected services, verify owner login + smoke, take
a fresh backup, and run the restore drill before trusting the new
setup. This procedure is documented and partially rehearsed (service
recreates during drills); a full hosted rotation has not been executed
because no hosted target exists yet.

## What rotates independently

| Credential | Where used | Rotation steps |
|---|---|---|
| `METRICS_TOKEN` | `/metrics` scrape auth | Set new value, recreate api (`docker compose up -d api`), update the scraper. Old token stops working immediately. |
| Backup passphrase/key (`BACKUP_PASSPHRASE`/`BACKUP_KEY_HEX`) | backup encryption | Rotating only affects **new** backups; old backups stay encrypted with the old key — keep a key-history note outside the repo mapping backup dirs to keys. Test: `npm run backup` then `npm run restore-test` with the new key configured (drill needed the env var present to skip its ephemeral key). |
| MinIO root password (`MINIO_ROOT_PASSWORD` = `STORAGE_SECRET_KEY`) | object storage | Update `.env`, recreate minio + minio-init + api; verify a document download; run backup drill (blob leg). Existing objects are unaffected (data is in the volume, auth is stateless). |
| DB passwords (`AKASHI_APP_PASSWORD`, `AKASHI_OWNER_PASSWORD`, `POSTGRES_PASSWORD`, `GOTRUE_DB_PASSWORD`) | PostgreSQL roles | The roles were created with these passwords at init time on a fresh volume. Changing `.env` alone does **not** change existing role passwords. Rotate properly: connect as superuser and `ALTER ROLE ... PASSWORD`, then update `.env` + recreate services. In the drill project this is safe to rehearse; on the live stack do it in a maintenance window with a fresh backup first. |
| GoTrue signing key (`GOTRUE_JWT_KEYS`) | JWT signing/verification (JWKS) | Generate a new RSA JWK (setup.mjs does this when the value is absent/placeholder; otherwise edit `.env` deliberately), update `ANON_KEY`/`SERVICE_ROLE_KEY` accordingly (setup mints both), recreate auth + api. Existing sessions die at their 1 h expiry or on next verify (JWKS cache ≤1 h, rotated-out kids stop verifying). Verify owner login right after. |
| Owner password (`AKASHI_OWNER_GOTRUE_PASSWORD`) | Owner account | Change via GoTrue admin API / hosted auth settings, update `.env`, verify login through `/auth/v1/token`. The API also accepts the new password immediately (GoTrue is the verifier). |
| `SERVICE_ROLE_KEY` | GoTrue admin API (setup scripts) | Re-mint with the current signing key (setup.mjs), store only in `.env`/secret store, never in the browser bundle. |

## Order of operations for a full rotation

1. `npm run backup` (record dir + key used).
2. Rotate signing keys first (auth+api recreate), verify login.
3. Rotate DB/MinIO passwords (`ALTER ROLE` / MinIO env), recreate
   affected services, verify smoke + a document download.
4. Rotate `METRICS_TOKEN` and backup key; update secret store + scraper.
5. `npm run restore-test` and `npm run smoke` must pass. Record what
   changed (names only, never values) in the incident/change log.

If login breaks mid-rotation, restore the previous `.env` values for
the signing key set and recreate auth+api; JWTs minted under the old
key remain valid only while that key is in `GOTRUE_JWT_KEYS`, so keep
the old key in the array during the transition window if a zero-downtime
cutover is required, then remove it.
