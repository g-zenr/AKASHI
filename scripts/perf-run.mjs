#!/usr/bin/env node
// Orchestrators for npm scripts:
//   test-performance-smoke : small fixture, short k6 (5 VU/30 s), bundle (no build), PERF-11, PERF-12 (1 cycle)
//   test-performance       : daily fixture, EXPLAIN, k6 PERF-01..05 (20 VU/2 min),
//                            PERF-06 (20 VU/10 min >=10 rps), concurrency 5/50 characterisation,
//                            web PERF-07/08, PERF-11, PERF-12, bundle (with build)
//   test-soak              : daily fixture, 30 min mixed soak at 20 VU (PERF-10 evidence)
// Exit code is non-zero if any measured mandatory budget fails. Budgets
// that were not measured in the selected mode are reported NOT MEASURED.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { ensurePerfStack, writeRaw, containerLimits, hardwareInfo, PERF_PROJECT } from './perf-lib.mjs';
import { execSeed } from './perf-seed-run.mjs';
import { runK6 } from './perf-k6.mjs';
import { evaluateK6, formatRows } from './perf-budgets.mjs';

function runNode(script, args = []) {
  return new Promise((resolveP) => {
    const child = spawn('node', [script, ...args], { stdio: 'inherit', shell: false });
    child.on('close', (code) => resolveP(code ?? 1));
    child.on('error', () => resolveP(1));
  });
}

async function main() {
  const mode = process.argv[2] || 'smoke';
  const failures = [];
  const rows = [];
  const hw = hardwareInfo();
  console.log(`[perf-run] mode=${mode} project=${PERF_PROJECT} cpu=${hw.cpu} ramGiB=${hw.ramGiB}`);

  if (mode === 'soak') {
    const fx = existsSync('.runtime/perf/fixture.json') ? JSON.parse(readFileSync('.runtime/perf/fixture.json', 'utf8')) : null;
    if (!fx || fx.fixture !== 'daily') await execSeed('daily', 20261214);
    else await ensurePerfStack({ build: false });
    const soak = await runK6({ label: 'soak-30m', vus: 20, duration: '30m', thinkMs: 1000 });
    const soakRows = evaluateK6(soak.summary, { requireDurationSec: 600 });
    console.log(formatRows(soakRows));
    const result = {
      generatedAt: new Date().toISOString(), mode, hardware: hw, limits: containerLimits(),
      soak: { exitCode: soak.exitCode, wallMs: soak.wallMs, resources: soak.resources, summary: soak.summary },
      budgets: soakRows,
      resourcesNote: 'API RSS from docker stats samples in k6-soak-30m-resources.json; PERF-10 verdict evaluated in docs/performance.md from max RSS/goroutine/pool/outbox trend.',
    };
    writeRaw('soak-result.json', result);
    if (soak.exitCode !== 0) failures.push('soak k6 exit');
    soakRows.forEach((r) => { if (r.verdict === 'FAIL') failures.push(r.id); });
    console.log(`[perf-run] soak done failures=${failures.join(',') || 'none'}`);
    process.exit(failures.length ? 1 : 0);
  }

  if (mode === 'smoke') {
    await execSeed('small', 20261214);
    const k6 = await runK6({ label: 'smoke-small-5vu', vus: 5, duration: '30s', thinkMs: 1000 });
    const k6Rows = evaluateK6(k6.summary);
    // PERF-06 (10 min / >=10 req/s at 20 VU) is NOT MEASURED in smoke
    // mode by design; only PERF-01..05 rows gate the smoke exit code.
    rows.push(...k6Rows.filter((r) => r.id.startsWith('PERF-0') && r.id !== 'PERF-06'));
    console.log(formatRows(k6Rows));
    k6Rows.filter((r) => r.id !== 'PERF-06').forEach((r) => { if (r.verdict === 'FAIL') failures.push(r.id); });
    if ((await runNode('scripts/perf-bundle.mjs', ['--no-build'])) !== 0) failures.push('PERF-09');
    if ((await runNode('scripts/perf-replay11.mjs')) !== 0) failures.push('PERF-11');
    if ((await runNode('scripts/perf-startup12.mjs', ['--cycles', '1'])) !== 0) failures.push('PERF-12');
    writeRaw('smoke-result.json', {
      generatedAt: new Date().toISOString(), mode, hardware: hw, limits: containerLimits(),
      k6: { summary: k6.summary, resources: k6.resources }, budgets: k6Rows,
      note: 'PERF-07/08/10 NOT MEASURED in smoke mode (see test-performance).',
    });
    console.log(`[perf-run] smoke failures=${failures.join(',') || 'none'}`);
    process.exit(failures.length ? 1 : 0);
  }

  if (mode !== 'full') throw new Error(`unknown mode ${mode}`);
  await execSeed('daily', 20261214);
  if ((await runNode('scripts/perf-explain.mjs', ['--label', 'final', '--runs', '3'])) !== 0) failures.push('explain');
  const perf = await runK6({ label: 'perf-daily-20vu', vus: 20, duration: '2m', thinkMs: 1000 });
  const conc5 = await runK6({ label: 'conc-5vu', vus: 5, duration: '1m', thinkMs: 1000 });
  const conc50 = await runK6({ label: 'conc-50vu', vus: 50, duration: '2m', thinkMs: 1000 });
  const perf06 = await runK6({ label: 'perf06-20vu-10m', vus: 20, duration: '10m', thinkMs: 1000 });
  const rowsPerf = evaluateK6(perf.summary);
  const rows06 = evaluateK6(perf06.summary, { requireDurationSec: 600 });
  console.log('--- PERF-01..05 (2m/20VU) ---\n' + formatRows(rowsPerf));
  console.log('--- PERF-06 (10m/20VU) ---\n' + formatRows(rows06));
  rowsPerf.forEach((r) => { if (r.verdict === 'FAIL') failures.push(r.id); });
  rows06.forEach((r) => { if (r.id === 'PERF-06' && r.verdict === 'FAIL') failures.push(r.id); });
  if ((await runNode('scripts/perf-web.mjs')) !== 0) failures.push('PERF-07/08');
  if ((await runNode('scripts/perf-replay11.mjs')) !== 0) failures.push('PERF-11');
  if ((await runNode('scripts/perf-startup12.mjs', ['--cycles', '3'])) !== 0) failures.push('PERF-12');
  if ((await runNode('scripts/perf-bundle.mjs')) !== 0) failures.push('PERF-09');
  writeRaw('full-result.json', {
    generatedAt: new Date().toISOString(), mode, hardware: hw, limits: containerLimits(),
    perf01to05: { summary: perf.summary, resources: perf.resources, budgets: rowsPerf },
    conc5: { summary: conc5.summary, resources: conc5.resources },
    conc50: { summary: conc50.summary, resources: conc50.resources },
    perf06: { summary: perf06.summary, resources: perf06.resources, budgets: rows06 },
    note: 'Concurrency 5/50 and scale-fixture results are characterisation (Master Plan 20.2), not latency SLAs. PERF-10 evaluated from full/soak resource samples.',
  });
  console.log(`[perf-run] full failures=${failures.join(',') || 'none'}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error('[perf-run] failed:', e.message); process.exit(e.code ?? 1); });
