#!/usr/bin/env node
// PERF-12: clean API startup (deps already available, image pulled,
// migrations applied) -> ready <= 10 s; clean shutdown <= 30 s.
// Measures docker stop/start of the perf API container only.
import { ensurePerfStack, compose, waitFor, writeRaw, PERF_BASE } from './perf-lib.mjs';

async function readyPoll(startedAt, timeoutMs = 30000) {
  await waitFor(`${PERF_BASE}/readyz`, 'perf api readyz after start', timeoutMs);
  return Date.now() - startedAt;
}

async function main() {
  await ensurePerfStack({ build: false });
  const cycles = [];
  const n = process.argv.includes('--cycles') ? Number(process.argv[process.argv.indexOf('--cycles') + 1]) : 3;
  for (let i = 0; i < n; i++) {
    const tStop = Date.now();
    await compose(['stop', '-t', '30', 'api']);
    const shutdownMs = Date.now() - tStop;
    // Clock starts before the start command so container exec + process
    // boot + JWKS load + first successful /readyz are all inside the budget.
    const tStart = Date.now();
    await compose(['start', 'api']);
    const readyMs = await readyPoll(tStart);
    cycles.push({ cycle: i + 1, shutdownMs, startToReadyMs: readyMs, measuredFrom: `docker compose ${i === 0 ? 'stop/start api (deps/migrate already complete, image present)' : 'repeat stop/start'}` });
    console.log(`[perf12] cycle ${i + 1}: shutdown=${shutdownMs}ms startToReady=${readyMs}ms`);
  }
  const maxShutdown = Math.max(...cycles.map((c) => c.shutdownMs));
  const maxReady = Math.max(...cycles.map((c) => c.startToReadyMs));
  const result = {
    generatedAt: new Date().toISOString(), cycles, maxShutdownMs: maxShutdown, maxStartToReadyMs: maxReady,
    budgets: { readyMs: 10000, shutdownMs: 30000 },
    exclusions: 'Migrations, image pulls/builds, and dependency startup excluded per PERF-12; db/auth/minio already healthy.',
    verdict: (maxReady <= 10000 && maxShutdown <= 30000) ? 'PASS' : 'FAIL',
  };
  writeRaw('perf12-startup.json', result);
  console.log(`[perf12] maxShutdown=${maxShutdown}ms maxReady=${maxReady}ms verdict=${result.verdict}`);
  process.exit(result.verdict === 'PASS' ? 0 : 1);
}

main().catch((e) => { console.error('[perf12] failed:', e.message); process.exit(e.code ?? 1); });
