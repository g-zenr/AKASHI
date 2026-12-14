#!/usr/bin/env node
// Capture EXPLAIN (ANALYZE, BUFFERS) for the hot query shapes behind
// PERF-01/03/04/05 against the seeded perf fixture. Runs as the postgres
// superuser inside the perf DB (RLS bypassed; plans/index use identical).
// Usage: node scripts/perf-explain.mjs --label baseline [--runs 3]
import { readFileSync, existsSync } from 'node:fs';
import { ensurePerfStack, psql, writeRaw, PERF_BASE } from './perf-lib.mjs';

async function main() {
  const args = process.argv.slice(2);
  const label = args.includes('--label') ? args[args.indexOf('--label') + 1] : 'baseline';
  const runs = args.includes('--runs') ? Number(args[args.indexOf('--runs') + 1]) : 3;
  const { token, workspaceId } = await ensurePerfStack({ build: false });
  const whoOut = await psql(`SELECT id::text || '|' || subject FROM users ORDER BY created_at LIMIT 1;`, { capture: true });
  const whoLine = whoOut.split(/\r?\n/).map((s) => s.trim()).find((s) => /^[0-9a-f-]{36}\|/.test(s)) || '';
  const [appUserId, appSubject] = whoLine.split('|');
  const asApp = (q) => `BEGIN; SET LOCAL ROLE akashi_app; SELECT set_config('app.user_id','${appUserId}',true), set_config('app.subject','${appSubject}',true), set_config('app.issuer','http://127.0.0.1:15998',true); EXPLAIN (ANALYZE, BUFFERS) ${q}; ROLLBACK;`;
  const fx = existsSync('.runtime/perf/fixture.json') ? JSON.parse(readFileSync('.runtime/perf/fixture.json', 'utf8')) : null;
  const taskId = fx?.sampleIds?.task;
  const noteId = fx?.sampleIds?.note;
  const rootId = fx?.sampleIds?.graphRoot;
  const ids = [taskId, noteId, rootId].filter(Boolean);
  const idList = ids.map((i) => `'${i}'::uuid`).join(',');

  const queries = {
    'PERF01-list-tasks': `SELECT i.id, i.title, i.body, i.data, i.status, i.updated_at, COALESCE((SELECT array_agg(t.name ORDER BY t.normalized) FROM item_tags it JOIN tags t ON t.id = it.tag_id AND t.workspace_id = it.workspace_id WHERE it.workspace_id = i.workspace_id AND it.item_id = i.id), ARRAY[]::text[]) FROM items i WHERE i.workspace_id='${workspaceId}' AND i.type='task' AND i.deleted_at IS NULL AND i.archived_at IS NULL ORDER BY i.updated_at DESC NULLS LAST, i.id ASC LIMIT 51`,
    'PERF01-list-notes-q-atlas': `SELECT i.id, i.title, i.updated_at FROM items i WHERE i.workspace_id='${workspaceId}' AND i.type='note' AND i.deleted_at IS NULL AND i.archived_at IS NULL AND i.search @@ plainto_tsquery('simple','atlas quokka') ORDER BY i.updated_at DESC NULLS LAST, i.id ASC LIMIT 51`,
    'PERF01-detail-task': `SELECT i.id, i.title, i.body, i.data FROM items i WHERE i.workspace_id='${workspaceId}' AND i.type='task' AND i.id='${taskId}' AND i.deleted_at IS NULL`,
    'PERF03-dashboard-today': `SELECT i.id FROM items i WHERE i.workspace_id='${workspaceId}' AND '2026-12-14'::date IS NOT NULL AND i.deleted_at IS NULL AND i.archived_at IS NULL AND (i.type='task' AND i.status NOT IN ('done','completed','cancelled','achieved','missed','superseded','rejected','failed','abandoned') AND (COALESCE(i.due_date, i.start_date) = '2026-12-14'::date OR (i.start_at >= '2026-12-13T16:00:00Z'::timestamptz AND i.start_at < '2026-12-14T16:00:00Z'::timestamptz))) ORDER BY COALESCE(i.due_date, i.start_date, (i.start_at AT TIME ZONE 'Asia/Manila')::date) NULLS LAST, i.start_at NULLS LAST, i.updated_at DESC, i.id LIMIT 50`,
    'PERF03-dashboard-overdue': `SELECT i.id FROM items i WHERE i.workspace_id='${workspaceId}' AND i.deleted_at IS NULL AND i.archived_at IS NULL AND (i.type='task' AND i.status NOT IN ('done','completed','cancelled','achieved','missed','superseded','rejected','failed','abandoned') AND ((COALESCE(i.due_date, i.start_date) IS NOT NULL AND COALESCE(i.due_date, i.start_date) < '2026-12-14'::date) OR i.start_at < '2026-12-13T16:00:00Z'::timestamptz)) ORDER BY COALESCE(i.due_date, i.start_date, (i.start_at AT TIME ZONE 'Asia/Manila')::date) NULLS LAST, i.start_at NULLS LAST, i.updated_at DESC, i.id LIMIT 50`,
    'PERF03-dashboard-upcoming': `SELECT i.id FROM items i WHERE i.workspace_id='${workspaceId}' AND i.deleted_at IS NULL AND i.archived_at IS NULL AND (i.type='task' AND i.status NOT IN ('done','completed','cancelled','achieved','missed','superseded','rejected','failed','abandoned') AND ((COALESCE(i.due_date, i.start_date) > '2026-12-14'::date AND COALESCE(i.due_date, i.start_date) <= '2026-12-21'::date) OR (i.start_at >= '2026-12-14T16:00:00Z'::timestamptz AND i.start_at < '2026-12-21T16:00:00Z'::timestamptz))) ORDER BY COALESCE(i.due_date, i.start_date, (i.start_at AT TIME ZONE 'Asia/Manila')::date) NULLS LAST, i.start_at NULLS LAST, i.updated_at DESC, i.id LIMIT 50`,
    'PERF04-search-atlas': `SELECT i.id, ts_rank(i.search, plainto_tsquery('simple', 'atlas')) AS rank, COALESCE(NULLIF(ts_headline('simple', i.body, plainto_tsquery('simple', 'atlas'), 'MaxWords=25,MinWords=8'), ''), NULLIF(ts_headline('simple', i.title, plainto_tsquery('simple', 'atlas'), 'MaxWords=25,MinWords=8'), ''), i.title) AS excerpt FROM items i WHERE i.workspace_id='${workspaceId}' AND i.deleted_at IS NULL AND i.search @@ plainto_tsquery('simple', 'atlas') ORDER BY rank DESC, i.updated_at DESC, i.id ASC LIMIT 51`,
    'PERF04-search-quokka': `SELECT i.id, ts_rank(i.search, plainto_tsquery('simple', 'quokka')) AS rank FROM items i WHERE i.workspace_id='${workspaceId}' AND i.deleted_at IS NULL AND i.search @@ plainto_tsquery('simple', 'quokka') ORDER BY rank DESC, i.updated_at DESC, i.id ASC LIMIT 51`,
    'PERF05-graph-neighbors': `SELECT nid FROM (SELECT target_id::text AS nid FROM links WHERE workspace_id='${workspaceId}' AND source_id='${rootId}' UNION SELECT source_id::text AS nid FROM links WHERE workspace_id='${workspaceId}' AND target_id='${rootId}') s LIMIT 201`,
    'PERF05-graph-edges-among': `SELECT id, source_id, target_id, relation FROM links WHERE workspace_id='${workspaceId}' AND source_id = ANY(ARRAY[${idList}]::uuid[]) AND target_id = ANY(ARRAY[${idList}]::uuid[]) ORDER BY source_id, target_id, relation LIMIT 501`,
    'sync-changes': `SELECT i.id, i.change_seq FROM items i WHERE i.workspace_id='${workspaceId}' AND i.change_seq > 0 ORDER BY i.change_seq ASC, i.id ASC LIMIT 51`,
    'sync-tombstones': `SELECT (payload->>'changeSeq')::bigint, payload->>'itemId' FROM outbox WHERE workspace_id='${workspaceId}' AND kind='item_purged' AND (payload->>'changeSeq')::bigint > 0 ORDER BY (payload->>'changeSeq')::bigint ASC LIMIT 51`,
  };

  let out = `# EXPLAIN (ANALYZE, BUFFERS) label=${label} base=${PERF_BASE} workspace=${workspaceId} fixture=${fx?.fixture || 'unknown'} seed=${fx?.seed}\n`;
  for (const [name, q] of Object.entries(queries)) {
    out += `\n## ${name}\n${q}\n`;
    for (let r = 0; r < runs; r++) {
      const res = await psql(asApp(q), { capture: true });
      const timeLine = res.split(/\r?\n/).find((l) => l.includes('Execution Time')) || '';
      out += `--- run ${r + 1} ${timeLine.trim()}\n${res.trim()}\n`;
    }
  }
  const path = writeRaw(`explain-${label}.txt`, out);
  console.log(`[perf-explain] wrote ${path}`);
  console.log(out.split('\n').filter((l) => l.startsWith('##') || l.startsWith('---')).join('\n'));
  void token;
}

main().catch((e) => { console.error('[perf-explain] failed:', e.message); process.exit(e.code ?? 1); });
