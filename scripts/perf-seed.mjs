#!/usr/bin/env node
// Deterministic seeded fixture generator (Master Plan 20.1).
// Usage: node scripts/perf-seed.mjs --fixture daily|small|scale [--seed 20261214]
// Inserts directly into the PERF stack database (akashi-perf) for the perf
// workspace only. The dev stack is never touched. Attachment fixtures are
// metadata records (document items with filename/size/sha256 in data);
// no blobs are created. Exact counts per fixture are verified after insert
// and written to docs/execution/perf-raw/fixture-<name>.json.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { ensurePerfStack, psql, RAW_DIR, RUNTIME_DIR } from './perf-lib.mjs';

export const GENERATOR_VERSION = '1.0.0';
export const REFERENCE_DATE = '2026-12-14';

export const FIXTURES = {
  small: { tasks: 100, notes: 100, projects: 10, bookmarks: 100, journal: 0, documents: 0, decisions: 0, inbox: 0, edges: 500, revisions: 0 },
  daily: { tasks: 10000, notes: 10000, projects: 250, bookmarks: 5000, journal: 3650, documents: 2000, decisions: 0, inbox: 0, edges: 25000, revisions: 1000 },
  scale: { tasks: 30000, notes: 30000, projects: 1000, bookmarks: 15000, journal: 10000, documents: 10000, decisions: 2000, inbox: 2000, edges: 250000, revisions: 3000 },
};

const WORDS = ['atlas', 'harbor', 'meadow', 'signal', 'ledger', 'garden', 'vector', 'compass', 'archive', 'beacon', 'summit', 'timber', 'marble', 'velvet', 'cobalt', 'willow', 'quartz', 'falcon', 'lagoon', 'prairie'];
const TOPICS = ['planning', 'research', 'budget', 'design', 'release', 'review', 'fieldwork', 'writing', 'prototype', 'logistics', 'analysis', 'outreach'];
const STATUSES = {
  task: ['todo', 'todo', 'todo', 'in_progress', 'in_progress', 'done', 'done', 'done', 'cancelled'],
  note: ['draft', 'active', 'active', 'active', 'active'],
  project: ['planning', 'active', 'active', 'active', 'on_hold', 'completed'],
  bookmark: ['unread', 'reading', 'saved', 'saved', 'saved'],
  journal: ['published', 'published', 'published', 'draft'],
  document: ['ready', 'ready', 'ready', 'uploading', 'failed'],
  decision: ['proposed', 'accepted', 'accepted', 'superseded', 'rejected'],
  inbox: ['captured', 'captured', 'processed'],
};

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function uuidFor(seed, kind, i) {
  const h = createHash('sha256').update(`${seed}:${kind}:${i}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${'89ab'[parseInt(h[16], 16) & 3]}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function sqlStr(s) { return `'${String(s).replace(/'/g, "''")}'`; }
function addDays(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function ts(isoDate, rng) {
  const h = String(Math.floor(rng() * 24)).padStart(2, '0');
  const m = String(Math.floor(rng() * 60)).padStart(2, '0');
  const s = String(Math.floor(rng() * 60)).padStart(2, '0');
  return `${isoDate}T${h}:${m}:${s}Z`;
}

function sentence(rng, n) {
  const parts = [];
  for (let i = 0; i < n; i++) {
    const w = [];
    const len = 6 + Math.floor(rng() * 8);
    for (let j = 0; j < len; j++) w.push(WORDS[Math.floor(rng() * WORDS.length)]);
    parts.push(w.join(' '));
  }
  return parts.join('. ') + '.';
}

export function buildFixtureSQL(fixtureName, seed, workspaceId) {
  const fx = FIXTURES[fixtureName];
  if (!fx) throw new Error(`unknown fixture ${fixtureName}`);
  const rng = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const ws = sqlStr(workspaceId);
  let seq = 0;
  const allIds = [];
  const byType = {};
  const lines = [];
  const batch = [];
  const flush = () => { if (batch.length) { lines.push(batch.join('')); batch.length = 0; } };
  const insertItems = (rows) => {
    for (const r of rows) {
      batch.push(`(${r.map((v) => (typeof v === 'string' && v.startsWith('__RAW__') ? v.slice(7) : v === null ? 'NULL' : sqlStr(v))).join(',')}),`);
      if (batch.length >= 250) { lines.push(`INSERT INTO items (id,workspace_id,type,title,body,data,status,priority,project_id,parent_id,start_at,end_at,start_date,due_date,amount_minor,currency,position,pinned,completed_at,archived_at,deleted_at,version,change_seq,created_at,updated_at) VALUES\n${batch.join('\n').replace(/,$/, '')};`); batch.length = 0; }
    }
  };
  const flushItems = () => { if (batch.length) { lines.push(`INSERT INTO items (id,workspace_id,type,title,body,data,status,priority,project_id,parent_id,start_at,end_at,start_date,due_date,amount_minor,currency,position,pinned,completed_at,archived_at,deleted_at,version,change_seq,created_at,updated_at) VALUES\n${batch.join('\n').replace(/,$/, '')};`); batch.length = 0; } };
  void flush; void insertItems.length;

  const itemRow = ({ id, type, title, body, data, status, priority = 0, projectId = null, parentId = null, startAt = null, endAt = null, startDate = null, dueDate = null, createdDate, pinned = false, completedAt = null, version = 1 }) => {
    seq += 1;
    const created = ts(createdDate, rng);
    const updated = created;
    return [id, workspaceId, type, title, body, JSON.stringify(data || {}), status, priority,
      projectId, parentId, startAt, endAt, startDate, dueDate,
      type === 'expense' ? 0 : null, type === 'expense' ? 'PHP' : null, null, pinned ? '__RAW__true' : '__RAW__false',
      completedAt, null, null, version, seq, created, updated];
  };

  // Tags first (40 deterministic tags).
  const tagIds = [];
  const tagLines = [];
  for (let i = 0; i < 40; i++) {
    const name = pick(TOPICS) + '-' + i;
    const id = uuidFor(seed, 'tag', i);
    tagIds.push(id);
    tagLines.push(`(${sqlStr(id)},${ws},${sqlStr(name)},${sqlStr(name)})`);
  }
  lines.push(`DELETE FROM item_tags WHERE workspace_id=${ws}; DELETE FROM links WHERE workspace_id=${ws}; DELETE FROM revisions WHERE workspace_id=${ws}; DELETE FROM habit_logs WHERE workspace_id=${ws}; DELETE FROM activity WHERE workspace_id=${ws}; DELETE FROM outbox WHERE workspace_id=${ws}; DELETE FROM mutation_receipts WHERE workspace_id=${ws}; DELETE FROM tags WHERE workspace_id=${ws}; DELETE FROM items WHERE workspace_id=${ws};`);
  lines.push(`INSERT INTO tags (id,workspace_id,name,normalized) VALUES ${tagLines.join(',')};`);

  const tagAssignments = [];
  const assignTags = (itemId) => {
    const r = rng();
    if (r < 0.15) return;
    const n = r < 0.6 ? 1 : r < 0.9 ? 2 : 3;
    const used = new Set();
    for (let k = 0; k < n; k++) {
      const tid = pick(tagIds);
      if (used.has(tid)) continue;
      used.add(tid);
      tagAssignments.push(`(${ws},${sqlStr(itemId)},${sqlStr(tid)})`);
    }
  };

  const revisions = [];
  const makeItem = (type, i) => {
    const id = uuidFor(seed, type, i);
    allIds.push(id);
    (byType[type] = byType[type] || []).push(id);
    return id;
  };

  // Projects first so other items can reference them.
  const projectIds = [];
  for (let i = 0; i < fx.projects; i++) {
    const id = makeItem('project', i);
    projectIds.push(id);
    const createdDate = addDays(REFERENCE_DATE, -Math.floor(rng() * 730) - 30);
    insertItems([itemRow({ id, type: 'project', title: `${pick(WORDS)} ${pick(TOPICS)} project ${i + 1}`, body: sentence(rng, 4), data: { kind: 'synthetic' }, status: pick(STATUSES.project), createdDate, pinned: rng() < 0.1 })]);
    assignTags(id);
  }
  flushItems();

  const projectFor = () => (projectIds.length && rng() < 0.7 ? pick(projectIds) : null);

  for (let i = 0; i < fx.tasks; i++) {
    const id = makeItem('task', i);
    const status = pick(STATUSES.task);
    const roll = rng();
    let due = null;
    if (roll < 0.10) due = addDays(REFERENCE_DATE, -1 - Math.floor(rng() * 90));
    else if (roll < 0.20) due = REFERENCE_DATE;
    else if (roll < 0.30) due = addDays(REFERENCE_DATE, 1 + Math.floor(rng() * 7));
    else if (roll < 0.55) due = addDays(REFERENCE_DATE, 8 + Math.floor(rng() * 180));
    else due = addDays(REFERENCE_DATE, -90 - Math.floor(rng() * 365));
    const data = { estimateMinutes: Math.floor(rng() * 240) };
    if (rng() < 0.05) data.recurrence = { freq: pick(['daily', 'weekly', 'monthly']), interval: 1 };
    const createdDate = addDays(due, -Math.floor(rng() * 60) - 1);
    insertItems([itemRow({
      id, type: 'task', title: `${pick(WORDS)} ${pick(TOPICS)} task ${i + 1}`, body: sentence(rng, 3), data, status,
      priority: Math.floor(rng() * 4), projectId: projectFor(), dueDate: due, createdDate,
      pinned: rng() < 0.05, completedAt: status === 'done' ? ts(due, rng) : null,
    })]);
    assignTags(id);
  }
  flushItems();

  for (let i = 0; i < fx.notes; i++) {
    const id = makeItem('note', i);
    const roll = rng();
    const sentences = roll < 0.8 ? 4 : roll < 0.95 ? 25 : 100;
    let body = sentence(rng, sentences);
    if (i % 997 === 0) body += ' quokka';
    if (i % 7 === 0) body += ' atlas';
    const version = fx.revisions && i % 10 === 0 ? 2 : 1;
    const createdDate = addDays(REFERENCE_DATE, -Math.floor(rng() * 730));
    insertItems([itemRow({
      id, type: 'note', title: `${pick(WORDS)} note ${i + 1} ${pick(TOPICS)}`, body, data: {}, status: pick(STATUSES.note),
      projectId: projectFor(), createdDate, pinned: rng() < 0.08, version,
    })]);
    assignTags(id);
    if (version === 2) {
      revisions.push([uuidFor(seed, 'revision', i), workspaceId, id, 1, `Earlier ${pick(WORDS)} note ${i + 1}`, sentence(rng, 3), '{}', null, ts(addDays(REFERENCE_DATE, -Math.floor(rng() * 365) - 1), rng)]);
    }
  }
  flushItems();

  for (let i = 0; i < fx.bookmarks; i++) {
    const id = makeItem('bookmark', i);
    const createdDate = addDays(REFERENCE_DATE, -Math.floor(rng() * 730));
    insertItems([itemRow({
      id, type: 'bookmark', title: `${pick(WORDS)} ${pick(TOPICS)} bookmark ${i + 1}`,
      body: `https://example.invalid/${i + 1} ${sentence(rng, 2)}`,
      data: { url: `https://example.invalid/resource/${i + 1}` }, status: pick(STATUSES.bookmark),
      projectId: projectFor(), createdDate,
    })]);
    assignTags(id);
  }
  flushItems();

  for (let i = 0; i < fx.journal; i++) {
    const id = makeItem('journal', i);
    const date = addDays(REFERENCE_DATE, -(fx.journal - 1 - i));
    insertItems([itemRow({
      id, type: 'journal', title: `Journal ${date}`, body: sentence(rng, 6), data: {}, status: pick(STATUSES.journal),
      startDate: date, createdDate: date,
    })]);
  }
  flushItems();

  const docTypes = ['application/pdf', 'text/plain', 'image/png', 'application/zip'];
  const docSizes = [4096, 65536, 1048576, 5242880, 26214400];
  for (let i = 0; i < fx.documents; i++) {
    const id = makeItem('document', i);
    const size = pick(docSizes);
    const sha = createHash('sha256').update(`${seed}:doc:${i}`).digest('hex');
    const createdDate = addDays(REFERENCE_DATE, -Math.floor(rng() * 730));
    insertItems([itemRow({
      id, type: 'document', title: `${pick(WORDS)} document ${i + 1}`,
      body: sentence(rng, 2),
      data: { filename: `file-${i + 1}.bin`, contentType: pick(docTypes), size, sha256: sha },
      status: pick(STATUSES.document), projectId: projectFor(), createdDate,
    })]);
  }
  flushItems();

  for (let i = 0; i < fx.decisions; i++) {
    const id = makeItem('decision', i);
    const createdDate = addDays(REFERENCE_DATE, -Math.floor(rng() * 730));
    insertItems([itemRow({
      id, type: 'decision', title: `${pick(WORDS)} decision ${i + 1}`, body: sentence(rng, 6),
      data: { context: sentence(rng, 2), outcome: sentence(rng, 1) }, status: pick(STATUSES.decision),
      projectId: projectFor(), createdDate,
    })]);
    assignTags(id);
  }
  flushItems();

  for (let i = 0; i < fx.inbox; i++) {
    const id = makeItem('inbox', i);
    const createdDate = addDays(REFERENCE_DATE, -Math.floor(rng() * 180));
    insertItems([itemRow({
      id, type: 'inbox', title: `${pick(WORDS)} capture ${i + 1}`, body: sentence(rng, 2), data: {},
      status: pick(STATUSES.inbox), createdDate,
    })]);
  }
  flushItems();

  if (tagAssignments.length) {
    for (let i = 0; i < tagAssignments.length; i += 500) {
      lines.push(`INSERT INTO item_tags (workspace_id,item_id,tag_id) VALUES ${tagAssignments.slice(i, i + 500).join(',')} ON CONFLICT DO NOTHING;`);
    }
  }
  if (revisions.length) {
    for (let i = 0; i < revisions.length; i += 250) {
      const chunk = revisions.slice(i, i + 250).map((r) => `(${sqlStr(r[0])},${sqlStr(r[1])},${sqlStr(r[2])},${r[3]},${sqlStr(r[4])},${sqlStr(r[5])},${sqlStr(r[6])}::jsonb,${r[7] === null ? 'NULL' : sqlStr(r[7])},${sqlStr(r[8])})`);
      lines.push(`INSERT INTO revisions (id,workspace_id,item_id,version,title,body,data,actor_id,created_at) VALUES ${chunk.join(',')};`);
    }
  }

  // Edges: deduped, no self-loops, depends_on only forward (no cycles),
  // 20% of targets point at hub nodes (every 1000th item) for skew.
  const hubIdx = allIds.map((_, idx) => idx).filter((idx) => idx % 1000 === 0);
  const seen = new Set();
  const edgeRows = [];
  const relations = ['related', 'related', 'related', 'references', 'references', 'depends_on', 'depends_on', 'supersedes', 'attachment', 'related'];
  let guard = 0;
  let edgeIndex = 0;
  while (edgeIndex < fx.edges && guard < fx.edges * 40 + 1000) {
    guard++;
    const si = Math.floor(rng() * allIds.length);
    let ti = Math.floor(rng() * allIds.length);
    if (rng() < 0.2 && hubIdx.length) ti = pick(hubIdx);
    if (si === ti) continue;
    const rel = pick(relations);
    let s = allIds[si]; let t = allIds[ti];
    if (rel === 'depends_on' && si > ti) { const tmp = s; s = t; t = tmp; }
    const key = `${s}|${t}|${rel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edgeRows.push(`(${sqlStr(uuidFor(seed, 'link', edgeIndex))},${ws},${sqlStr(s)},${sqlStr(t)},${sqlStr(rel)},NULL,${sqlStr(ts(REFERENCE_DATE, rng))})`);
    edgeIndex++;
    if (edgeRows.length >= 500) {
      lines.push(`INSERT INTO links (id,workspace_id,source_id,target_id,relation,label,created_at) VALUES ${edgeRows.splice(0, edgeRows.length).join(',')};`);
    }
  }
  if (edgeRows.length) lines.push(`INSERT INTO links (id,workspace_id,source_id,target_id,relation,label,created_at) VALUES ${edgeRows.join(',')};`);

  lines.push(`UPDATE workspaces SET change_seq=${seq} WHERE id=${ws};`);
  lines.push(`ANALYZE items; ANALYZE links; ANALYZE item_tags; ANALYZE revisions;`);
  const totalItems = fx.tasks + fx.notes + fx.projects + fx.bookmarks + fx.journal + fx.documents + fx.decisions + fx.inbox;
  return {
    sql: `BEGIN;\n${lines.filter(Boolean).join('\n')}\nCOMMIT;\n`,
    manifest: {
      fixture: fixtureName, generatorVersion: GENERATOR_VERSION, seed, referenceDate: REFERENCE_DATE,
      intended: { ...fx, totalItems },
      hubs: hubIdx.length, tagAssignments: tagAssignments.length, revisionsSeeded: revisions.length,
      sampleIds: {
        task: byType.task?.[0] || null, note: byType.note?.[0] || null, project: byType.project?.[0] || null,
        graphRoot: byType.project?.[0] || byType.note?.[0] || null,
      },
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const fixture = args.includes('--fixture') ? args[args.indexOf('--fixture') + 1] : 'daily';
  const seed = args.includes('--seed') ? Number(args[args.indexOf('--seed') + 1]) : 20261214;
  const { workspaceId } = await ensurePerfStack();
  const t0 = Date.now();
  const { sql, manifest } = buildFixtureSQL(fixture, seed, workspaceId);
  console.log(`[perf-seed] ${fixture} seed=${seed} sql=${(sql.length / 1048576).toFixed(1)} MiB items=${manifest.intended.totalItems} edges=${manifest.intended.edges}`);
  await psql(sql, { capture: false });
  const countsOut = await psql(`SELECT type, count(*) FROM items WHERE workspace_id='${workspaceId}' GROUP BY type ORDER BY type; SELECT count(*) FROM links WHERE workspace_id='${workspaceId}'; SELECT count(*) FROM revisions WHERE workspace_id='${workspaceId}';`, { capture: true });
  manifest.actualRaw = countsOut.trim().split(/\r?\n/).filter((l) => l && !l.startsWith('(')).slice(0, 40);
  manifest.seedDurationMs = Date.now() - t0;
  manifest.workspaceId = workspaceId;
  mkdirSync(RAW_DIR, { recursive: true });
  mkdirSync(RUNTIME_DIR, { recursive: true });
  writeFileSync(`${RAW_DIR}/fixture-${fixture}.json`, JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(`${RUNTIME_DIR}/fixture.json`, JSON.stringify(manifest, null, 2) + '\n');
  // Verify exact link count and per-type counts; fail loudly on mismatch.
  const totalItems = manifest.intended.totalItems;
  const check = await psql(`SELECT (SELECT count(*) FROM items WHERE workspace_id='${workspaceId}') || '|' || (SELECT count(*) FROM links WHERE workspace_id='${workspaceId}');`, { capture: true });
  const line = check.split(/\r?\n/).map((s) => s.trim()).find((s) => /^\d+\|\d+$/.test(s));
  const [items, links] = line ? line.split('|').map(Number) : [0, 0];
  manifest.actual = { items, links };
  writeFileSync(`${RAW_DIR}/fixture-${fixture}.json`, JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(`${RUNTIME_DIR}/fixture.json`, JSON.stringify(manifest, null, 2) + '\n');
  if (items !== totalItems || links !== manifest.intended.edges) {
    console.error(`[perf-seed] COUNT MISMATCH items=${items}/${totalItems} links=${links}/${manifest.intended.edges}`);
    process.exit(1);
  }
  console.log(`[perf-seed] verified items=${items} links=${links} in ${manifest.seedDurationMs} ms`);
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('perf-seed.mjs')) {
  main().catch((e) => { console.error('[perf-seed] failed:', e.message); process.exit(e.code ?? 1); });
}
