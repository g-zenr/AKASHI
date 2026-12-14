# Akashi capacity and SLO targets

**Targets only.** This page states the engineering budgets from Master Plan §20.2 (PERF-01…PERF-12), §20.1 reference environment, and §21.2 operational objectives. **Measurements are in `docs/performance.md`** (owned by the performance/qualification lane, outside this documentation pass) — no timing below is a measured result, and nothing here should be read as PASS. A failed or unmeasured mandatory budget is FAIL/BLOCKED, never silently relabelled.

Reference environment (plan §20.1): local Linux/WSL-class host; API container limited to 2 vCPU / 512 MiB, PostgreSQL separately 2 vCPU / 2 GiB, frontend from a production build; record actual deviations rather than presenting laptop timings as cloud timings. Fixtures: Small (100 tasks, 100 notes, 10 projects, 500 edges, 100 bookmarks); Daily reference (10,000 tasks, 10,000 notes, 250 projects, 25,000 edges, 5,000 bookmarks, 3,650 journal entries, 2,000 attachment records); Scale (100,000 mixed records, 250,000 edges).

## Latency and workload budgets (PERF-01…PERF-12)

| ID | Workload | Target |
|---|---|---|
| PERF-01 | Authenticated task/note/project list + detail (API end-to-end) | p95 ≤ 200 ms, p99 ≤ 500 ms |
| PERF-02 | Quick capture + common mutations incl. commit | p95 ≤ 300 ms, p99 ≤ 750 ms |
| PERF-03 | Today dashboard aggregate | p95 ≤ 300 ms |
| PERF-04 | Full-text search, first page, scoped/filtered | p95 ≤ 400 ms, p99 ≤ 1 s |
| PERF-05 | Bounded graph neighbourhood (≤200 nodes, ≤500 edges) | p95 ≤ 500 ms; no unbounded scans |
| PERF-06 | Mixed workload, 20 concurrent sessions, ≥10 req/s for 10 min | Unexpected failures < 0.1%; budgets held; no isolation failures or lost accepted writes |
| PERF-07 | Mobile lab cold load of Today (4× CPU slowdown, ~150 ms RTT, ~1.6/0.75 Mbps, 5+ runs) | Median LCP ≤ 2.5 s; CLS ≤ 0.1; report worst run + blocking time (lab, not field CWV) |
| PERF-08 | Warm navigation + capture | Visible feedback ≤ 200 ms p95 (lab); pending indicator until durable commit; offline ack only after IndexedDB commit |
| PERF-09 | Initial-route JavaScript | ≤ 250 KiB compressed (state compression); total critical JS+CSS ≤ 350 KiB; editor/graph/calendar lazy |
| PERF-10 | Steady state under reference load | API RSS ≤ 384 MiB; no OOM, goroutine/connection growth, or worker-backlog divergence |
| PERF-11 | Offline replay of 100 queued mutations (valid session, reference network) | ≤ 30 s; no duplicates/loss; conflicts visible |
| PERF-12 | Clean API startup (deps available) | Ready ≤ 10 s excl. migrations/pulls; shutdown ≤ 30 s |

Future field objectives (only with sufficient privacy-preserving observations): p75 INP ≤ 200 ms, LCP ≤ 2.5 s, CLS ≤ 0.1. The shipped bundle is code-split by route (Tiptap/Cytoscape/FullCalendar lazy); the exact initial-chunk gzip size is a measurement belonging in `performance.md`, not estimated here. Pagination defaults (50, max 100), keyset ordering, GIN indexes, bounded graph traversal, and the 60 s-capped outbox backoff are the implementation-side commitments behind these targets (see [data-model.md](data-model.md)).

## Operational objectives (§21.2)

Availability 99.5% monthly for an authorised deployment (measured only when monitored over a real interval; single API/DB is explicitly not HA). Recovery: RPO ≤ 24 h, RTO ≤ 2 h for the reference dataset (encrypted daily DB + blob backups, isolated restore drills required — procedure/evidence owned by operations docs). Alert triggers (proposed): readiness failure 5 min; sustained 5xx >1% over 5 min; p95 above target 10 min; queue age >5 min; backup >26 h old; DB/storage >80%.

## Status of evidence

**Not verified in this pass.** No PERF timing measurements, load/soak results, bundle reports, or SLO monitoring exist in the files assigned to this documentation pass (`performance.md` is owned elsewhere and was not assumed). The single related automated check in-tree is functional, not a timing measurement: the offline-engine Vitest "replays 100 queued mutations without duplicates (PERF-11 budget)" asserts correctness of 100-mutation replay, not the ≤30 s wall-clock budget. Treat every PERF row as TARGET / NOT MEASURED until `docs/performance.md` publishes p50/p95/p99 with hardware, network, dataset, and error counts.
