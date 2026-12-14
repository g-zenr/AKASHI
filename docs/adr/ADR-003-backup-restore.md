# ADR-003: Encrypted backup format and restore drill

Status: accepted (2026-12-14)

## Decision

Backups are per-file AES-256-GCM encrypted (chunked framing with random
per-chunk nonces, 1 MiB chunks — `scripts/backup-lib.mjs`), covering the
`akashi` and `akashi_auth` PostgreSQL dumps plus every private-bucket
blob, bound together by a versioned `manifest.json` carrying SHA-256
checksums and row counts. The key comes from `BACKUP_KEY_HEX` (32 bytes)
or `BACKUP_PASSPHRASE` (SHA-256 stretched). Restore always targets an
isolated compose project first and is verified by counts + checksums
before promotion. Retention is an explicit opt-in prune (7 daily /
4 weekly / 3 monthly candidates kept).

## Alternatives

- Provider snapshots only: rejected — blob recovery unproven (master
  plan 8/21.2 requires DB+blobs together).
- Whole-archive encryption (one tar.gz.enc): simpler, but a single
  corrupt chunk loses everything and memory grows with dump size.
  Per-file chunked framing bounds memory and localises damage.
- `openssl enc` CLI: availability and GCM/streaming behaviour vary by
  platform build; Node crypto is already a hard dependency of the ops
  scripts.
- Age/sops tools: extra host binary not present in this environment;
  would need containerising the backup path.

## Consequences

Restores are verifiable end-to-end (drill: 109 blobs, all counts match,
19.7 s restore phase for the reference dataset). The operator must
guard the key outside the repo; losing it loses the backups. Blob/DB
skew during a concurrent-write backup is detected by checksum, not
prevented; the documented mitigation is taking backups in quiet
periods.
