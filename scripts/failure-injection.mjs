#!/usr/bin/env node
// ENT-05 failure injection against the running compose stack in this repo:
// stop the database, then storage (MinIO), while the API stays up; verify
// readiness fails safely, errors leak no internals, and recovery loses no
// data. Repeatable:  node scripts/failure-injection.mjs [output.json]
// .env values are read but never printed. Services are always restarted in
// a finally block (compose up -d db minio). Exit 0 only if every check pass.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergedEnv } from './backup-lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = process.argv[2] || '';
const env = mergedEnv();
const base = (env.get('FAILURE_INJECTION_BASE_URL') || 'http://127.0.0.1:8080').replace(/\/$/, '');
const steps = [];
const startedAt = new Date().toISOString();
let failures = 0;

function record(name, pass, detail) {
  steps.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 300) });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}: ${String(detail).slice(0, 200)}`);
  if (!pass) failures++;
}

function compose(...args) {
  const r = spawnSync('docker', ['compose', ...args], { cwd: root, encoding: 'utf8', timeout: 300_000 });
  return { status: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`.trim().slice(-500) };
}

async function req(path, opts = {}, timeoutMs = 20_000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, { ...opts, signal: ctl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, body, text };
  } catch (e) {
    return { status: 0, body: null, text: '', error: e.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

function isSafeError(text) {
  const t = String(text || '').toLowerCase();
  const leaks = ['postgres://', 'password=', 'goroutine ', '.go:', 'panic(', 'select ', 'akashi_owner_password', 'akashi_app_password'];
  return !leaks.some((s) => t.includes(s));
}

async function pollUntil(fn, want, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await fn();
    if (want(last)) return { ok: true, last };
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { ok: false, last, label };
}

async function main() {
  const cfg = await req('/api/v1/config', {}, 30_000);
  record('baseline config', cfg.status === 200 && Boolean(cfg.body?.anonKey), `GET /config -> ${cfg.status}`);
  const email = env.get('AKASHI_OWNER_EMAIL') || 'owner@akashi.local';
  const pass = env.get('AKASHI_OWNER_GOTRUE_PASSWORD') || '';
  if (!pass) throw new Error('AKASHI_OWNER_GOTRUE_PASSWORD not set (run npm run setup)');
  const login = await req('/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: cfg.body.anonKey || '' },
    body: JSON.stringify({ email, password: pass }),
  }, 30_000);
  const token = login.body?.access_token;
  record('owner login (before injection)', login.status === 200 && Boolean(token), `POST /auth/v1/token -> ${login.status}`);
  if (!token) throw new Error('no access token; aborting injection');
  const auth = { Authorization: `Bearer ${token}` };

  const hz = await req('/healthz');
  const rz = await req('/readyz');
  record('baseline healthz+readyz', hz.status === 200 && rz.status === 200, `healthz=${hz.status} readyz=${rz.status}`);

  const wsName = `ENT-05 probe ${new Date().toISOString()}`;
  const wsRes = await req('/api/v1/workspaces', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: wsName, kind: 'personal', timezone: 'Asia/Manila', currency: 'PHP' }),
  });
  const wsId = wsRes.body?.id;
  record('probe workspace created', wsRes.status === 201 && Boolean(wsId), `POST /workspaces -> ${wsRes.status}`);
  if (!wsId) throw new Error('probe workspace failed');

  const taskTitle = `ENT-05 probe task ${Date.now()}`;
  const taskRes = await req(`/api/v1/workspaces/${wsId}/tasks`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: taskTitle }),
  });
  const task = taskRes.body?.item || taskRes.body;
  record('probe task created (data-loss sentinel)', taskRes.status === 201 && Boolean(task?.id), `POST /tasks -> ${taskRes.status} id=${task?.id || 'none'}`);
  if (!task?.id) throw new Error('probe task failed');

  // --- database outage -------------------------------------------------
  const stopDb = compose('stop', 'db');
  record('db stopped', stopDb.status === 0, `docker compose stop db -> ${stopDb.status}`);
  const rzDown = await pollUntil(() => req('/readyz', {}, 10_000), (r) => r.status === 503, 60_000);
  record('readyz fails while db is down', rzDown.ok, `readyz -> ${rzDown.last?.status} body=${JSON.stringify(rzDown.last?.body || {}).slice(0, 120)}`);
  const hzDown = await req('/healthz', {}, 10_000);
  record('healthz stays up while db is down (liveness only)', hzDown.status === 200, `healthz -> ${hzDown.status}`);
  const apiDown = await req(`/api/v1/workspaces/${wsId}/tasks/${task.id}`, { headers: auth }, 25_000);
  const errCode = apiDown.body?.error?.code || '';
  record('API error is safe while db is down', apiDown.status >= 500 && isSafeError(apiDown.text),
    `GET task -> ${apiDown.status} code=${errCode || '(no json error)'} safe=${isSafeError(apiDown.text)}`);

  const upDb = compose('up', '-d', 'db');
  record('db restarted', upDb.status === 0, `docker compose up -d db -> ${upDb.status}`);
  const rzUp = await pollUntil(() => req('/readyz', {}, 10_000), (r) => r.status === 200, 120_000);
  record('readyz recovers after db restart', rzUp.ok, `readyz -> ${rzUp.last?.status}`);
  const taskAgain = await req(`/api/v1/workspaces/${wsId}/tasks/${task.id}`, { headers: auth });
  const taskAgainItem = taskAgain.body?.item || taskAgain.body;
  record('no data loss after db outage', taskAgain.status === 200 && taskAgainItem?.title === taskTitle,
    `GET task -> ${taskAgain.status} titleMatch=${taskAgainItem?.title === taskTitle}`);

  // --- storage outage --------------------------------------------------
  const stopMinio = compose('stop', 'minio');
  record('storage (minio) stopped', stopMinio.status === 0, `docker compose stop minio -> ${stopMinio.status}`);
  const rzStorage = await req('/readyz', {}, 10_000);
  record('readyz during storage outage (db-only probe, expected 200)', rzStorage.status === 200, `readyz -> ${rzStorage.status}`);
  const form = new FormData();
  form.append('file', new Blob(['ent05 probe doc\n'], { type: 'text/plain' }), 'ent05-probe.txt');
  const upDown = await req(`/api/v1/workspaces/${wsId}/documents`, { method: 'POST', headers: auth, body: form }, 60_000);
  const upCode = upDown.body?.error?.code || '';
  record('document upload fails safely while storage is down', upDown.status === 502 && upCode === 'storage_unavailable' && isSafeError(upDown.text),
    `POST document -> ${upDown.status} code=${upCode || '(none)'} safe=${isSafeError(upDown.text)}`);
  const docsDuring = await req(`/api/v1/workspaces/${wsId}/documents?limit=100`, { headers: auth });
  const docsCount = (docsDuring.body?.items || []).length;
  record('no phantom document created during storage outage', docsDuring.status === 200 && docsCount === 0,
    `GET documents -> ${docsDuring.status} count=${docsCount}`);

  const upMinio = compose('up', '-d', 'minio');
  record('storage (minio) restarted', upMinio.status === 0, `docker compose up -d minio -> ${upMinio.status}`);
  const uploadAfter = async () => {
    const f = new FormData();
    f.append('file', new Blob(['ent05 probe doc\n'], { type: 'text/plain' }), 'ent05-probe.txt');
    return req(`/api/v1/workspaces/${wsId}/documents`, { method: 'POST', headers: auth, body: f }, 30_000);
  };
  const upRetry = await pollUntil(uploadAfter, (r) => r.status === 201 || r.status === 200, 180_000);
  const doc = upRetry.last?.body?.item || upRetry.last?.body;
  record('document upload recovers after storage restart', upRetry.ok && Boolean(doc?.id),
    `POST document -> ${upRetry.last?.status} id=${doc?.id || 'none'}`);
  let downloadOk = false;
  let downloadDetail = 'not attempted';
  if (doc?.id) {
    const dl = await req(`/api/v1/workspaces/${wsId}/documents/${doc.id}/download`, { headers: auth }, 30_000);
    downloadOk = dl.status === 200 && dl.text.includes('ent05 probe doc');
    downloadDetail = `GET download -> ${dl.status} contentMatch=${downloadOk}`;
  }
  record('document readable after recovery (no blob data loss)', downloadOk, downloadDetail);

  const taskFinal = await req(`/api/v1/workspaces/${wsId}/tasks/${task.id}`, { headers: auth });
  const taskFinalItem = taskFinal.body?.item || taskFinal.body;
  record('probe task still readable at end', taskFinal.status === 200 && taskFinalItem?.title === taskTitle,
    `GET task -> ${taskFinal.status}`);
  const rzFinal = await req('/readyz');
  record('final readyz healthy', rzFinal.status === 200, `readyz -> ${rzFinal.status}`);

  // Tidy: soft-delete the probe task; the probe workspace itself is
  // synthetic ENT-05 evidence and stays (holds the recovered document).
  if (taskFinalItem?.version) {
    await req(`/api/v1/workspaces/${wsId}/tasks/${task.id}`, {
      method: 'DELETE', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: taskFinalItem.version }),
    });
  }
  return { probeWorkspaceId: wsId, probeTaskId: task.id, probeDocumentId: doc?.id || null };
}

let probe = {};
try {
  probe = await main();
} catch (e) {
  record('injection completed without exception', false, e.message);
} finally {
  const restore = compose('up', '-d', 'db', 'minio');
  console.log(`[failure-injection] restore docker compose up -d db minio -> ${restore.status}`);
}
const evidence = {
  script: 'scripts/failure-injection.mjs',
  startedAt,
  finishedAt: new Date().toISOString(),
  base: 'http://127.0.0.1:8080 (loopback; value not read from .env secrets)',
  ...probe,
  steps,
  failures,
  verdict: failures === 0 ? 'PASS' : 'FAIL',
};
if (outPath) {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(`[failure-injection] evidence written to ${outPath}`);
}
console.log(`[failure-injection] ${evidence.verdict} (${steps.length} checks, ${failures} failures)`);
process.exit(failures === 0 ? 0 : 1);
