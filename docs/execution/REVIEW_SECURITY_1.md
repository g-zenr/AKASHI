# Security review 1 — backend, database, compose, scripts

Reviewer stance: fresh, skeptical, read-only except this file.
Commit reviewed: `95925c1` ("Add the Akashi Go API, database schema, auth and local stack").
Scope per brief: `AGENTS.md`, `docs/architecture.md`, `docs/execution/MASTER_PLAN.md` §8 (lines 309–315)
and §21 (lines 654–682), plus HEAD-tracked `backend/internal/`, `database/`, `compose.yaml`, `scripts/`.
Supporting spot-checks only where a finding needs them: `backend/cmd/api/main.go`,
`infrastructure/api/Dockerfile`, `.env.example`, and two test files. Citations were re-verified
against `git show HEAD:<path>` after unrelated working-tree edits (new routes by another agent)
appeared mid-review; those half-written files (`backend/internal/storage/`, `store/outbox.go`,
`database/migrations/00008_lane_c.sql`, modified `handlers_items.go`/`server.go`/`config.go`/
`registry.go`/`apply.go`) were **ignored** as instructed.

Verdict up front: **no Critical/High unauthenticated or cross-workspace bypass was traced in the
HEAD API paths.** The owner-only gate, JWT verification core, RLS enablement, composite FKs, and
the parameterized-query discipline are basically sound (details under "Checked, no issue found").
The findings below are the real defects I could trace: one sync-integrity loss (Medium), two
conditional/latent Mediums whose preconditions are stated, and a tail of Low/Medium-Low
authenticated-DoS, race, retention, and hardening issues. Nothing here is style.

Severity assumes the brief's threat model (§8/§21): a designated owner as primary user, possibly
seeded extra members (`workspace_members.role='member'` exists in schema/tests), workspaces as the
isolation boundary, hostile-bearer-token holders, and a hostile network in production.

---

## Findings

### 1. Medium — sync cursor silently loses changes that share one `change_seq`

- **Location:** `backend/internal/store/apply.go:111-116` (one seq bump per mutation),
  `apply.go:241-254` (`insertItem` reuses `s.wsSeq`), `apply.go:613-618` (recurring next
  occurrence inserted with the same seq), `apply.go:683-696` (purge nullifies referrers and writes
  the tombstone with the same seq), `backend/internal/api/handlers_misc.go:644-671`
  (`change_seq > $since`), `handlers_misc.go:700-709` (`nextSince` = last returned seq).
- **Traced sequence:** complete a recurring task. The completed task and the newly spawned
  occurrence both get `change_seq = N`. A client calls
  `GET /workspaces/{ws}/sync/changes?since=N-1&limit=1`. It receives the lower-id item,
  `nextSince = N`. The next call uses `change_seq > N`, so the second item at seq `N` is never
  delivered. The same loss hits purge: the tombstone and every nullified referrer share one seq
  (`apply.go:690-695`), so a page boundary inside that group drops a referrer update or the
  tombstone. With the default limit the boundary must fall inside a 2–3 row group; with
  `limit=1` it is deterministic. The offline client permanently diverges (phantom/missing
  occurrence, dangling `projectId`/`parentId`).
- **Fix:** make the cursor a tuple `(change_seq, id)` (items sorted `change_seq, id`; tombstones
  need their own tiebreak id, e.g. outbox id) and return that tuple as `nextCursor`, like the
  activity cursor at `handlers_misc.go:446-464` already does. Or allocate a distinct seq per
  changed row within the transaction. Add a regression test: recurring-complete and
  purge-with-two-referrers, paged with `limit=1` to exhaustion.

### 2. Medium — production transport/config is not fail-fast; HTTP JWKS enables token forgery

- **Location:** `backend/internal/config/config.go:112-163` (`Validate` — no production checks
  for scheme of `AUTH_ISSUER`/`AUTH_JWKS_URL`/`PUBLIC_APP_URL`, no DB `sslmode`, no ban on
  `LocalAuthProxy` in production; only `LOG_LEVEL=debug` is rejected for production), and
  `compose.yaml:118` (`LOCAL_AUTH_PROXY: "true"` unconditionally, even if `APP_ENV=production`).
- **Traced sequence:** deploy with `APP_ENV=production` and `AUTH_JWKS_URL=http://auth.example/…`
  (nothing rejects this). An attacker with network position between API and JWKS serves their own
  JWKS with an RS256 keypair and `kid=K`. They mint
  `{iss, aud:"authenticated", sub:<owner sub>, email:<owner>, exp:+1y}` signed with that key.
  `auth.Verifier` (`backend/internal/auth/auth.go:220-238`) verifies signature against the fetched
  JWKS, passes iss/aud/exp/sub, and `protect` → `EnsureUser` (`store/store.go:238`) finds the
  existing owner row by `(issuer, subject)`. Full API access as owner. The same gap class covers a
  plaintext production `DATABASE_URL` (credentials + data on the wire) and the always-on GoTrue
  proxy (`compose.yaml:118`) exposing `/auth/v1/*` on the API origin in a production-shaped
  compose deployment. Precondition is operator misconfiguration + network position; the defect is
  that `Validate` is the place §5.3/§21.1 require it to fail fast, and it doesn't. (The shipped
  local defaults are internal `http://auth:9999`, which is fine on the compose network.)
- **Fix:** in `Validate`, when `Env=="production"`: require `https` for issuer, JWKS URL and
  public URL; require `sslmode=require|verify-full` (or an explicit local-socket exception);
  reject `LocalAuthProxy=true`; reject wildcard/empty `AllowedOrigins`. In `compose.yaml`, pass
  `LOCAL_AUTH_PROXY` through from the environment instead of hardcoding `"true"`.

### 3. Medium (latent) — RLS policies are weaker than the API checks they are supposed to backstop

- **Location:** `database/migrations/00007_rls.sql:96-98` (workspaces UPDATE:
  `USING (owner_id = app_user_id() OR app_is_member(id))` with same `WITH CHECK`),
  `00007_rls.sql:102-103` (workspace_members INSERT:
  `WITH CHECK (user_id = app_user_id() OR app_is_member(workspace_id))`), grants at
  `00007_rls.sql:39-40`; users policies `00007_rls.sql:81-87` key on `app.subject` only and ignore
  issuer; trigger function without pinned `search_path` at
  `database/migrations/00003_items.sql:67-77`.
- **Traced sequences (SQL as `akashi_app`, the runtime role):**
  1. A plain **member** runs
     `UPDATE workspaces SET owner_id = <self> WHERE id = <member's workspace>` — `USING` passes
     via `app_is_member`, `WITH CHECK` passes via membership. The Go handler
     (`handlers.go:374-377`) adds an owner-role check, so this is **not reachable through current
     routes**; it defeats the stated RLS defense-in-depth if any future handler forgets the check.
  2. Any authenticated DB session runs
     `INSERT INTO workspace_members VALUES (<any workspace>, <self>, 'owner')` —
     `user_id = app_user_id()` satisfies `WITH CHECK` regardless of the target workspace.
     Self-join to any workspace as owner, at SQL level. No current route inserts memberships with
     caller-supplied ids (only `store.go:272` and `handlers.go:332`, both server-derived), so again
     latent — but the policy is exactly the backstop §21.1 asks for ("runtime cannot…", "test
     pooled connection reuse", negative tests per domain).
  3. `users` policies admit by `subject` alone; the API query adds `issuer=$cfg`
     (`store.go:238`), the policies don't. A second issuer reusing a subject string would be
     visible/updatable in a raw `akashi_app` session.
- **Fix:** workspaces UPDATE policy → owner only
  (`USING/WITH CHECK (owner_id = app_user_id())`; members keep SELECT). Members INSERT → require
  an owner-check helper (e.g. SECURITY DEFINER `app_is_owner(ws)`) plus allow the bootstrap case
  where the workspace's `owner_id = app_user_id()` and no members exist yet. Add an `app.issuer`
  GUC (set in `BeginTx` from config) to the users policies. Pin
  `SET search_path = pg_catalog, public` on `items_project_is_project()`. Add negative RLS tests
  executed as `akashi_app` for member-update-workspace and self-join attempts.

### 4. Medium-Low — JWT validation trusts role/email claims it never checks; JWKS cache never expires

- **Location:** `backend/internal/auth/auth.go:19-23` (`Claims.Role` captured, never read —
  verified by grep: no use of `claims.Role`, `is_anonymous`, `email_verified` anywhere in
  `backend/internal`), `auth.go:220-238` (iss/aud/exp/methods/sub only),
  `auth.go:175-182` + `auth.go:107-111` (`fetchedAt` is assigned at `auth.go:109` and declared at
  `auth.go:34`, never read; `keyFor` returns cached keys indefinitely; refresh happens only for an
  unknown `kid`, `auth.go:193-209`), `backend/internal/store/store.go:241-256` (provisioning and
  email overwrite trust `claims.Email`).
- **Traced sequences:**
  1. Role confusion: a token signed by the real key with
     `{iss, aud:"authenticated", sub:<seeded member or owner sub>, role:"service_role", email:<owner>}`
     is accepted identically to an authenticated-user token. Today this is blocked only
     incidentally: the setup-minted service/anon keys in `scripts/setup.mjs:111-112` carry **no
     `sub`**, and `auth.go:235` rejects empty-subject (the existing test at
     `integration_test.go:494-499` covers only that no-sub shape). If the production provider ever
     issues a sub-bearing non-`authenticated` token (service role, anon, anonymous sign-in), the
     API has no second line. Provisioning likewise trusts the unverified `email` claim with no
     verified-email signal checked.
  2. Rotation defeat: keys are cached at startup and refreshed only on unknown `kid`. Rotate out a
     compromised signing key K1→K2 at GoTrue; an attacker holding K1 mints tokens with `kid=K1`
     and far-future `exp`. The running verifier still has K1 cached, never refreshes (kid is
     "known"), and accepts until process restart or an unrelated unknown-kid token arrives after
     the 1-minute cooldown.
- **Fix:** reject tokens whose `role` claim is present and != `"authenticated"` (and reject
  `is_anonymous=true` if present); for first-time provisioning, require the provider's
  verified-email signal where available. Give the JWKS cache a TTL (honor `Cache-Control: max-age`,
  capped, e.g. ≤1h): refresh when stale even for known kids, and drop keys absent from a refreshed
  JWKS after a short grace period.

### 5. Medium-Low — auth rate limit permits 60 password guesses/sec; bucket wipe resets quotas

- **Location:** `backend/internal/api/server.go:51-52`
  (`limiterAuth = newRateLimiter(60, time.Second)` → burst 60, refill 60/s sustained),
  `server.go:294-299` (rate = burst/window), `server.go:302-324` (`Allow`; at `server.go:308-310`
  the entire bucket map is discarded once it exceeds 10,000 entries), `server.go:254-260`
  (`clientIP` = `RemoteAddr` host; `X-Forwarded-For` is ignored — no header-spoof bypass found,
  see checked section). `compose.yaml:34-50` sets no GoTrue-side rate limits.
- **Traced sequences:** (a) `POST /auth/v1/token?grant_type=password` through the proxy at a
  sustained 60/s from one IP ≈ 216k guesses/hour against the single owner account (email is the
  predictable default `owner@akashi.local`, `compose.yaml:120`), limited only by whatever
  unverified GoTrue defaults exist. (b) Exhaust your bucket, then connect from >10,000 distinct
  source addresses (trivial with an IPv6 /64 of privacy addresses): the next new key wipes the
  map and your original IP gets a fresh burst. IPv6 rotation alone already gives each address its
  own 600-burst API bucket.
- **Fix:** drop the auth limiter to login-appropriate values (e.g. burst 5, refill ~5/min/IP) and
  set GoTrue's own `GOTRUE_RATE_LIMIT_*` envs in compose; evict expired/LRU buckets instead of
  wiping all; consider keying IPv6 buckets by /64. Keep ignoring `X-Forwarded-For` unless the
  peer is a trusted proxy.

### 6. Low-Medium — several authenticated lists/graph walks are unbounded; GETs have no deadline

- **Location:** `backend/internal/api/handlers_links.go:344-368` (revisions: no `LIMIT`),
  `handlers_links.go:190-206` (links list: no `LIMIT`), `handlers_links.go:257-284` (item links:
  both directions unbounded), `handlers_links.go:295-321` (tags: all rows + COUNT join),
  `backend/internal/api/handlers_misc.go:110-149` (graph root walk: neighbor `SELECT … UNION …`
  has no `LIMIT`; `loadNode` runs per unseen neighbor at `handlers_misc.go:137-147` even after the
  200-node cap stops storing), `backend/internal/api/handlers_misc.go:349-367` (dashboard caps rows
  at 200/bucket but selects full `body`+`data` per item), `backend/internal/api/server.go:189-195`
  (request timeout applied only to POST/PATCH/PUT/DELETE — GET handlers run unbounded).
  Retention side: every update of a revisioned type inserts a revision with no cap
  (`backend/internal/store/apply.go:203-214`); bodies may be 200k chars (`apply.go:986-988`).
- **Traced sequences (workspace member):** PATCH a note's title 50k times (creates 50k revisions),
  then `GET …/notes/{id}/revisions` loads and encodes every body in one response. Link one hub
  item to 50k items, then `GET …/graph?root={hub}&depth=1` performs 50k sequential `loadNode`
  queries in a single deadline-free request, holding a pooled connection. `GET …/links` and
  `GET …/tags` similarly return whole-table results. Self-inflicted for a lone owner, but a seeded
  member can hang/OOM the owner's API and exhaust DB storage via revision bloat.
- **Fix:** cursor/`LIMIT 100` on revisions, links, tags and item-links (same `parseLimit` pattern
  already used elsewhere); cap graph neighbor fetch at remaining budget + 1 and break out once
  truncated; add a revision retention/prune policy; apply the request timeout context to GET API
  routes too; consider light dashboard projections (no `body`) for list buckets.

### 7. Low-Medium — purge does not erase content retained in `mutation_receipts`

- **Location:** `backend/internal/store/apply.go:143-146` (full result JSON stored per mutation),
  `database/migrations/00005_rest.sql:47-54` (`mutation_receipts.result jsonb`),
  `apply.go:86-97` (replay returns the stored result before any item fetch),
  `apply.go:698-713` (`doPurge` deletes the item — revisions/links/tags cascade — but never touches
  receipts).
- **Traced sequence:** create a note containing secret text with mutation `M` (receipt stores the
  full item JSON incl. body). Delete + purge the note, reasonably expecting erasure. The body
  remains in `mutation_receipts.result` indefinitely (also copied into backups). Replaying the
  original create request (`POST …/notes` with the same `Idempotency-Key: M` and identical patch,
  hashes match per `apply.go:36-55`) returns the purged body with HTTP 200. Practical disclosure
  needs the exact original request, so this is a retention/erasure defect, not an easy leak —
  but it defeats the documented purge contract (§8: explicit permanent-deletion behavior).
- **Fix:** on purge, scrub/delete receipts whose `result->>'id'` equals the purged id (or store a
  redacted/minimal result for revisioned/content-bearing ops); add receipt TTL/pruning; document
  backup retention interplay.

### 8. Low-Medium — optional `baseVersion` on command endpoints enables stale recurrence duplicates and a lost spawn

- **Location:** `backend/internal/api/handlers_items.go:234-240` (`itemSimpleOp` passes
  `extractVersion` which may be nil), `backend/internal/store/apply.go:183-194`
  (`checkBase(required=false)` returns nil), callers `doRestore` (`apply.go:563`),
  `doComplete` (`apply.go:599`), `doReopen` (`apply.go:647`), `doPurge` (`apply.go:675`) — all
  optional; sync path by contrast already requires it (`handlers_misc.go:601-603`).
  Recurrence guard `apply.go:602-604`, spawn `apply.go:613-625`, reopen clears completion
  `apply.go:653-667`, PATCH-to-done bookkeeping `apply.go:474-483`.
- **Traced sequences:** (a) Complete recurring task T (spawns occurrence #2, dates derived from
  T's anchor). Reopen T (status todo, `completedAt=nil`). Complete T again — the
  `status=="done"` guard no longer applies, so a **second** next occurrence is spawned with the
  same anchor dates under a new UUID. (b) Complete T via `PATCH {status:"done"}` instead of the
  complete endpoint: `doUpdate` sets `completedAt` (`apply.go:478-479`), so a later
  `POST …/complete` hits the early return (`apply.go:602-604`) and **never spawns** the next
  occurrence. (c) A stale client completing/reopening/restoring/purging with no version applies
  to whatever the current version is, silently overwriting a concurrent member's edit intent.
- **Fix:** require `baseVersion` on restore/purge/complete/reopen/convert REST calls (mirror the
  sync validator). Make recurrence spawn idempotent by construction: record
  `spawnedOccurrenceId`/occurrence date on the source item (unique partial index or unique
  `(workspace_id, source recurrence instance)`) and check it before inserting; route
  PATCH-to-done for recurring tasks through the same spawn logic or forbid status-done patches on
  recurring tasks.

### 9. Low — restore and recurrence-insert bypass reference validation

- **Location:** `backend/internal/store/apply.go:558-586` (`doRestore` — no
  `validateItem`/`validateReferences`, contrast `doUpdate` at `apply.go:486-491`),
  `apply.go:613-618` (next occurrence `insertItem` with copied `projectId`/`parentId`, no
  validation), project trigger `database/migrations/00003_items.sql:70-73` (rejects deleted
  projects).
- **Traced sequences:** (a) Trash child C (project P). Trash P. Restore C: succeeds with
  `projectId → deleted P`: the update fires the trigger and fails with a raw DB error →
  500 and C is stuck in trash until P is restored. With a **parent** instead of a project (no
  trigger), restore succeeds pointing at a trashed parent — the "parent is deleted" rule enforced
  on create/update (`apply.go:306-307`) is silently violated. (b) Trash the project of a recurring
  task, then complete it: inserting the next occurrence trips the project trigger, the whole
  complete transaction rolls back — the task can neither complete nor spawn until the project is
  fixed. A trashed parent instead inserts cleanly, giving the new occurrence a deleted parent.
- **Fix:** run `validateReferences` (and `validateItem`) in `doRestore` and before inserting the
  next occurrence; map trigger failures through `mapDBErr` instead of returning raw errors
  (500s) at `apply.go:572-574`. Decide product semantics explicitly: block, or null the dangling
  reference with a versioned change (as purge does at `apply.go:683-689`).

### 10. Low — races: concurrent duplicate mutations, link-cycle TOCTOU, first-login provisioning

- **Location:** receipt check before workspace lock `apply.go:86-99` vs lock `apply.go:111-116`,
  receipt insert `apply.go:143-146`, PK `00005_rest.sql:53`; link creation
  `handlers_links.go:100-126` (cycle check → insert in a plain `workspaceTx`, no workspace row
  lock, no `change_seq` bump — `handlers.go:89-111`), link delete `handlers_links.go:222` (same);
  sync changes serve only items + purge tombstones (`handlers_misc.go:644-671`), so link writes are
  invisible to sync clients; provisioning select-then-insert `store/store.go:238-266` against
  unique `(issuer, subject)` (`00002_core.sql:9`).
- **Traced sequences:** (a) Two parallel identical `POST …/tasks` with the same
  `Idempotency-Key`, no client item id: both pass the receipt check before either commits; the
  second blocks on the workspace lock, inserts a *different* item, then hits the receipt PK →
  raw error → REST 500 (`handlers_items.go:91-99`) or a sync `internal_error` entry
  (`handlers_misc.go:559-563`). No duplicate effect (tx rolls back), but a normal lost-response
  retry overlapping the original gets a spurious failure instead of the replayed result the
  contract promises. (For update ops the same race surfaces as a spurious 409.) (b) Two members
  concurrently create `depends_on` links A→B and B→A: both cycle checks pass (neither sees the
  other's uncommitted row), both insert — a dependency cycle the check exists to prevent.
  (c) Two parallel first-ever logins for the owner: one commits its `users` row, the other fails
  the unique insert → 500 from `protect` (`server.go:356-358`); it succeeds on retry.
- **Fix:** re-check the receipt **after** acquiring the workspace lock (or catch the receipt PK
  conflict, roll back, and re-read the receipt as a replay). Serialize link writes the same way
  `Apply` does (workspace row lock + `change_seq` bump) and include link changes/deletions in the
  sync-changes stream (or explicitly document links as non-synced). Provision with
  `INSERT … ON CONFLICT (issuer, subject) DO NOTHING` then re-select.

### 11. Low — trusted `Host`/`X-Forwarded-Proto` headers; unauthenticated `/readyz` DB ping; auth-proxy responses lack `no-store`

- **Location:** `backend/internal/api/server.go:216-218` (HSTS emitted when
  `X-Forwarded-Proto: https` from any direct client), `server.go:402-412` (`GET /api/v1/config`
  returns `authUrl = scheme://r.Host` with scheme from the same spoofable header),
  `server.go:386-398` (`/readyz` does a pool `Ping` per call; `server.go:262-273` rate limiting
  covers only `/api/v1/` and `/auth/v1/`, and `/readyz` is public at `server.go:100`),
  `server.go:219-221` (`Cache-Control: no-store` only for `/api/`), auth proxy at
  `server.go:54-71`/`426-432` (no added cache header for `/auth/v1/*` token/user responses).
- **Traced sequences:** `curl -H 'Host: evil.example' -H 'X-Forwarded-Proto: https'
  http://127.0.0.1:8080/api/v1/config` → `{"authUrl":"https://evil.example",…}` plus an HSTS
  header, from a two-line unauthenticated request. Impact is limited (a caller choosing its own
  origin; browsers ignore HSTS received over plain HTTP) — the realistic victim path needs DNS
  rebinding of the local stack — so Low, but the config endpoint should not reflect caller headers.
  Separately, an unauthenticated loop against `/readyz` forces unbounded DB pings (ping = pool
  checkout) with no limiter applied. And `GET /auth/v1/user` responses through the proxy (email,
  metadata) get no `no-store`, unlike every `/api/` response.
- **Fix:** derive `authUrl` origin from configured `PUBLIC_APP_URL` (or an allowlist), honor
  `X-Forwarded-Proto` only from configured trusted proxies; cache the readiness ping for a few
  seconds and/or rate-limit `/readyz`; set `Cache-Control: no-store` for `/auth/v1/` too.

### 12. Low — secret handling in scripts and startup errors

- **Location:** `scripts/env.mjs:28-42` (`writeEnvFile` → `writeFileSync` with no `mode`),
  `scripts/setup.mjs:104` (private RSA JWK), `setup.mjs:69-71,111-112` (DB passwords, owner login
  password, service-role key all land in `.env`), `backend/internal/config/config.go:121-122`
  (`DATABASE_URL invalid: %w` wrapping `url.Parse` error), `scripts/test-integration.mjs:44-54`
  (superuser/app passwords, `SERVICE_ROLE_KEY`, `GOTRUE_JWT_KEYS` passed as `docker run -e`
  argv), `database/init/01-init.sh:8-10` (passwords interpolated into quoted SQL literals;
  comment at `01-init.sh:3-4` admits safety only because setup generates hex).
- **Traced sequences:** (a) On a shared Linux host, `npm run setup` creates `.env` with the default
  umask (0644): every local user can read it and extract the `akashi_owner` password
  (BYPASSRLS + CREATEROLE), the GoTrue RSA private JWK (mint arbitrary owner tokens), the
  service-role key (GoTrue admin: list users to learn the owner `sub`, per the pattern at
  `setup.mjs:148-152`), and the owner login password. (b) Start the API with a malformed
  `DATABASE_URL` containing a password and an invalid port/escape: `url.Parse` fails and the
  wrapped error — Go's `*url.Error` formats as `parse "<full URL>": …`
  (`GOROOT/src/net/url/url.go:40`, verified) — is printed to stderr at startup
  (`backend/cmd/api/main.go:21-23`, supporting spot-check), putting the DB password in container
  logs. (c) While integration tests run on Linux/macOS, any local process can read the superuser
  password and signing keys from the `docker run` argv. (d) An operator-supplied (non-hex)
  password containing `'` breaks init SQL or, crafted, injects statements during fresh-volume
  init as the superuser — precondition is control of `.env`, hence Low.
- **Fix:** write `.env` with mode `0600` and chmod existing files; sanitize the `DATABASE_URL`
  parse error (don't `%w` a `*url.Error`, or redact before logging); pass test secrets via an
  `--env-file` (0600 temp) instead of argv; quote init-script passwords with psql variables
  (`-v pw="$VAR"` + `:'pw'pen`) instead of shell interpolation.

---

## Checked, no issue found (traced in code)

- **JWT core:** asymmetric-only algorithm allowlist (`RS*`/`ES*`/`EdDSA`, `auth.go:224`), keyfunc
  type-switches on the signing method (`auth.go:187-192`), issuer/audience/expiration-required
  enforced by the parser (`auth.go:220-226`), empty `sub` rejected (`auth.go:235-237`), JWKS body
  capped at 1 MiB with a 5s client timeout (`auth.go:44,84`), unknown-`kid` refresh rate-limited
  to 1/min (`auth.go:198-209`). No `alg=none`/HS256 confusion path into the API verifier.
  Remaining claim gaps are Finding 4.
- **Owner-only onboarding (the EnsureUser logic itself):** new subjects require
  `email == AKASHI_OWNER_EMAIL` and fail closed when the owner email is unset
  (`store.go:255-256`); comparison is ASCII-lowercased (`store.go:289-306`); existing-row email
  sync (`store.go:241-245`) changes only the stored email — all authorization is by internal
  user/workspace-membership ids, and `ctxEmail` is set but never read. Signup is disabled in the
  shipped stack (`compose.yaml:43` `GOTRUE_DISABLE_SIGNUP`), and the proxy test expects GoTrue 422
  for `POST /auth/v1/signup` (`integration_flows_test.go:820-826`, read-only check). No direct
  bypass (e.g. via whitespace/case, empty email, or issuer juggling) was traced; residual risk is
  the claim-trust issue in Finding 4 and the first-login race in Finding 10.
- **RLS mechanics:** FORCE RLS on every table (`00007_rls.sql:52-79`); `akashi_app` has no
  `BYPASSRLS`, no DDL, and only the grants at `00007_rls.sql:37-50`; config rejects obvious
  owner/superuser `DATABASE_URL`s (`config.go:123-127`). SECURITY DEFINER helpers pin
  `search_path` and set `row_security=off` only for the membership read
  (`00007_rls.sql:9-32`), `EXECUTE` revoked from PUBLIC. `app.user_id`/`app.subject` GUCs are
  transaction-local (`store/store.go:43`) and set exclusively from server-verified identity —
  grep found no route that lets caller input reach `set_config` (the only other hit is an
  untracked half-written file, ignored per brief). Every handler goes through
  `beginTx`/`workspaceTx`/`Apply`; the only direct pool use is the readiness ping.
  Policy *contents* are Finding 3.
- **Cross-workspace references:** composite FKs `(workspace_id, id)` for `project_id`/`parent_id`
  (`00003_items.sql:36-40`), links both endpoints (`00004_links_tags.sql:11-14`), item_tags,
  revisions, habit_logs; project-type trigger (`00003_items.sql:67-81`); `validateReferences`
  scopes both refs to the workspace and checks project type/active, parent type rules, self-refs
  and parent cycles (`apply.go:279-348`). Handlers always re-scope by `workspace_id=$1` + type;
  foreign/unknown ids uniformly 404 via `workspaceTx` (`handlers.go:104-106`) and `fetchTyped`
  (`apply.go:520-529`). Receipts are looked up under member RLS by `(workspace_id, mutation_id)`
  (`apply.go:89-91`) — no cross-workspace receipt leak found; a non-member gets the workspace 404
  before any replay. Revision restore is triple-scoped `(workspace, item, revision)`
  (`handlers_links.go:394-396`). `user_settings.default_workspace_id` FK pins `(id, owner_id)`
  (`00002_core.sql:30-32`).
- **SQL injection (filters/sort/cursor):** none found in HEAD production code. Sorts come from the
  fixed `sortSpecs` map (`handlers_items.go:361-374`); cursor key/id are parameters (id UUID-
  validated, `handlers_items.go:554-580`), never interpolated. Status filters are allowlisted per
  collection then bound as `ANY($n)`; `projectId`/`parentId` UUID-or-`null`; `tag` normalized and
  bound; `q` via `plainto_tsquery` parameter; `from`/`to` date-validated then bound `::date`.
  Search type filter is registry-checked and bound (`handlers_misc.go:232-253`); activity
  `action`/`itemId` bound/UUID-checked with validated cursor id (`handlers_misc.go:434-464`);
  graph type/relation allowlisted, ids bound via `ANY` (`handlers_misc.go:47-63,183-187`);
  dashboard conditions are internal constants with bound params (`handlers_misc.go:382-393`).
  The only formatted SQL identifiers are `$n` placeholders, map-derived sort expressions, and the
  hardcoded purge column loop (`apply.go:684-686`). Malformed cursor timestamps/casts degrade to
  sanitized 500s, not injection.
- **Idempotency (sequential case):** hash covers workspace, op, type, id, target type, base
  version and the normalized patch (`apply.go:36-55`); same mutation id with a different hash →
  409 `mutation_reused` (`apply.go:93-95`); server-generated create ids are excluded from the hash
  so REST replays work (`apply.go:72-77`); writers serialize on the workspace row
  (`apply.go:111-116`). Concurrent-duplicate and purge-retention defects are Findings 10 and 7.
- **Convert:** workspace-lock serialized; target allowlist excludes `inbox`/`document`
  (`apply.go:724-727`); re-conversion blocked by the `convertedFrom` marker logic
  (`apply.go:728-739`) — spoofing/deleting the marker via a data patch only yields self-inflicted
  409/422, no double-convert or type-confusion path was traced. Converted fields are revalidated
  (`apply.go:752-757`), including bookmark URL scheme checks in the registry validator.
- **Recurrence (concurrent case):** the workspace lock plus the `done && completedAt` guard
  (`apply.go:602-604`) prevent two simultaneous completes from double-spawning. I also checked the
  hypothesized RRULE scanning hang: rrule-go v1.8.2's iterator jumps filtered days
  (`generate()` in the module cache), so never-matching rules within the 500-char validation cap
  (`registry.go:252-263`) do not credibly hang — hypothesis rejected.
- **CORS/CSP:** CORS is an exact-match allowlist with no credentials header and no wildcard
  effect (`server.go:225-252`); mutations require an `Authorization` header, so cross-origin
  simple requests cannot ride along. CSP has `script-src 'self'` (no unsafe-eval/inline scripts),
  `frame-ancestors 'none'`, `base-uri 'self'`, plus `nosniff`, `Referrer-Policy: no-referrer`,
  and camera/mic/geo denied (`server.go:208-218`); `style-src 'unsafe-inline'` and
  `img-src data: blob:` are the accepted tradeoffs. Header-trust nits are Finding 11.
- **Rate-limit header spoofing:** `clientIP` uses `RemoteAddr` only (`server.go:254-260`);
  `X-Forwarded-For` is never consulted by the API limiter, so the classic header-rotation bypass
  does not apply (rotation/wipe bypasses are Finding 5). `X-Request-Id` is accepted only if it is
  a UUID (`server.go:158-161`).
- **Auth proxy:** scheme/host are overwritten from server config and the `/auth/v1` prefix trimmed
  (`server.go:56-66`); no credentials are injected — the caller's own `Authorization`/`apikey`
  headers pass through, so reaching GoTrue admin endpoints still requires a caller-held
  service-role key (GoTrue-side enforcement not re-verified live). Body size (1 MiB) and a 30s
  timeout apply to proxied mutations (`server.go:189-195`).
- **Logs/response hygiene:** the redacting slog handler strips bearer/secret/email patterns and
  sensitive keys (`logging/logging.go:37-58,71-92`); request logs carry method/path/route/status/
  duration only — no bodies, headers, tokens, or query strings. Non-API errors are sanitized to a
  generic 500 (`httpx/httpx.go:59-73`). The `WithAttrs` redaction bypass in
  `logging/logging.go:105-107` is latent only — no `With` call sites exist at HEAD (grep).
  Startup `DATABASE_URL` echo is Finding 12(b).
- **Compose/secrets posture (local stack as shipped):** every port binds `127.0.0.1`
  (`compose.yaml:15,52,72-73,125`); the API service receives only the `akashi_app` DB credential
  and the public anon key — no `SERVICE_ROLE_KEY`, no `GOTRUE_JWT_KEYS`
  (`compose.yaml:98-125`); migrations run separately as `akashi_owner` (`compose.yaml:127-139`);
  bucket is created private (`mc anonymous set none`, `compose.yaml:96`); images are version-pinned
  (`compose.yaml:5,29,65,86`). Supporting spot-check: `infrastructure/api/Dockerfile` runs as
  non-root `akashi` and copies only `backend/` and `database/migrations` — no `.env` is baked into
  the image (there is also no root `.dockerignore`; selective COPYs are what protect the image).

---

## What I did not check

- **Frontend** (XSS rendering of note bodies/excerpts, token storage, logout cache clearing,
  service worker): out of brief scope and actively modified by another agent.
- **GoTrue/Supabase internals:** actual default rate limits, MFA/recovery enforcement, anonymous
  sign-in availability, and admin-endpoint auth were not exercised against a running instance;
  statements about them above are limited to what this repo configures.
- **Live exploitation:** no stack was started and no integration tests were run. `docker` was not
  invoked. An attempted standalone Go probe (URL-error format / RRULE timing) was blocked by host
  Application Control refusing to execute the unsigned binary (exit 1); the URL-error claim was
  instead verified from the Go standard library source, and the RRULE claim from the library
  source in the module cache.
- **Absent-at-HEAD surface:** documents/upload/download, calendar, analytics, habits logs,
  export/import, expenses CSV routes return 404 at HEAD (no handlers), so upload abuse, file
  preview, SSRF-via-fetch, and export-ledger issues have no code to review yet. Backup/restore
  scripts likewise do not exist under `scripts/` at HEAD.
- **`backend/cmd/*` and `infrastructure/*`** beyond the spot-checks noted; `.env.example` values
  were read but the operator's real `.env` was not inspected.
- **Half-written working-tree additions** (listed at the top) — ignored per brief, including the
  new storage/outbox code that appeared during review.

## Commands run (all read-only; no tests executed)

- `git status` / `git log --oneline -5` / `git ls-files backend/internal database compose.yaml scripts/` — exit 0; HEAD = `95925c1`.
- Full reads of `AGENTS.md`, `docs/architecture.md`, MASTER_PLAN §8/§21, every HEAD-tracked file in
  `backend/internal/{api,auth,config,httpx,logging,registry,store}`, all seven migrations,
  `database/init/01-init.sh`, `compose.yaml`, and `scripts/{setup,env,dev,migrate,test-integration,test-unit}.mjs`.
- Targeted greps: pool-direct queries, `fmt.Sprintf` SQL sites, `X-Forwarded-*`/`RemoteAddr`,
  log call sites, `set_config` callers, `fetchedAt` uses, `claims.Role` uses, membership inserts.
- `git show HEAD:<file>` spot-verification of every cited line range after the working tree changed — exit 0.
- `go doc net/url.Error` + grep of `GOROOT/src/net/url/url.go:40` — exit 0 (evidence for Finding 12b).
- Attempted `go run` of a temp probe outside the repo — exit 1, blocked by Application Control; no repo files touched.
- Test suites run: **none** (0 executed). Existing tests were read for coverage gaps only
  (e.g. `integration_test.go:494-499`, `integration_flows_test.go:820-826`).

Files changed by this review: only this file, `docs/execution/REVIEW_SECURITY_1.md`.
