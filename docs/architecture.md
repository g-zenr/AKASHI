# Akashi architecture

This is the build contract. Code must match it. If it is wrong or cannot work, change this file in the same commit and say why.

## Shape

One Go modular monolith (`backend/`), one React PWA (`frontend/`), PostgreSQL, a private S3 bucket (MinIO locally, Supabase Storage S3 in production) and Supabase Auth (the real GoTrue image locally). No Redis, no queue service, no AI dependency. Go serves `frontend/dist` when `STATIC_DIR` is set, so local and container deploys are same-origin. In local mode Go reverse-proxies `/auth/v1/*` to GoTrue.

```
browser (React, Dexie, service worker) -> Go API -> PostgreSQL
                                             |----> S3 private bucket
browser -> Supabase Auth (GoTrue) ; Go API verifies JWT through JWKS
```

## Domain model: one item table

Every user record is an **item**. A type registry in Go declares, per type, the collection name, allowed statuses, which promoted columns apply, the Zod-equivalent validation of `data`, and whether revisions are kept. One handler and one command service serve all types. Do not write one repository per module.

Types and collections: `task/tasks`, `note/notes`, `project/projects`, `inbox/inbox`, `event/events`, `journal/journal`, `bookmark/bookmarks`, `document/documents`, `decision/decisions`, `habit/habits`, `goal/goals`, `milestone/milestones`, `expense/expenses`, `learning/learning`, `session/sessions`.

### Tables

- `users(id, issuer, subject, email, created_at)` unique `(issuer, subject)`.
- `user_settings(user_id, theme, locale, default_workspace_id)`.
- `workspaces(id, owner_id, name, kind personal|work|other, timezone default 'Asia/Manila', currency default 'PHP', change_seq bigint, created_at, archived_at)`.
- `workspace_members(workspace_id, user_id, role owner|member)`.
- `items(id uuid, workspace_id, type, title, body text, data jsonb, status, priority smallint, project_id, parent_id, start_at, end_at, start_date, due_date, amount_minor bigint, currency char(3), position double precision, pinned bool, completed_at, archived_at, deleted_at, version int, change_seq bigint, created_at, updated_at, search tsvector generated)`. Unique `(workspace_id, id)`. `project_id` and `parent_id` are composite FKs on `(workspace_id, …)`. `body` is the plain-text projection used by search.
- `links(id, workspace_id, source_id, target_id, relation, label, created_at)`; composite FKs; unique `(workspace_id, source_id, target_id, relation)`; `source_id <> target_id`. Relations: `related`, `references`, `depends_on`, `supersedes`, `attachment`. `depends_on` and `parent_id` reject cycles.
- `tags(id, workspace_id, name, normalized)` unique `(workspace_id, normalized)`; `item_tags(workspace_id, item_id, tag_id)`.
- `revisions(id, workspace_id, item_id, version, title, body, data, actor_id, created_at)`.
- `habit_logs(workspace_id, habit_id, local_date, state done|skip)` PK `(habit_id, local_date)`.
- `activity(id, workspace_id, actor_id, action, item_id, item_type, at)` never stores content.
- `audit_events(id, user_id, workspace_id, action, target, result, at)` insert-only for the runtime role.
- `mutation_receipts(workspace_id, mutation_id, request_hash, result jsonb, created_at)` PK `(workspace_id, mutation_id)`.
- `outbox(id, workspace_id, kind, payload jsonb, state, attempts, next_attempt_at, lease_until, last_error, created_at)`. First consumer: deleting blobs after a purge.

### Database roles and RLS

`akashi_owner` owns tables and runs migrations. `akashi_app` is the runtime role: not an owner, no `BYPASSRLS`, no DDL. RLS is forced on every workspace table. Each request runs in a transaction that does `set_config('app.user_id', …, true)`; policies allow rows only for workspaces where that user is a member.

## Writes

All writes, REST or offline replay, go through one function: `Apply(ctx, workspace, Mutation)` in one transaction:

1. Return the stored result if `(workspace, mutationId)` has a receipt; same id with a different request hash is `409 mutation_reused`.
2. `UPDATE workspaces SET change_seq = change_seq + 1 … RETURNING` (serializes writers per workspace, so the sync cursor has no gaps).
3. Check `baseVersion`; mismatch is `409 version_conflict` with the current item.
4. Validate, write the item, tags, revision, activity and receipt.

`Mutation = {mutationId, op: create|update|delete|restore|complete|reopen, type, id (client uuid), baseVersion, patch}`.

## API

Base `/api/v1`. JSON, camelCase. `Authorization: Bearer <jwt>`. Also `GET /healthz`, `GET /readyz`.

Item JSON: `{id,type,title,body,data,status,priority,projectId,parentId,startAt,endAt,startDate,dueDate,amountMinor,currency,position,pinned,tags:[string],completedAt,archivedAt,deletedAt,version,createdAt,updatedAt}`. Dates are `YYYY-MM-DD`, instants RFC 3339 UTC. Lists return `{items:[…], nextCursor}`; `limit` default 50, max 100; keyset cursor.

Errors: `{error:{code,message,requestId,fields?}}` with 401, 403, 404, 409, 413, 422, 429, 5xx. A foreign or unknown id is 404.

| Route | Notes |
|---|---|
| `GET /config` | public: `{authUrl, anonKey, appName}` |
| `GET, PATCH /me` | profile and settings |
| `GET, POST /workspaces`, `PATCH /workspaces/{ws}` | |
| `GET, POST /workspaces/{ws}/{collection}` | filters `q,status,projectId,parentId,tag,from,to,pinned,archived,trash,sort` |
| `GET, PATCH, DELETE /workspaces/{ws}/{collection}/{id}` | PATCH and DELETE need `version`; DELETE is soft. `Idempotency-Key` header becomes `mutationId` |
| `POST …/{collection}/{id}/restore`, `…/purge` | purge only from trash |
| `POST …/tasks/{id}/complete`, `…/reopen` | recurring task creates the next occurrence once |
| `POST …/inbox/{id}/convert` | `{type}`; idempotent |
| `GET …/notes/{id}/revisions`, `POST …/revisions/{rev}/restore` | restore makes a new revision |
| `GET, POST …/links`, `DELETE …/links/{id}`, `GET …/items/{id}/links` | outgoing and backlinks |
| `GET …/tags` | |
| `GET …/graph?root&depth&type&relation` | at most 200 nodes, 500 edges, depth 3: `{nodes,edges,truncated}` |
| `GET …/search?q&type&tag&cursor` | `{results:[{item,excerpt,rank}],nextCursor}` |
| `GET …/dashboard` | `{today,overdue,upcoming,inboxCount,activeProjects,pinnedNotes}` in workspace timezone |
| `GET …/calendar?from&to` | events (recurrence expanded) and dated tasks; range at most 366 days |
| `GET, PUT, DELETE …/habits/{id}/logs/{date}` | list is `GET …/habits/{id}/logs` |
| `POST …/documents` (multipart), `GET …/documents/{id}/download` | 25 MiB, type allowlist, sha256, attachment disposition |
| `GET …/analytics?from&to`, `GET …/activity`, `GET …/expenses/export.csv` | |
| `POST …/sync/mutations`, `GET …/sync/changes?since` | replay returns a per-mutation result; changes include tombstones |
| `POST …/exports` (zip), `POST …/imports` | manifest with version and checksums |

## Auth

Sign-up is disabled in GoTrue. `AKASHI_OWNER_EMAIL` is the only account the API provisions; a script creates it through the GoTrue admin API. The API verifies signature (JWKS, asymmetric), `iss`, `aud`, `exp`, `sub`. The browser uses the official `@supabase/auth-js` client; tokens live in browser storage, so CSRF does not apply and XSS controls (CSP, no raw HTML) carry the risk.

## Frontend

React, TypeScript strict, Vite, React Router, TanStack Query, Tailwind with local shadcn-style components, lucide, Tiptap, Cytoscape, FullCalendar, Recharts, Dexie, vite-plugin-pwa. Routes are those in master plan section 16, lazy-loaded. A per-type view registry drives shared list, form and detail components. Dark is the first-visit theme. Offline writes use the same `Mutation` shape, stored in Dexie, replayed in order to `sync/mutations`.

## Response shapes for the later modules

Both lanes build to these.

- `GET …/calendar?from&to` -> `{entries:[{itemId,type:"event"|"task",title,startAt?,endAt?,startDate?,endDate?,allDay,recurring,occurrence:"YYYY-MM-DD",status?}]}`. An exception is a PATCH of the event's `data.recurrence` (`rrule`, `exdates:[date]`, `overrides:{date:{title?,startAt?,endAt?}}`).
- `GET …/habits/{id}/logs?from&to` -> `{logs:[{date,state}],streak,longestStreak}`; `PUT …/{date}` body `{state:"done"|"skip"}`; a skip neither breaks nor extends a streak.
- `POST …/documents` multipart fields `file`, `title?`, `projectId?` -> document item with `data:{filename,contentType,size,sha256}`; errors 413 `file_too_large`, 422 `file_type_not_allowed`.
- `GET …/analytics?from&to` -> `{range:{from,to},tasks:{created,completed,completionRate,byDay:[{date,created,completed}]},journalDays,habits:{done,skipped},learningMinutes,expenses:[{currency,incomeMinor,expenseMinor}]}`. `completionRate` is completed / created in range, null when none were created.
- `GET …/activity?type&from&to&cursor` -> `{items:[{id,action,itemId,itemType,title,at,deleted}],nextCursor}` (title joined at read time).
- `GET …/graph` -> `{nodes:[{id,type,title}],edges:[{id,source,target,relation}],truncated}`.
- `POST …/exports` -> `application/zip` (`manifest.json`, `items.json`, `links.json`, `notes/*.md`, `files/*`). `POST …/imports` multipart `file` -> `{imported,skipped,errors:[]}`; importing the same export twice changes nothing.
- Minutes for learning sessions are `data.minutes` (integer >= 0); session `parentId` is the learning item. Goal progress is `data.progress` or, when milestones exist, done/total. Milestone `parentId` is the goal.
