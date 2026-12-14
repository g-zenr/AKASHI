# Akashi privacy and data lifecycle

Private by default: no public sign-up, no telemetry, no third-party trackers, no AI service. This page inventories where Akashi data lives and how it is deleted, based on the migrations and handlers in this tree. Operational backup mechanics (scheduling, encryption, restore drills) are owned by the operations lane (`docs/backup-restore.md` is outside this pass); lifecycle semantics that the code enforces are stated here.

## Data inventory

| Data | Where it lives | Notes |
|---|---|---|
| Account identity | GoTrue `auth` schema (issuer + subject) + `users` row (issuer, subject, email) | Only `AKASHI_OWNER_EMAIL` is provisioned; sign-up disabled. No password material in Akashi tables. |
| Workspaces, members, settings | PostgreSQL `workspaces`, `workspace_members`, `user_settings` | Theme/locale/default workspace are profile data; workspace TZ/currency are display defaults. |
| All user content (15 types) | PostgreSQL `items` (+ `links`, `tags`/`item_tags`, `revisions`, `habit_logs`) | `body` is a plain-text projection; note editor JSON lives in `data.content`. Search index is a generated tsvector in the same row — no external search service. |
| Activity/audit | `activity` (metadata only: actor, action, item id/type, time — **never content**), `audit_events` (user/workspace/action/target/result) | Activity joins titles at read time and marks deleted targets instead of linking. |
| Idempotency receipts | `mutation_receipts` (request hash + result JSON) | Retained result JSON can contain content; purge scrubs it for the purged item (below). |
| Document blobs | Private S3 bucket (MinIO locally) at `{workspace_id}/documents/{item_id}` | Rows carry filename/contentType/size/sha256; bytes never in PostgreSQL. Delete is via outbox `blob_delete` job. |
| Outbox jobs | `outbox` (kind, payload, state, attempts) | `blob_delete` + `item_purged` tombstones only; worker validates the deterministic key before deleting. |
| Local browser data | Service-worker shell cache (code only); Dexie `akashi-offline` (tasks/notes, **opt-in per workspace**); `localStorage` theme/collapsed-sidebar/note drafts; GoTrue tokens in browser storage | API/auth responses are `NetworkOnly` in the worker — never shell-cached. Tokens live in browser storage (see Auth note). |
| Logs | API stdout structured JSON via `slog` with redaction | No tokens, note bodies, file bytes, or private URLs logged (redaction unit-tested). |

## Separation

Workspaces are the isolation boundary, enforced twice: application checks on every route plus forced PostgreSQL RLS as `akashi_app` (runtime role cannot own tables, bypass RLS, or run DDL; workspace UPDATE is owner-only at the policy level). Personal vs work separation is by workspace `kind`; nothing automatically copies data between workspaces or to any external system. Exports are per-workspace and only for members.

## Local cache and shared devices

Offline caching is off until you opt in per workspace (`/settings/offline`). No-cache mode (for shared/company devices) stores nothing and clears existing local data on enable. Sign-out clears the account's local caches (warning first if edits are unsynced/conflicted). Browser storage is sahib to eviction and to anyone with access to an unlocked device — the app does not encrypt IndexedDB at rest, and does not claim to. The server copy is authoritative after successful sync.

## Deletion semantics

- **Soft-delete (Trash):** `DELETE …/{id}` sets `deleted_at`; the item disappears from lists/search/graph/calendar but remains restorable. Trash has no automatic purge timer in this build.
- **Restore:** requires `version`; references (project/parent) are revalidated — if they are trashed/invalid, restore fails 422 until they are restored/fixed.
- **Purge (permanent, trash only):** deletes the row, cascades links/tags/revisions/habit logs, nullifies `project_id`/`parent_id` on referrers, scrubs the item's content (`title`/`body`/`data`) from every stored mutation receipt so replay cannot resurrect it, writes an `item_purged` sync tombstone, and enqueues chunked blob deletion for documents (bounded retries, dead-letter visibility). Note-revision restore is not a purge — it appends a new revision.
- **Account/workspace deletion:** no self-service account-deletion endpoint ships; workspace archive (`archived_at`) exists, and permanent removal is an operator action against the database plus bucket (documented in operations docs owned elsewhere). Local copies are removed by sign-out/cache-clear (above).
- **Backups:** database + bucket backups carry whatever was live at backup time, including trashed items and receipts; purging live data does **not** rewrite old backups. Retention/encryption/restore verification is an operations deliverable — **not verified in this documentation pass** (no backup scripts or drills exist in `scripts/` in this tree; `scripts/` contains setup/dev/migrate/test helpers only).

## Exports

Workspace export is a zip with `manifest.json` (version 1, sha256 checksums), `items.json`, `links.json`, `habit_logs.json` (when present), `notes/*.md`, and `files/*`. Anyone who possesses the zip possesses the content — treat exports as backups. Imports verify checksums before writing and are idempotent (re-import skips unchanged items). Expenses CSV is formula-injection-safe.

## Auth/token privacy note

The browser uses `@supabase/auth-js`; tokens live in browser storage (no HttpOnly cookie session), so the threat model relies on CSP (`script-src 'self'`, no raw HTML rendering), output encoding, and short-lived (1 h) access tokens with rotating refresh tokens. Service-role keys and database credentials never appear in the frontend bundle (server-only envs). See [architecture.md](architecture.md) §Auth for the full contract.
