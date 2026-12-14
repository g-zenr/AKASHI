#!/usr/bin/env node
// Run the pinned k6 container against the perf stack and summarise raw
// points per perf tag. Usage (standalone):
//   node scripts/perf-k6.mjs --label baseline-5vu --vus 5 --duration 30s --think 1000
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { ensurePerfStack, startResourceSampler, summarize, writeRaw, RAW_DIR, RUNTIME_DIR, run, memUsageToMiB, cpuPercToNumber } from './perf-lib.mjs';

export const K6_IMAGE = 'grafana/k6@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e';

export function summarizeK6Json(text) {
  const byTag = new Map();
  let total = 0;
  let failed = 0;
  let rateLimitedCount = 0;
  const wallStart = { t: null };
  const wallEnd = { t: null };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let p;
    try { p = JSON.parse(line); } catch { continue; }
    if (p.type !== 'Point' || !p.metric) continue;
    const time = p.data?.time;
    if (time) {
      if (!wallStart.t || time < wallStart.t) wallStart.t = time;
      if (!wallEnd.t || time > wallEnd.t) wallEnd.t = time;
    }
    if (p.metric === 'http_req_duration') {
      total++;
      const tag = p.data.tags?.perf || 'untagged';
      if (!byTag.has(tag)) byTag.set(tag, { durations: [], statuses: {} });
      const e = byTag.get(tag);
      e.durations.push(p.data.value);
      const st = p.data.tags?.status || 'unknown';
      e.statuses[st] = (e.statuses[st] || 0) + 1;
      if (st === '429') rateLimitedCount++;
    }
    if (p.metric === 'http_req_failed' && p.data.value === 1) failed++;
  }
  const perTag = {};
  for (const [tag, e] of [...byTag.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    perTag[tag] = { ...summarize(e.durations), statuses: e.statuses };
  }
  const all = Object.values(byTag).flatMap((e) => e.durations);
  const wallSeconds = wallStart.t && wallEnd.t ? (new Date(wallEnd.t) - new Date(wallStart.t)) / 1000 : null;
  return {
    totalRequests: total,
    failedRequests: failed,
    failureRate: total ? failed / total : null,
    rateLimited429: rateLimitedCount,
    throughputReqPerSec: wallSeconds ? Math.round((total / wallSeconds) * 100) / 100 : null,
    wallSeconds,
    overall: summarize(all),
    perTag,
  };
}

export async function runK6({ label, vus = 20, duration = '2m', thinkMs = 1000 }) {
  const { token, workspaceId } = await ensurePerfStack({ build: false });
  const fx = existsSync(`${RUNTIME_DIR}/fixture.json`) ? JSON.parse(readFileSync(`${RUNTIME_DIR}/fixture.json`, 'utf8')) : null;
  const s = fx?.sampleIds || {};
  mkdirSync(RAW_DIR, { recursive: true });
  mkdirSync(RUNTIME_DIR, { recursive: true });
  const envFile = `${RUNTIME_DIR}/k6-label.env`;
  writeFileSync(envFile, [
    `BASE_URL=http://host.docker.internal:18081`,
    `TOKEN=${token}`,
    `WS_ID=${workspaceId}`,
    `TASK_ID=${s.task || ''}`,
    `NOTE_ID=${s.note || ''}`,
    `PROJECT_ID=${s.project || ''}`,
    `GRAPH_ROOT=${s.graphRoot || s.project || ''}`,
    `VUS=${vus}`,
    `DURATION=${duration}`,
    `THINK_MS=${thinkMs}`,
    '',
  ].join('\n'), { mode: 0o600 });
  const repoPath = process.cwd().replace(/\\/g, '/');
  const rawJson = `${RAW_DIR}/k6-${label}.json`;
  const summaryJson = `${RAW_DIR}/k6-${label}-summary.json`;
  const sampler = startResourceSampler(token, 5000);
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  let exitCode = 0;
  try {
    await run('docker', [
      'run', '--rm',
      '-v', `${repoPath}:/work`,
      '-w', '/work',
      '--env-file', `${repoPath}/${envFile}`,
      K6_IMAGE,
      'run', '--out', `json=/work/${rawJson}`, '--summary-export', `/work/${summaryJson}`,
      '/work/tests/perf/k6-mixed.js',
    ], { capture: false });
  } catch (e) {
    exitCode = e.code ?? 1;
  }
  await sampler.stop();
  const wallMs = Date.now() - t0;
  let summary = null;
  if (existsSync(rawJson)) {
    summary = summarizeK6Json(readFileSync(rawJson, 'utf8'));
  }
  const apiMem = sampler.samples.map((x) => memUsageToMiB(x.api?.memUsage)).filter((v) => v !== null);
  const dbMem = sampler.samples.map((x) => memUsageToMiB(x.db?.memUsage)).filter((v) => v !== null);
  const apiCpu = sampler.samples.map((x) => cpuPercToNumber(x.api?.cpuPerc)).filter((v) => v !== null);
  const goroutines = sampler.samples.map((x) => x.metrics?.goroutines).filter((v) => v !== null && v !== undefined);
  const allocs = sampler.samples.map((x) => x.metrics?.allocBytes).filter((v) => v !== null && v !== undefined);
  const poolTotals = sampler.samples.map((x) => x.metrics?.poolTotal).filter((v) => v !== null && v !== undefined);
  const outbox = sampler.samples.map((x) => x.metrics?.outboxPending).filter((v) => v !== null && v !== undefined);
  const result = {
    label, vus, duration, thinkMs, exitCode, startedAt, wallMs,
    k6Image: K6_IMAGE, fixture: fx?.fixture || null, seed: fx?.seed ?? null,
    thresholdsNote: 'k6 script threshold http_req_failed rate<0.01; per-tag budgets evaluated by caller',
    summary,
    resources: {
      samples: sampler.samples.length,
      apiMemMiB: apiMem.length ? { max: Math.max(...apiMem), last: apiMem[apiMem.length - 1] } : null,
      dbMemMiB: dbMem.length ? { max: Math.max(...dbMem), last: dbMem[dbMem.length - 1] } : null,
      apiCpuPercMax: apiCpu.length ? Math.max(...apiCpu) : null,
      goroutines: goroutines.length ? { first: goroutines[0], last: goroutines[goroutines.length - 1], max: Math.max(...goroutines) } : null,
      allocBytes: allocs.length ? { first: allocs[0], last: allocs[allocs.length - 1], max: Math.max(...allocs) } : null,
      poolTotalConns: poolTotals.length ? { first: poolTotals[0], last: poolTotals[poolTotals.length - 1], max: Math.max(...poolTotals) } : null,
      outboxPending: outbox.length ? { first: outbox[0], last: outbox[outbox.length - 1], max: Math.max(...outbox) } : null,
    },
  };
  writeRaw(`k6-${label}-result.json`, result);
  writeRaw(`k6-${label}-resources.json`, { label, samples: sampler.samples });
  console.log(`[perf-k6] ${label} exit=${exitCode} requests=${summary?.totalRequests} failed=${summary?.failedRequests} rps=${summary?.throughputReqPerSec}`);
  if (summary) {
    for (const [tag, st] of Object.entries(summary.perTag)) {
      console.log(`  ${tag}: n=${st.count} p50=${st.p50} p95=${st.p95} p99=${st.p99} statuses=${JSON.stringify(st.statuses)}`);
    }
  }
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const get = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const result = await runK6({
    label: get('--label', 'adhoc'),
    vus: Number(get('--vus', '20')),
    duration: get('--duration', '30s'),
    thinkMs: Number(get('--think', '1000')),
  });
  process.exit(result.exitCode || 0);
}

if (process.argv[1] && process.argv[1].endsWith('perf-k6.mjs')) {
  main().catch((e) => { console.error('[perf-k6] failed:', e.message); process.exit(e.code ?? 1); });
}
