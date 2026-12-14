# Akashi data model

Derived directly from `database/migrations/00001_roles.sql` … `00011_project_trigger_exemption.sql` (goose, applied as `akashi_owner`). PostgreSQL is authoritative for all domain data. Every user record is a row in one `items` table; a Go type registry (`backend/internal/registry/registry.go`) declares per type the collection name, allowed statuses, promoted-column applicability, `data` validation, and whether revisions are kept. Amounts of money are integer minor units (`amount_minor bigint`) plus a 3-letter `currency` — never floats, never converted.

## Entity-relationship diagram

```mermaid
erDiagram
    users ||--o{ workspaces : "owner_id"
    users ||--o{ workspace_members : "member of"
    users ||--o| user_settings : "one settings row"
    workspaces ||--o{ workspace_members : "has members"
    workspaces ||--o{ items : "contains (workspace_id)"
    workspaces ||--o{ tags : "owns"
    workspaces ||--o{ activity : "records"
    workspaces ||--o{ audit_events : "scoped events"
    workspaces ||--o{ mutation_receipts : "idempotency"
    workspaces ||--o{ outbox : "jobs"
    items ||--o{ items : "project_id / parent_id (same workspace)"
    items ||--o{ links : "source_id / target_id"
    items ||--o{ item_tags : "tagged"
    tags ||--o{ item_tags : "labels items"
    items ||--o{ revisions : "version snapshots"
    items ||--o{ habit_logs : "habit day logs"
    items ||--o{ documents-blobs : "S3 object via deterministic key (not FK)"
```

Composite foreign keys on `(workspace_id, …)` make cross-workspace references impossible at the storage layer, not just in application code.

## Tables

### Identity and workspaces (`00002_core.sql`)

- **`users`** — `id uuid PK`, `issuer text`, `subject text`, `email text` (check: contains `@` after position 1), `created_at`. Unique `(issuer, subject)`. Identity is the verified `(issuer, subject)` pair from the JWT; the API maps it to this internal row and provisions only `AKASHI_OWNER_EMAIL`.
- **`workspaces`** — `id uuid PK`, `owner_id → users(id) RESTRICT`, `name` (1–200 chars), `kind ∈ {personal, work, other}` default `personal`, `timezone` default `Asia/Manila`, `currency char(3)` default `PHP`, `change_seq bigint ≥ 0`, `created_at`, `archived_at`. Unique `(id, owner_id)` so settings can FK to it.
- **`user_settings`** — `user_id PK → users CASCADE`, `theme ∈ {light, dark, system}` default `dark`, `locale` default `en`, `default_workspace_id` FK `(default_workspace_id, user_id) → workspaces(id, owner_id)` `ON DELETE SET NULL`.
- **`workspace_members`** — `(workspace_id, user_id) PK`, `role ∈ {owner, member}`, both FKs `CASCADE`.

### The item table (`00003_items.sql`) — all 15 types

`id uuid`, `workspace_id → workspaces CASCADE`, `type` (check, below), `title ≤500`, `body ≤200000` (plain-text projection used by search; notes are the exception — see notes on editor JSON), `data jsonb object` default `{}`, `status` (per-type check, below), `priority smallint 0–3` default 0, `project_id`/`parent_id uuid` (composite FKs to `(workspace_id, id)`, `SET NULL` on delete; a trigger additionally requires `project_id` to reference a live `project` row in the same workspace, with the 00011 exemption for unchanged references), `start_at`/`end_at timestamptz` (`end_at ≥ start_at`), `start_date`/`due_date date`, `amount_minor bigint`, `currency char(3)`, `position double precision`, `pinned bool`, `completed_at`/`archived_at`/`deleted_at timestamptz`, `version int ≥1`, `change_seq bigint ≥0`, `created_at`/`updated_at`, generated `search tsvector` (title weight A, body weight B, `simple` dictionary). Primary key `id`; unique `(workspace_id, id)`.

Types, collections, defaults, revision retention (`registry.go` + status `CHECK` in `00003`):

| Type | Collection | Default status | Statuses | Revisions kept |
|---|---|---|---|---|
| task | tasks | todo | todo, in_progress, done, cancelled | no |
| note | notes | active | draft, active | **yes** (newest 100) |
| project | projects | planning | planning, active, on_hold, completed, cancelled | no |
| inbox | inbox | captured | captured, processed | no |
| event | events | scheduled | scheduled, completed, cancelled | no |
| journal | journal | draft | draft, published | **yes** |
| bookmark | bookmarks | unread | unread, reading, saved | no |
| document | documents | uploading | uploading, ready, failed | no |
| decision | decisions | proposed | proposed, accepted, superseded, rejected | **yes** |
| habit | habits | active | active, paused | no |
| goal | goals | active | achieved, abandoned, active | no |
| milestone | milestones | pending | pending, achieved, missed | no |
| expense | expenses | recorded | pending, recorded | no |
| learning | learning | planned | planned, in_progress, completed, paused | no |
| session | sessions | planned | planned, completed, cancelled | no |

`data` keys validated server-side when present (unknown keys pass through for forward compatibility): task `estimateMinutes ≥0`, `recurrence{rrule, timezone, exdates≤1000, overrides≤1000}`; event `timezone` (IANA), `endDate`; journal `mood`/`template ≤50`; bookmark `url` (http/https only, no credentials, ≤2000); document `sha256` (64 lowercase hex), `size`/`sizeBytes ≥0`, `filename` (plain name 1–255), `contentType` (allowlist), `objectKey` (≤1024, no leading `/`, no `..`); decision `alternatives≤50 × ≤500`, `rationale≤20000`, `outcome≤500`, `reviewDate`; habit `frequency ∈ {daily, weekdays, weekends, weekly}`, `schedule.targetPerWeek 1–7`, `weekdays 0–6`; expense `kind ∈ {income, expense}`, `category≤100`; learning `level`, `kind≤100`, `progress 0–100`; session `minutes`/`durationMinutes ≥0`; goal `targetValue`/`currentValue ≥0`, `unit≤50`, `progress 0–100`. Notes store Tiptap editor JSON in `data.content` with `data.format = "tiptap"`; `body` is the searchable plain-text projection.

### Links, tags, revisions, logs, activity, sync (`00004`–`00005`)

- **`links`** — `id`, `workspace_id`, `source_id`/`target_id` (composite FKs to items, `CASCADE`), `relation ∈ {related, references, depends_on, supersedes, attachment}`, `label ≤200`, `created_at`. Unique `(workspace_id, source_id, target_id, relation)`; `source_id ≠ target_id`. `depends_on` and `parent_id` cycles are rejected by the command service in one transaction.
- **`tags`** — `id`, `workspace_id`, `name`/`normalized` (1–100); unique `(workspace_id, normalized)` and `(workspace_id, id)`. **`item_tags`** — `(workspace_id, item_id, tag_id) PK`, composite FKs `CASCADE`.
- **`revisions`** — `id`, `workspace_id`, `item_id`, `version ≥1`, `title`, `body`, `data jsonb`, `actor_id → users SET NULL`, `created_at`; unique `(workspace_id, item_id, version)`. Only `note`, `journal`, `decision` keep revisions (newest 100 per item; older pruned in the write transaction). Restore creates a *new* revision.
- **`habit_logs`** — `(habit_id, local_date) PK`, `workspace_id`, `state ∈ {done, skip}`.
- **`activity`** — `id`, `workspace_id`, `actor_id`, `action`, `item_id`, `item_type`, `at`. **Never stores content** — titles are joined at read time.
- **`audit_events`** — `id`, `user_id`, `workspace_id`, `action`, `target`, `result`, `at`. Insert-only for the runtime role (grants in `00007`/`00010`).
- **`mutation_receipts`** — `(workspace_id, mutation_id) PK`, `mutation_id 1–200`, `request_hash char(64)`, `result jsonb`, `created_at`. Idempotent replay store; purge scrubs content from receipts for the purged item (`00010` grants the needed `UPDATE`).
- **`outbox`** — `id`, `workspace_id`, `kind`, `payload jsonb`, `state ∈ {pending, processing, done, failed}`, `attempts`, `next_attempt_at`, `lease_until`, `last_error`, `created_at`. First (and current) consumer: `blob_delete` jobs after document purge, plus `item_purged` tombstones consumed by `GET …/sync/changes`. Worker: claim with `FOR UPDATE SKIP LOCKED`, 2-minute lease, ≤5 attempts with exponential backoff capped at 60 s, dead-letter thereafter; deletes only the deterministic key `{workspace_id}/documents/{document_id}`.

### Indexes (`00006`, `00008`)

Workspace-scoped list indexes on `(workspace_id, type, status, updated_at)`, `(workspace_id, updated_at)`, `(workspace_id, change_seq)`, `(workspace_id, due_date)`, `(workspace_id, start_at)`, `(workspace_id, project_id)`, `(workspace_id, parent_id)`, `(workspace_id, pinned)` (partial, non-deleted); GIN on `search` and on `data jsonb_path_ops`; links by source/target/relation; `item_tags` by tag; revisions by `(workspace_id, item_id, version DESC)`; activity by time and by item; outbox pending by `next_attempt_at`; `habit_logs` by `(workspace_id, local_date)`. Journal uniqueness: partial unique index on `(workspace_id, start_date)` where `type='journal'` and not deleted — one entry per workspace per local date.

## Database roles and RLS (`00001`, `00007`, `00009`)

- **`akashi_owner`** owns tables, runs migrations, holds `BYPASSRLS`.
- **`akashi_app`** is the runtime role: not an owner, no `BYPASSRLS`, no DDL. The API connects as this role and rejects `DATABASE_URL`s naming `akashi_owner`/`postgres` (`backend/internal/config`).
- **Forced RLS** on every table. Each request transaction sets transaction-local `app.user_id`, `app.subject`, `app.issuer`; policies admit only rows for workspaces where that user is a member (`app_is_member`, SECURITY DEFINER with `row_security=off`). Workspace `UPDATE` is **owner-only** (`app_is_owner`); membership insert requires the workspace owner. Member writers allocate `change_seq` through SECURITY DEFINER `app_bump_change_seq(workspace_id)`, which re-checks membership and takes the workspace row lock (serialising writers per workspace). The outbox worker runs user-less (`app.worker='1'` with no `app.user_id` bound) and only under that GUC.

## Semantics

- **Time:** instants are RFC 3339 UTC (`start_at`/`end_at`, `created_at` …). Dates are `YYYY-MM-DD` (`start_date`/`due_date`, journal/habit local dates). Display timezone is the workspace `timezone` (IANA, default `Asia/Manila`); date-only values stay dates. Calendar recurrence exceptions (event `data.recurrence.exdates`/`overrides`) are keyed by occurrence date in the event timezone.
- **Money:** `amount_minor` integer + `currency`. Aggregates group by currency and never sum across currencies. Zeros-decimal currencies (e.g. JPY) are enforced client-side and in CSV formatting (`src/lib/money.ts`); the server validates `currency ~ ^[A-Z]{3}$`.
- **Versioning/sync:** `version` is the optimistic-concurrency counter (`baseVersion` required for update/delete/restore/purge/complete/reopen/convert, REST and sync alike; mismatch → `409 version_conflict` with the current item in `error.item`). `change_seq` is the per-workspace sync cursor: every row changed by a mutation (including recurrence spawns, purge referrers, purge tombstones) allocates its **own distinct** seq, so `change_seq > since` paging cannot skip rows. Soft-delete sets `deleted_at`; purge (trash only) deletes the row, cascades links/tags/revisions/habit logs, nullifies referrers' `project_id`/`parent_id`/`content`, scrubs receipts, and writes an `item_purged` outbox tombstone.
- **Retention:** revisions newest 100 per item; activity/audit retained per workspace (no TTL job ships); trash persists until restore or purge (no automatic purge); backups are an operations concern — see [privacy-data-lifecycle.md](privacy-data-lifecycle.md). Document blobs live in the private bucket under `{workspace_id}/documents/{item_id}`; the `documents` row carries `data{filename, contentType, size, sha256}`.

## Migration history

| File | Content |
|---|---|
| 00001_roles.sql | Roles `akashi_owner`/`akashi_app`/`gotrue`, `pgcrypto` |
| 00002_core.sql | `users`, `workspaces`, `user_settings`, `workspace_members` |
| 00003_items.sql | `items` + status/type checks + `project_id` trigger |
| 00004_links_tags.sql | `links`, `tags`, `item_tags` |
| 00005_rest.sql | `revisions`, `habit_logs`, `activity`, `audit_events`, `mutation_receipts`, `outbox` |
| 00006_indexes.sql | List/search/link/revision/activity/outbox indexes |
| 00007_rls.sql | Forced RLS, policies, grants, `app_user_id`/`app_is_member` |
| 00008_lane_c.sql | Journal-date unique index, habit/outbox indexes, worker policy |
| 00009_security_hardening.sql | Owner-only workspace UPDATE, `app_is_owner`, `app_bump_change_seq`, issuer-bound users policies, worker requires no bound user, trigger `search_path` pinned |
| 00010_grants.sql | `DELETE` on revisions (pruning), `UPDATE` on receipts (purge scrub) |
| 00011_project_trigger_exemption.sql | Trigger guards reference *changes*; unchanged `project_id` on UPDATE is exempt |
