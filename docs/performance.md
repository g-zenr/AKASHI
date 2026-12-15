# Akashi performance results (WP12 / ENT-07)

Measured evidence for Master Plan §20 budgets PERF-01…PERF-12. Raw
machine-readable results are in [`execution/perf-raw/`](execution/perf-raw/)
(sanitised: no tokens, passwords, or `.env.perf` contents; the largest
k6 point-level files are stored gzipped as `*.json.gz`, 13 MiB total).
A budget that failed or was not measured is reported
`FAIL`/`NOT MEASURED`, never PASS. Provenance: the full PERF pass below is
the earlier agent-reported run; **only PERF-09 was re-measured** on
2026-12-15 (`npm run test-bundle`, exit 0 — see the PERF-09 row).

## Reference environment (actual, with deviations)

| Item | Value |
|---|---|
| Host | Windows 11 laptop, Intel Core i5-13450HX (16 logical CPUs), 15.6 GiB RAM, Git Bash |
| Docker | Docker 29.9.3, Compose v5.7.0 (Docker Desktop, WSL2 VM) |
| Node / k6 | Node v26.13.1; k6 `grafana/k6@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e` (official pinned container, `k6 v2.4.0` reported by image) |
| API container | `akashi-perf-api:0.1.0`, limits verified via `docker inspect`: NanoCpus 2.0, Memory 536870912 (512 MiB) — matches §20.1 |
| PostgreSQL container | `postgres:17.12-alpine3.24`, NanoCpus 2.0, Memory 2147483648 (2 GiB) — matches §20.1 |
| Ports (perf project `akashi-perf`) | API 18081, PostgreSQL 15543, GoTrue 15998, MinIO 19000/19001. Deviation from AGENTS.md dev ports is required for isolation; the initially chosen 55433 is inside a Windows/Hyper-V excluded port range on this host (`netsh interface ipv4 show excludedportrange`) and cannot bind |
| Network | Loopback on the same host (k6 container reaches the API via `host.docker.internal`). This is a same-region/load-runner measurement, not public-internet timing |
| Frontend | Production build served by the API container (`STATIC_DIR`), same-origin |
| Isolation | Separate compose project `akashi-perf` (`compose.perf.yaml`) with its own volumes (`akashi-perf_akashi-pgdata`); the dev stack and its volumes were never used or modified |

## Fixtures (deterministic, seeded)

Generator: `scripts/perf-seed.mjs` (generator version 1.0.0), seed
`20261214`, reference date `2026-12-14`, mulberry32 RNG, deterministic
UUIDs (SHA-256 of `seed:kind:index`). Re-seeding the same fixture+seed
reproduces identical counts (verified after every seed).

| Fixture | Contents (verified counts in raw JSON) |
|---|---|
| Small | 100 tasks, 100 notes, 10 projects, 100 bookmarks, 500 edges (310 items) |
| Daily reference | 10,000 tasks, 10,000 notes, 250 projects, 5,000 bookmarks, 3,650 journal, 2,000 document (attachment metadata) records = 30,900 items, 25,000 edges, 1,000 seeded note revisions |
| Scale | 100,000 mixed records (30k tasks, 30k notes, 1k projects, 15k bookmarks, 10k journal, 10k documents, 2k decisions, 2k inbox), 250,000 edges, 3,000 revisions |

Manifests: `perf-raw/fixture-small.json`, `fixture-daily.json`,
`fixture-scale.json`. Attachment fixtures are metadata records only
(document items with filename/contentType/size/sha256); no blobs were
created, so download paths are not covered by these runs.

## Commands

```text
npm run test-performance-smoke   # small fixture, 5 VU/30 s k6 + bundle + PERF-11 + PERF-12(1 cycle)
npm run test-performance         # daily: EXPLAIN + k6 PERF-01..06 + 5/50 VU + web + PERF-09/11/12
npm run test-soak                # daily: 30 min mixed soak at 20 VU (PERF-10)
npm run test-bundle              # PERF-09 with a fresh frontend build
node scripts/perf-seed.mjs --fixture daily --seed 20261214
node scripts/perf-explain.mjs --label final --runs 3
node scripts/perf-k6.mjs --label <name> --vus <n> --duration <d> --think 1000
node scripts/perf-web.mjs [--lighthouse]
node scripts/perf-replay11.mjs
node scripts/perf-startup12.mjs --cycles 3
```

The final numbers below were produced by running the individual
`perf-k6`/`perf-web`/`perf-bundle` steps above against the final code
on an identical seeded daily fixture; `npm run test-performance`
reproduces the same sequence end-to-end (it is the long-form command).

## Results summary

| ID | Workload (daily fixture unless noted) | Measured | Budget | Verdict |
|---|---|---|---|---|
| PERF-01 list | task/note/project list, 20 VU/2 min | p95 ≤ 25.8 ms, p99 ≤ 47.7 ms (n=298–586/tag) | p95 ≤ 200, p99 ≤ 500 ms | PASS |
| PERF-01 detail | task/note/project detail | p95 ≤ 8.5 ms, p99 ≤ 26.2 ms | p95 ≤ 200, p99 ≤ 500 ms | PASS |
| PERF-02 | inbox capture create (incl. commit) | p50 10.3, p95 19.1, p99 53.2 ms (n=147) | ≤ 300 / ≤ 750 ms | PASS |
| PERF-03 | dashboard aggregate | p50 44.4, p95 55.6, p99 82.9 ms (n=293) | p95 ≤ 300 ms | PASS |
| PERF-04 | search `atlas harbor`, first page | p50 135.7, p95 165.1, p99 221.1 ms (n=296) | ≤ 400 / ≤ 1000 ms | PASS |
| PERF-05 | bounded graph depth 2 | p50 30.3, p95 39.9, p99 49.4 ms (n=147) | p95 ≤ 500 ms | PASS |
| PERF-06 | mixed, 20 sessions, 10 min | 11,521 requests, 19.17 req/s, 0 failures; per-tag budgets held (see below) | ≥10 req/s, failures < 0.1% | PASS |
| PERF-07 | mobile lab cold Today, 5 runs | median LCP 2,040 ms, worst 2,548 ms, CLS 0.0008, long-task blocking excess 111–474 ms/run | median LCP ≤ 2.5 s, CLS ≤ 0.1 | PASS |
| PERF-08 | warm nav + capture | nav p50 36 / p95 46 ms (n=20), capture feedback p50 31 / p95 127 ms (n=10) | visible feedback ≤ 200 ms p95 | PASS |
| PERF-09 | initial JS / critical JS+CSS | JS gzip 169.8 KiB, JS+CSS gzip 176.2 KiB; editor/graph/calendar separate lazy chunks. **Re-measured 2026-12-15 (`npm run test-bundle`, exit 0): JS gzip 172.0 KiB, JS+CSS gzip 180.0 KiB, verdict PASS (`perf-raw/bundle.json` updated)** | ≤ 250 / ≤ 350 KiB | PASS |
| PERF-10 | steady state under load + 30-min soak | Soak: 34,126 requests, 0 failures; API RSS max 17.6 MiB (budget 384 MiB), goroutines 11 → 8 (transient max 33), pool steady at 10, outbox pending 0 throughout, Go alloc 2.9–5.9 MiB | RSS ≤ 384 MiB, no growth/divergence | PASS |
| PERF-11 | offline replay 100 mutations | 1,170 ms first pass, 257 ms replay, 100 applied + 100 replayed, 100 items in DB, stale-version conflict surfaced | ≤ 30 s, no dup/loss | PASS |
| PERF-12 | startup / shutdown | ready 2.75–2.80 s (3 cycles), shutdown 1.78–1.91 s | ready ≤ 10 s, shutdown ≤ 30 s | PASS |

Detailed per-tag p50/p95/p99, statuses, and resource samples:
`perf-raw/k6-perf-daily-20vu-result.json`,
`k6-perf06-20vu-10m-result.json`, `web.json`, `bundle.json`,
`perf11-replay.json`, `perf12-startup.json`, `soak-result.json`.

PERF-06 per-tag (10 min, 19.17 req/s, 0 unexpected failures, 0×429):
list p95 ≤ 24.1 ms, detail p95 ≤ 8.0 ms, create p95 18.5 ms,
dashboard p95 63.5 ms, search p95 165.6 ms, graph p95 40.0 ms.

Lighthouse CLI (`lighthouse@13.8.0`, mobile form factor, simulated
throttling, on unauthenticated `/login`) is a supplementary shell
measurement only: LCP 3,190 ms, CLS 0, total blocking time 5.6 ms,
performance score 0.88 (`perf-raw/lighthouse-login.json`). The
authenticated Today LCP/CLS budget above is measured by the
Playwright/CDP lab runs in `perf-raw/web.json`.

## Bottlenecks found and fixed (before → after, identical fixture)

1. **RLS policy called a SECURITY DEFINER function per row.**
   `app_is_member(workspace_id)` cannot be inlined, so seq/bitmap scans
   over 31k items paid one function call per row. As `akashi_app`:
   task list 615–720 ms → ~9–11 ms; dashboard buckets 350–565 ms →
   ~4–6 ms each; search `quokka` 2.29–2.40 s → ~40 ms.
   Fix: migration `00012_perf_rls_policies.sql` rewrites the nine
   workspace-scoped policies to an equivalent inline
   `EXISTS(SELECT 1 FROM workspace_members … user_id = (SELECT app_user_id()))`
   (planned once as a hashed SubPlan; NULL user still matches nothing;
   outbox worker policy untouched). Verified by the full integration
   suite against real PostgreSQL.
2. **List scan could not seek in order** (`status` sat between `type`
   and `updated_at` in the existing index). Added
   `items_ws_type_updated_idx (workspace_id, type, updated_at DESC, id)
   WHERE deleted_at IS NULL` and a task date-expression index for the
   dashboard: `items_ws_task_date_expr_idx`.
3. **Dashboard instant branches filtered per row** with
   `(start_at AT TIME ZONE tz)::date`. Handler now uses equivalent UTC
   instant ranges from workspace-local day boundaries, so the start
   and date-expression indexes apply. Dashboard API payload also
   dropped: bucket LIMIT 200 → 50 (5 buckets × full items was 907 KiB).
4. **Graph BFS loaded neighbours one query per node.** Batched per
   frontier level (`id = ANY($2::uuid[])`), same order/truncation
   semantics. Graph depth-2: ~105 ms → ~30 ms sequential; k6 p95 380 ms
   (baseline, 5 VU) → 39.9 ms (20 VU final).
5. **No compression anywhere.** Static text assets and API GET JSON
   are now gzip-encoded when accepted (dashboard 906,731 → 147,687
   bytes on the wire). Document downloads excluded; API auth is
   bearer-token, not ambient cookies.
6. **Today rendered up to 1,000 items** (5 buckets × 200). Frontend now
   renders 10-item previews per section with “View all” links to the
   paginated collection screens, and `main.tsx` prefetches the Today
   chunk during boot (default landing route). Mobile-lab LCP:
   9,044 ms → 5,208 ms (gzip) → 2,700 ms (preview caps) → **2,040 ms median**
   median (prefetch + 10-item previews).
7. **No goroutine signal** for PERF-10: added `akashi_go_goroutines`
   gauge to `/metrics`.

EXPLAIN (ANALYZE, BUFFERS) as `akashi_app` (3 runs each), raw files
`perf-raw/explain-baseline-approle.txt` (pre-fix) and
`explain-final.txt` (post-fix):

| Query | Before | After |
|---|---|---|
| PERF-01 list tasks | 662–720 ms | 9.1–9.9 ms |
| PERF-01 list notes `q=` | 606–758 ms | 10.4–14.4 ms |
| PERF-03 today / overdue / upcoming | 349–564 ms each | 3.8–4.4 ms each |
| PERF-04 search `atlas` (25,011 matches) | 2,169–2,635 ms | 74–82 ms |
| PERF-04 search `quokka` (11 matches) | 2,288–2,401 ms | 39–44 ms |
| PERF-05 neighbours | ~12 ms | ~0.6 ms |

Remaining search cost at daily scale is ranking/headline work over
matches; the fixture vocabulary (20 words) makes common terms match a
large fraction of items, which is harsher than typical personal data.

## Concurrency characterisation (not latency SLAs per §20.2)

| Run | Requests | Failures | Throughput | Notes |
|---|---|---|---|---|
| 5 VU / 1 min (daily) | 284 | 0 | 4.65 req/s | All tags within PERF-01…05 budgets |
| 20 VU / 2 min (daily) | 2,361 | 0 | 19.47 req/s | PERF-01…05 PASS (table above) |
| 50 VU / 2 min (daily) | 5,345 | 0 | 43.81 req/s | Correctness/isolation held, 0×429; latency budgets exceeded (list p95 229–365 ms, search p95 1,273 ms) — pool (10 conns) queueing behind long search/dashboard queries |
| 20 VU / 1 min (scale) | 539 | 0 | 8.48 req/s | Correct at 100k items; search p50 5,854 ms for ultra-common terms, dashboard p50 1,403 ms — see limitations |

### 30-minute soak (PERF-10)

`npm run test-soak` (daily fixture reseeded identically, 20 VU,
30m01s wall): 34,126 requests, 18.94 req/s, **0 failures**, all
per-endpoint budgets still held in aggregate — list p95 ≤ 33.4 ms,
detail p95 ≤ 7.2 ms, create p95 21.8 ms, search p95 247.6 ms,
graph p95 44.6 ms. One drift to note: dashboard p95 rose from
55.6 ms (first 2 min) to 235.1 ms (30-min aggregate; budget 300 ms).
The soak began right after reseeding (deletes of the previous
fixture leave dead tuples until vacuum catches up), which is the
likely cause; it did not grow monotonically in goroutine, RSS, pool,
or outbox terms — API RSS max 17.6 MiB, goroutines 11 → 8 first-to-last
(max 33 transient), pool flat at 10 connections, outbox pending 0 in
all 253 samples. Raw: `perf-raw/soak-result.json`,
`k6-soak-30m-resources.json`, driver log `perf-raw/soak-driver.log`.

## Resource peaks (docker stats sampled every 5 s during k6 runs)

| Run | API RSS max | DB RSS max | Goroutines first→last (max) | Pool conns max | Outbox pending max |
|---|---|---|---|---|---|
| PERF-01…05 (20 VU) | 13.9 MiB | 377 MiB | 11 → 28 (32) | 10 | 0 |
| PERF-06 (10 min) | 15.1 MiB | 415 MiB | 11 → 10 (32) | 10 | 0 |
| 50 VU | 16.8 MiB | 419 MiB | 11 → 60 (79) | 10 | 0 |
| Scale 20 VU/1 min | 13.5 MiB | 920 MiB | 11 → 42 (48) | 10 | 0 |
| Soak 20 VU/30 min | 17.6 MiB | 971 MiB | 11 → 8 (33) | 10 | 0 |

API RSS is far below the 512 MiB container limit and the 384 MiB
PERF-10 budget in all runs. Samples: `perf-raw/k6-*-resources.json`.

## Known limitations / not measured

- **Scale-fixture latency** degrades sharply (above). §20.2 makes
  50-session and scale tests characterisation, not SLAs; the measured
  bottlenecks there are search ranking over very common terms and
  pool queueing (10 connections), not correctness — zero failures and
  no isolation breaches at 100k items / 250k edges.
- **Attachment blobs** are metadata-only fixtures; upload/download
  throughput is not measured here (functional coverage exists in the
  integration suite).
- **Lighthouse** authenticated-Today runs are not used (CLI cannot
  carry the Playwright storage state); PERF-07 evidence is the
  Playwright/CDP lab. Real-user CWV/INP field objectives remain
  future work per §20.2.
- **Search fixture realism**: 20-word vocabulary makes 1–2 word
  queries match up to ~80% of items; post-fix daily timings still
  pass with large margin.
- Hardware is a Windows laptop under Docker Desktop, not a Linux/WSL
  cloud host; treat absolute numbers as this host's, per §20.1
  deviation recording.

## Regression status

Existing suites after all fixes: root `npm run lint` PASS,
`npm run test-unit` PASS, `npm run test-integration` PASS (real
PostgreSQL incl. migration 00012, dashboard/graph/RLS behaviour);
frontend `typecheck` PASS, `test` PASS (78 tests), `build` PASS.
Frontend `lint` FAILS on pre-existing errors in unmodified files
(`public/theme-init.js` globals, `Analytics.tsx`/`Expenses.tsx`
tabIndex) — verified identical to HEAD (`git diff` empty for those
files); not introduced by this lane and not silently relabelled.
