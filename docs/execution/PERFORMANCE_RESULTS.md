# Performance results — summary (WP12 / ENT-07)

Full report: [`../performance.md`](../performance.md). Raw sanitised
results: [`perf-raw/`](perf-raw/). Budgets are Master Plan §20.2;
unmeasured or failed budgets are FAIL/NOT MEASURED, never PASS.

| ID | Verdict | Headline measurement |
|---|---|---|
| PERF-01 | PASS | Daily fixture, 20 VU/2 min: list p95 ≤ 25.8 ms, detail p95 ≤ 8.5 ms |
| PERF-02 | PASS | Create p95 19.1 ms, p99 53.2 ms |
| PERF-03 | PASS | Dashboard p95 55.6 ms |
| PERF-04 | PASS | Search p50 135.7 / p95 165.1 / p99 221.1 ms |
| PERF-05 | PASS | Graph p95 39.9 ms, bounded ≤200 nodes/≤500 edges |
| PERF-06 | PASS | 20 sessions × 10 min: 11,521 requests, 19.17 req/s, 0 failures (< 0.1%), budgets held |
| PERF-07 | PASS | Mobile lab (4× CPU, 150 ms, 1.6/0.75 Mbps), 5 runs: median LCP 2,040 ms, worst 2,548 ms, CLS 0.0008 |
| PERF-08 | PASS | Warm nav p95 46 ms, capture feedback p95 127 ms |
| PERF-09 | PASS | Earlier [AR]: initial JS gzip 169.8 KiB; critical JS+CSS gzip 176.2 KiB; heavy chunks lazy. **Re-measured this session [S] (`npm run test-bundle`, exit 0): initial JS gzip 172.0 KiB (≤250), critical JS+CSS gzip 180.0 KiB (≤350), verdict PASS; `perf-raw/bundle.json` rewritten by that run.** All other rows in this table are the earlier [AR] pass, not re-run this session. |
| PERF-10 | PASS | 30-min soak: 34,126 requests, 0 failures; API RSS max 17.6 MiB (budget 384 MiB), goroutines 11→8, pool steady 10, outbox 0 |
| PERF-11 | PASS | 100 queued mutations replayed in 1,170 ms (≤ 30 s), replay idempotent, conflict visible |
| PERF-12 | PASS | Ready 2.75–2.80 s (≤ 10 s), shutdown 1.78–1.91 s (≤ 30 s), 3 cycles |

Characterisation (not SLAs): 50 VU daily — 0 failures at 43.8 req/s,
latency budgets exceeded under pool queueing; Scale fixture
(100,000 items / 250,000 edges) — 0 failures, search/dashboard
latency degrades (see performance.md limitations).

Key fixes measured before/after on identical seeded fixtures:
RLS inline membership policies (migration 00012), list/dashboard
indexes + dashboard instant-range rewrite, graph batch loading,
static + API gzip, dashboard preview caps + Today chunk prefetch.
EXPLAIN evidence: `perf-raw/explain-baseline-approle.txt` →
`explain-final.txt`.

Environment: Windows 11 laptop (i5-13450HX, 15.6 GiB), Docker Desktop;
perf compose project `akashi-perf` with API 2 vCPU/512 MiB and
PostgreSQL 2 vCPU/2 GiB (verified via `docker inspect`), own volumes,
ports 18081/15543/15998/19000. Commands: `npm run test-performance-smoke`,
`npm run test-performance`, `npm run test-soak`, `npm run test-bundle`.
