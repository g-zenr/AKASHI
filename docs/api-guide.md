# Akashi API guide

Base path `/api/v1`. JSON, camelCase. Machine-readable contract: [openapi.yaml](openapi.yaml) (OpenAPI 3.1, kept in sync with route registration in `backend/internal/api/server.go`). Every route below was verified against that registration in this pass. Synthetic examples only — no real credentials or personal data.

## Authentication

`Authorization: Bearer <jwt>` on every `/api/v1/*` route except `GET /api/v1/config`, `GET /healthz`, `GET /readyz`. Tokens are GoTrue access tokens verified server-side against JWKS (RS256/ES256/EdDSA only): signature, `iss`, `aud` (`authenticated`), `exp`, and non-empty `sub` are required; tokens with a `role` claim present and not `authenticated`, with `is_anonymous=true`, or with an explicitly unverified `email_verified` are rejected. JWKS responses are cached for their `Cache-Control: max-age` (capped at 1 h); on expiry the key set refreshes even for known `kid`s, and rotated-out keys stop verifying. Sign-up is disabled in GoTrue; the API provisions only `AKASHI_OWNER_EMAIL` on first sign-in (`403 not_provisioned` otherwise). In local mode Go reverse-proxies `/auth/v1/*` to GoTrue; production config fails fast without https issuer/JWKS/public URLs, `sslmode=require|verify-full`, no local proxy, and non-wildcard CORS origins.

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:8080/auth/v1/token \
  -H 'Content-Type: application/json' \
  -d '{"email":"owner@akashi.local","password":"<from your .env>","grant_type":"password"}' | jq -r .access_token)
curl -s http://127.0.0.1:8080/api/v1/me -H "Authorization: Bearer $TOKEN"
```

## Errors

All errors use one shape (`backend/internal/httpx`): `{"error":{"code","message","requestId","fields"?,"item"?}}`. `requestId` echoes a valid UUID `X-Request-Id` request header or a fresh one; every response carries `X-Request-Id`. Statuses: 401 unauthenticated, 403 forbidden (including `not_provisioned`), 404 unknown/foreign/deleted (no existence oracle), 409 conflicts (`version_conflict` with the current item in `error.item`, `mutation_reused`, `not_in_trash`, `not_completed`, `already_converted`, `link_exists`, `id_conflict`), 413 body too large, 422 validation (per-field messages in `error.fields`), 429 rate limited (`Retry-After: 60`), 502 `storage_unavailable`, 500 sanitized `internal_error`. Request bodies are capped at 1 MiB (documents 32 MiB at the edge with a 25 MiB file limit; imports 128 MiB) and every API request runs under a 30 s deadline (5 min for uploads/downloads/imports).

## Rate limits

In-process token buckets by client IP (IPv6 bucketed by /64; `X-Forwarded-For` never trusted): API 600 burst refilling over 10 s; auth proxy 60/min; password/refresh grants `POST /auth/v1/token` burst 5 refilling 5/min/IP with a separate limiter. Known limitation BD-03: password and refresh grants share that login bucket, so frequent refreshes from several devices behind one NAT can lock out sign-in for about a minute. GoTrue-side `GOTRUE_RATE_LIMIT_*` values are pinned in `compose.yaml`.

## Pagination and filters (item lists)

`GET …/{collection}` returns `{items:[…], nextCursor}`; `limit` default 50, max 100; keyset cursor (opaque, tied to the `sort`). Filters: `q` (full-text over title/body), `status` (comma-separated, validated per collection), `projectId`/`parentId` (UUID or `null`), `tag` (normalized), `from`/`to` (`YYYY-MM-DD`, matched against due/start/instant dates), `pinned`, `archived`, `trash`, `sort` (e.g. `-updatedAt` default; unsupported sorts → 422). Archived items are excluded by default unless `archived=true`; trashed items only with `trash=true`.

## Item JSON

```json
{"id":"…","type":"task","title":"Review chapter","body":"","data":{},
 "status":"todo","priority":0,"projectId":null,"parentId":null,
 "startAt":null,"endAt":null,"startDate":null,"dueDate":"2026-12-14",
 "amountMinor":null,"currency":null,"position":null,"pinned":false,
 "tags":["research"],"completedAt":null,"archivedAt":null,"deletedAt":null,
 "version":1,"createdAt":"2026-12-14T09:00:00Z","updatedAt":"2026-12-14T09:00:00Z"}
```

Dates are `YYYY-MM-DD`; instants RFC 3339 UTC. Collections: `tasks`, `notes`, `projects`, `inbox`, `events`, `journal`, `bookmarks`, `documents`, `decisions`, `habits`, `goals`, `milestones`, `expenses`, `learning`, `sessions`.

## Writes, idempotency, concurrency

All item writes (REST and offline replay) go through one service, `Apply(ctx, workspace, Mutation)` in one transaction: (1) receipt replay — same `(workspace, mutationId)` with the same request hash returns the stored result (HTTP 200 + `Idempotency-Replayed: true`); same id with a different hash → `409 mutation_reused`; (2) workspace `change_seq` allocation via `app_bump_change_seq` (serialises writers; every additionally changed row — recurrence spawn, purge referrers, purge tombstone — gets its own distinct seq); (3) `baseVersion` check — required for update/delete/restore/purge/complete/reopen/convert (REST and sync alike), mismatch → `409 version_conflict` with current item; (4) validate (including references), then write item/tags/revision/activity/receipt. Newest 100 revisions kept. Purge scrubs purged content from stored receipts.

`Mutation = {mutationId, op: create|update|delete|restore|complete|reopen|purge|convert, type, id?, baseVersion?, patch?, targetType?}`. REST sends `Idempotency-Key` header (becomes `mutationId`) and `version` in the body (or `X-Version` header / `?version=`). Recurring-task completion spawns the next occurrence exactly once (idempotent by `data.recurrenceSpawnedFor`; PATCH-to-`done` uses the same path), and a spawn never copies a dangling `project_id`/`parent_id`.

```bash
curl -s -X POST http://127.0.0.1:8080/api/v1/workspaces/$WS/tasks \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: 11111111-1111-4111-8111-111111111111" \
  -d '{"title":"Synthetic task","dueDate":"2026-12-14","tags":["demo"]}'
# 201 the first time; replaying the identical request returns 200 + Idempotency-Replayed.
curl -s -X PATCH http://127.0.0.1:8080/api/v1/workspaces/$WS/tasks/$ID \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"title":"Renamed","version":1}'   # stale version -> 409 version_conflict + error.item
```

## Routes

| Route | Behaviour |
|---|---|
| `GET /healthz` / `GET /readyz` | Liveness (no dependencies) / readiness (DB ping, cached 2 s) |
| `GET /api/v1/config` | Public `{authUrl, anonKey, appName}`; never reflects untrusted `Host` |
| `GET,PATCH /api/v1/me` | Profile + settings (theme, locale, defaultWorkspaceId) |
| `GET,POST /api/v1/workspaces`; `PATCH /api/v1/workspaces/{ws}` | List/create; patch is owner-only (members → 403) |
| `GET,POST …/workspaces/{ws}/{collection}` | List/create items (filters above) |
| `GET,PATCH,DELETE …/{collection}/{id}` | Read (deleted → 404 unless `?trash=true`); PATCH/DELETE require `version`; DELETE is soft (trash) |
| `POST …/{collection}/{id}/restore` / `…/purge` | Restore validates references (422 if project/parent trashed/invalid — restore those first, else `409 not_in_trash`); purge only from trash, scrubs receipts, emits sync tombstone |
| `POST …/tasks/{id}/complete` / `…/reopen` | `version` required; reopen when not done → `409 not_completed`; recurring complete spawns once |
| `POST …/inbox/{id}/convert` | Body `{type, version}` (BD-04: architecture table says `{type}`, server requires `version`); same target replays, different target → `409 already_converted`; accepted targets task/note/project |
| `GET …/notes/{id}/revisions`; `POST …/revisions/{rev}/restore` | Paginated newest-first (`limit`/`cursor`), newest 100 kept; restore creates a new revision (optional `version` = expected current) |
| `GET,POST …/links`; `DELETE …/links/{id}`; `GET …/items/{id}/links` | Relations `related, references, depends_on, supersedes, attachment`; duplicates → `409 link_exists`; `depends_on` cycles → 422; writes serialised per workspace; each direction paginated separately |
| `GET …/tags` | Tags with item counts, sorted by normalized name, paginated |
| `GET …/graph?root&depth&type&relation` | `{nodes, edges, truncated}`; at most 200 nodes, 500 edges, depth 0–3 |
| `GET …/search?q&type&tag&cursor` | `{results:[{item, excerpt, rank}], nextCursor}`; `q` required; archived/deleted excluded |
| `GET …/dashboard` | `{today, overdue, upcoming, inboxCount, activeProjects, pinnedNotes, timezone, date}` in workspace timezone; buckets capped at 200 rows. **BD-01:** the three date buckets match dated items of *any* type, not only tasks |
| `GET …/calendar?from&to` | `{entries:[…]}` (events with recurrence expanded in their timezone + dated tasks); range required, ≤366 days |
| `GET …/habits/{id}/logs?from&to`; `PUT,DELETE …/logs/{date}` | `{logs:[{date,state}], streak, longestStreak}`; PUT body `{state:"done"\|"skip"}`; skip neither breaks nor extends |
| `POST …/documents` (multipart) | File field `file`, optional `title`, `projectId`, `id`; 25 MiB; sniffed-type allowlist (pdf, text/plain, text/markdown, text/csv, png/jpeg/gif/webp); sha256 stored; errors `413 file_too_large`, `422 file_type_not_allowed`; JSON create makes an `uploading` placeholder |
| `GET …/documents/{id}/download`; `POST …/finalize` | Download always `Content-Disposition: attachment` (never inline); finalize re-hashes the stored blob and flips `uploading → ready` (mismatch → `failed`) |
| `GET …/analytics?from&to` | `{range, tasks{created,completed,completionRate,byDay}, journalDays, habits{done,skipped}, learningMinutes, expenses[{currency,…}]}`; defaults to last 30 days in workspace TZ; range ≤366 days |
| `GET …/activity?type&from&to&cursor` | `{items:[{id,action,itemId,itemType,title,at,deleted}], nextCursor}`; title joined at read time |
| `GET …/expenses/export.csv` | Formula-injection-safe CSV; `amount_minor` integers + exact decimal column |
| `POST …/exports`; `POST …/imports` | Export → `application/zip` (`manifest.json` v1 with sha256 checksums, `items.json`, `links.json`, `habit_logs.json` when present, `notes/*.md`, `files/*`); >100000 items → `422 export_too_large`. Import verifies all checksums before any write, enforces zip-slip/bomb limits, is idempotent, returns `{imported, skipped, errors[]}` |
| `POST …/sync/mutations`; `GET …/sync/changes?since&limit` | Batch ≤100 mutations; `{results:[{mutationId, status: applied\|replayed\|error, item?, error?}]}` (independent per entry); changes `{changes:[{changeSeq, item}], nextSince}` include soft-delete + purge tombstones |

Calendar entries: `{itemId, type:"event"|"task", title, startAt?, endAt?, startDate?, endDate?, allDay, recurring, occurrence:"YYYY-MM-DD", status?}`. A single-occurrence exception is a PATCH of the event's `data.recurrence` (`rrule`, `exdates:[date]`, `overrides:{date:{title?, startAt?, endAt?, startDate?, endDate?}}`).

## Worked sync example

```json
POST /api/v1/workspaces/{ws}/sync/mutations
{"mutations":[{"mutationId":"…","op":"update","type":"task","id":"…","baseVersion":3,"patch":{"title":"Renamed offline"}}]}
→ {"results":[{"mutationId":"…","status":"applied","item":{…,"version":4}}]}

GET /api/v1/workspaces/{ws}/sync/changes?since=41&limit=50
→ {"changes":[{"changeSeq":42,"item":{…}}],"nextSince":42}
```
