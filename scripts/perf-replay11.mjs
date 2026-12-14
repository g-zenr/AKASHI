#!/usr/bin/env node
// PERF-11: offline replay of 100 queued mutations with a valid session.
// Mirrors the frontend offline engine: mutations are pushed one at a
// time to POST /sync/mutations. Then the identical batch is replayed
// (must return all 'replayed', zero duplicate effects), and a stale
// baseVersion update must surface as a visible conflict error.
import { randomUUID } from 'node:crypto';
import { ensurePerfStack, perfLogin, psql, writeRaw, PERF_BASE } from './perf-lib.mjs';

async function pushOne(token, ws, mutation) {
  const res = await fetch(`${PERF_BASE}/api/v1/workspaces/${ws}/sync/mutations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mutations: [mutation] }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, results: body.results || [] };
}

async function main() {
  const { env, workspaceId } = await ensurePerfStack({ build: false });
  const { token } = await perfLogin(env);
  const runTag = `perf11-${Date.now()}`;
  const mutations = [];
  for (let i = 0; i < 100; i++) {
    mutations.push({
      mutationId: `${runTag}-m${i}`,
      op: 'create',
      type: i % 2 === 0 ? 'task' : 'note',
      id: randomUUID(),
      patch: i % 2 === 0
        ? { title: `${runTag} task ${i}`, body: 'perf11 replay payload' }
        : { title: `${runTag} note ${i}`, body: 'perf11 replay payload' },
    });
  }
  const t0 = Date.now();
  const firstStatuses = [];
  for (const m of mutations) {
    const r = await pushOne(token, workspaceId, m);
    firstStatuses.push(r.results[0]?.status || `http${r.status}`);
  }
  const firstMs = Date.now() - t0;

  const t1 = Date.now();
  const replayStatuses = [];
  for (const m of mutations) {
    const r = await pushOne(token, workspaceId, m);
    replayStatuses.push(r.results[0]?.status || `http${r.status}`);
  }
  const replayMs = Date.now() - t1;

  // Conflict visibility: update the first created task with wrong version.
  const firstTask = mutations.find((m) => m.type === 'task');
  const conflictRes = await pushOne(token, workspaceId, {
    mutationId: `${runTag}-conflict`,
    op: 'update', type: 'task', id: firstTask.id, baseVersion: 999,
    patch: { title: `${runTag} stale overwrite` },
  });
  const conflictStatus = conflictRes.results[0]?.status || null;
  const conflictCode = conflictRes.results[0]?.error?.code || null;

  const countOut = await psql(`SELECT count(*) FROM items WHERE workspace_id='${workspaceId}' AND title LIKE '${runTag}%';`, { capture: true });
  const createdCount = Number((countOut.split(/\r?\n/).map((s) => s.trim()).find((s) => /^\d+$/.test(s)) || '0'));

  const result = {
    generatedAt: new Date().toISOString(), runTag,
    firstPassMs: firstMs, replayPassMs: replayMs,
    firstApplied: firstStatuses.filter((s) => s === 'applied').length,
    replayedCount: replayStatuses.filter((s) => s === 'replayed').length,
    createdItemsInDb: createdCount,
    conflict: { status: conflictStatus, code: conflictCode },
    budgetMs: 30000,
    verdict: (firstMs <= 30000 && firstStatuses.every((s) => s === 'applied') && replayStatuses.every((s) => s === 'replayed') && createdCount === 100 && conflictStatus === 'error') ? 'PASS' : 'FAIL',
    note: 'One mutation per sync request, matching frontend offline engine pushMutations([one]) behaviour; reference network = loopback to perf stack.',
  };
  writeRaw('perf11-replay.json', result);
  console.log(`[perf11] first=${firstMs}ms replay=${replayMs}ms applied=${result.firstApplied}/100 replayed=${result.replayedCount}/100 dbItems=${createdCount} conflict=${conflictStatus}/${conflictCode} verdict=${result.verdict}`);
  process.exit(result.verdict === 'PASS' ? 0 : 1);
}

main().catch((e) => { console.error('[perf11] failed:', e.message); process.exit(e.code ?? 1); });
