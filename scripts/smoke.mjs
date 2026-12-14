#!/usr/bin/env node
// Live smoke test against the running main stack: health endpoints,
// public config, owner login through the same-origin auth proxy, list
// workspaces, create/read/delete one synthetic smoke task, and check the
// protected metrics endpoint. Exits non-zero on the first failure.
import { mergedEnv } from './backup-lib.mjs';

const env = mergedEnv();
const base = (env.get('SMOKE_BASE_URL') || 'http://127.0.0.1:8080').replace(/\/$/, '');

function fail(msg) {
  console.error(`[smoke] FAIL: ${msg}`);
  process.exit(1);
}
function pass(msg) {
  console.log(`[smoke] ok: ${msg}`);
}

async function json(url, opts = {}, label = url) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* keep text */ }
  if (!res.ok) fail(`${label} -> ${res.status}: ${text.slice(0, 200)}`);
  return { status: res.status, body, text, headers: res.headers };
}

async function main() {
  await json(`${base}/healthz`, {}, 'GET /healthz');
  pass('GET /healthz');
  await json(`${base}/readyz`, {}, 'GET /readyz');
  pass('GET /readyz');
  const cfg = await json(`${base}/api/v1/config`, {}, 'GET /api/v1/config');
  if (!cfg.body?.authUrl) fail('config missing authUrl');
  pass('GET /api/v1/config');

  const ownerEmail = env.get('AKASHI_OWNER_EMAIL') || 'owner@akashi.local';
  const ownerPass = env.get('AKASHI_OWNER_GOTRUE_PASSWORD') || '';
  if (!ownerPass) fail('AKASHI_OWNER_GOTRUE_PASSWORD not set (run npm run setup)');
  const login = await json(`${base}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: cfg.body.anonKey || '' },
    body: JSON.stringify({ email: ownerEmail, password: ownerPass }),
  }, 'owner login');
  const token = login.body?.access_token;
  if (!token) fail('owner login returned no access_token');
  pass('owner login via /auth/v1/token');

  const authHeaders = { Authorization: `Bearer ${token}` };
  const ws = await json(`${base}/api/v1/workspaces`, { headers: authHeaders }, 'GET /workspaces');
  const workspaces = ws.body?.workspaces || ws.body?.items || [];
  if (!Array.isArray(workspaces) || workspaces.length === 0) fail('no workspaces for owner');
  pass(`GET /api/v1/workspaces (${workspaces.length})`);
  const wsID = workspaces[0].id;

  const title = `Smoke task ${new Date().toISOString()}`;
  const created = await json(`${base}/api/v1/workspaces/${wsID}/tasks`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  }, 'create smoke task');
  const item = created.body?.item || created.body;
  if (!item?.id) fail(`create smoke task returned no id: ${JSON.stringify(created.body).slice(0, 200)}`);
  pass(`created smoke task ${item.id}`);

  const fetched = await json(`${base}/api/v1/workspaces/${wsID}/tasks/${item.id}`, { headers: authHeaders }, 'get smoke task');
  const fetchedItem = fetched.body?.item || fetched.body;
  if (fetchedItem?.title !== title) fail('smoke task title mismatch on read-back');
  pass('read back smoke task');

  // Soft-delete it (trash) so no synthetic clutter remains visible.
  const version = fetchedItem?.version;
  if (typeof version !== 'number') fail('smoke task read-back missing version');
  await json(`${base}/api/v1/workspaces/${wsID}/tasks/${item.id}`, {
    method: 'DELETE',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ version }),
  }, 'delete smoke task');
  pass('soft-deleted smoke task');

  const metricsToken = env.get('METRICS_TOKEN') || '';
  const headers = metricsToken ? { 'X-Metrics-Token': metricsToken } : authHeaders;
  const metrics = await json(`${base}/metrics`, { headers }, 'GET /metrics');
  if (!metrics.text.includes('akashi_http_requests_total')) fail('metrics missing akashi_http_requests_total');
  pass('GET /metrics (protected)');

  console.log('[smoke] PASS');
}

main().catch((e) => fail(e.message));
