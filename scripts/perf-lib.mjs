// Shared helpers for the WP12 performance lane (Master Plan section 20).
// The perf stack is a separate compose project (akashi-perf, compose.perf.yaml)
// with its own volumes and ports; nothing here touches the dev stack.
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID, generateKeyPairSync, createPrivateKey, sign as cryptoSign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadEnvFile, writeEnvFile } from './env.mjs';

export const PERF_PROJECT = 'akashi-perf';
export const PERF_COMPOSE = ['--env-file', '.env.perf', '-f', 'compose.perf.yaml', '-p', PERF_PROJECT];
export const PERF_BASE = 'http://127.0.0.1:18081';
export const PERF_AUTH = 'http://127.0.0.1:15998';
export const RAW_DIR = 'docs/execution/perf-raw';
export const RUNTIME_DIR = '.runtime/perf';

function hex(bytes = 32) { return randomBytes(bytes).toString('hex'); }
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function mintJWT(privateKey, kid, claims) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
  const payload = { ...claims };
  const data = `${header}.${b64url(JSON.stringify(payload))}`;
  const sig = cryptoSign('sha256', Buffer.from(data), privateKey);
  return `${data}.${b64url(sig)}`;
}

// .env.perf holds only synthetic perf-stack secrets (gitignored via .env.*).
// Generated once; deleting it while perf volumes exist breaks owner login,
// exactly like deleting .env for the dev stack.
export function ensurePerfEnv() {
  const env = loadEnvFile('.env.perf');
  const get = (k) => env.get(k) || '';
  const fresh = !get('POSTGRES_PASSWORD');
  if (fresh) {
    for (const k of ['POSTGRES_PASSWORD', 'AKASHI_OWNER_PASSWORD', 'AKASHI_APP_PASSWORD', 'GOTRUE_DB_PASSWORD', 'MINIO_ROOT_PASSWORD', 'GOTRUE_JWT_SECRET']) {
      if (!get(k)) env.set(k, hex(32));
    }
    env.set('MINIO_ROOT_USER', get('MINIO_ROOT_USER') || 'akashi-perf-admin');
    env.set('STORAGE_BUCKET', get('STORAGE_BUCKET') || 'akashi-private');
    env.set('AKASHI_OWNER_EMAIL', get('AKASHI_OWNER_EMAIL') || 'perf-owner@akashi.local');
    env.set('AKASHI_OWNER_GOTRUE_PASSWORD', get('AKASHI_OWNER_GOTRUE_PASSWORD') || `AkashiPerf-${hex(9)}`);
    env.set('AUTH_ISSUER', 'http://127.0.0.1:15998');
    env.set('LOG_LEVEL', 'info');
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = pair.privateKey.export({ format: 'jwk' });
    jwk.kid = randomUUID(); jwk.alg = 'RS256'; jwk.use = 'sig'; jwk.key_ops = ['sign'];
    env.set('GOTRUE_JWT_KEYS', JSON.stringify([jwk]));
    const now = Math.floor(Date.now() / 1000);
    const issuer = env.get('AUTH_ISSUER');
    env.set('ANON_KEY', mintJWT(pair.privateKey, jwk.kid, { role: 'anon', iss: issuer, aud: 'authenticated', iat: now, exp: now + 10 * 365 * 86400 }));
    env.set('SERVICE_ROLE_KEY', mintJWT(pair.privateKey, jwk.kid, { role: 'service_role', iss: issuer, aud: 'authenticated', iat: now, exp: now + 365 * 86400 }));
    writeEnvFile(env, '.env.perf');
    console.log('[perf] generated .env.perf (synthetic secrets, gitignored)');
  }
  return env;
}

export function run(cmd, args, opts = {}) {
  return new Promise((resolveP, reject) => {
    const piped = opts.capture || opts.input !== undefined;
    const child = spawn(cmd, args, { stdio: piped ? ['pipe', 'pipe', 'pipe'] : 'inherit', shell: false, ...opts.spawnOpts });
    let out = '';
    if (piped) {
      child.stdout.on('data', (d) => { out += d; if (!opts.capture) process.stdout.write(d); });
      child.stderr.on('data', (d) => { out += d; if (!opts.capture) process.stderr.write(d); });
    }
    if (opts.input !== undefined && child.stdin) child.stdin.end(opts.input);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolveP(out) : reject(Object.assign(new Error(`${cmd} exited ${code}`), { code, output: out }))));
  });
}

export function compose(args, opts = {}) {
  return run('docker', ['compose', ...PERF_COMPOSE, ...args], opts);
}

export async function waitFor(url, label, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      last = `status ${res.status}`;
    } catch (e) { last = e.message; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${label} (${url}): ${last}`);
}

// Bring the perf stack up (building images on first run), create the GoTrue
// owner if absent, log in, provision the internal user and ensure one
// workspace exists. Returns { env, token, workspaceId, userId }.
export async function ensurePerfStack({ build = true } = {}) {
  const env = ensurePerfEnv();
  const args = ['up', '-d'];
  if (build) args.push('--build');
  // --wait: do not return while a recreated API container is still
  // starting (observed k6 connection-refused when a migrate-triggered
  // API recreation raced the load start). Healthchecks gate the return.
  args.push('--wait', '--wait-timeout', '180');
  args.push('db', 'auth', 'minio', 'minio-init', 'migrate', 'api');
  await compose(args);
  await waitFor(`${PERF_AUTH}/health`, 'perf gotrue');
  await waitFor(`${PERF_BASE}/readyz`, 'perf api readyz');

  const ownerEmail = env.get('AKASHI_OWNER_EMAIL');
  const ownerPass = env.get('AKASHI_OWNER_GOTRUE_PASSWORD');
  const serviceKey = env.get('SERVICE_ROLE_KEY');
  let res = await fetch(`${PERF_AUTH}/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
    body: JSON.stringify({ email: ownerEmail, password: ownerPass, email_confirm: true, user_metadata: { name: 'Perf Owner' } }),
  });
  let body = await res.json().catch(() => ({}));
  if (res.status === 422 && body.error_code === 'email_exists') {
    console.log('[perf] perf owner already exists in GoTrue');
  } else if (!res.ok) {
    throw new Error(`perf GoTrue admin create failed: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  } else {
    console.log(`[perf] perf owner created (id ${body.id})`);
  }

  const { token } = await perfLogin(env);
  const me = await apiJson(token, 'GET', '/api/v1/me');
  const wsRes = await apiJson(token, 'GET', '/api/v1/workspaces');
  let workspaces = wsRes.body?.workspaces || wsRes.body?.items || [];
  if (!Array.isArray(workspaces) || workspaces.length === 0) {
    const created = await apiJson(token, 'POST', '/api/v1/workspaces', { name: 'Perf Workspace', kind: 'personal', timezone: 'Asia/Manila', currency: 'PHP' });
    workspaces = [created.body];
  }
  const workspaceId = workspaces[0].id;
  mkdirSync(RUNTIME_DIR, { recursive: true });
  writeFileSync(`${RUNTIME_DIR}/state.json`, JSON.stringify({ workspaceId, userSub: me.body?.id || null, email: ownerEmail }, null, 2) + '\n');
  return { env, token, workspaceId, me: me.body };
}

export async function perfLogin(env) {
  const cfg = await (await fetch(`${PERF_BASE}/api/v1/config`)).json();
  const ownerEmail = env.get('AKASHI_OWNER_EMAIL');
  const ownerPass = env.get('AKASHI_OWNER_GOTRUE_PASSWORD');
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(`${PERF_BASE}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.anonKey || '' },
      body: JSON.stringify({ email: ownerEmail, password: ownerPass }),
    });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 12000));
      continue;
    }
    if (!res.ok) throw new Error(`perf owner login failed: ${res.status}`);
    const body = await res.json();
    return { token: body.access_token, expiresIn: body.expires_in ?? 3600 };
  }
  throw new Error('perf owner login rate-limited repeatedly');
}

export async function apiJson(token, method, path, bodyObj) {
  const res = await fetch(`${PERF_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: bodyObj === undefined ? undefined : JSON.stringify(bodyObj),
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* keep null */ }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return { status: res.status, body };
}

export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function summarize(samplesMs) {
  const s = [...samplesMs].sort((a, b) => a - b);
  return {
    count: s.length,
    p50: round2(percentile(s, 50)), p95: round2(percentile(s, 95)), p99: round2(percentile(s, 99)),
    max: round2(s.length ? s[s.length - 1] : null), min: round2(s.length ? s[0] : null),
    mean: round2(s.length ? s.reduce((a, b) => a + b, 0) / s.length : null),
  };
}
function round2(v) { return v === null || v === undefined ? null : Math.round(v * 100) / 100; }
export { round2 };

export function hardwareInfo() {
  let cpu = 'unknown';
  try { cpu = execFileSync('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Processor).Name'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0]; } catch { /* keep unknown */ }
  let ramGiB = null;
  try { ramGiB = Math.round(Number(execFileSync('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory'], { encoding: 'utf8' }).trim()) / 1073741824 * 10) / 10; } catch { /* ignore */ }
  let tool = {};
  try { tool.docker = execFileSync('docker', ['--version'], { encoding: 'utf8' }).trim(); } catch { /* ignore */ }
  try { tool.compose = execFileSync('docker', ['compose', 'version', '--short'], { encoding: 'utf8' }).trim(); } catch { /* ignore */ }
  try { tool.node = process.version; } catch { /* ignore */ }
  return { os: `${process.platform} (Windows 11 host, Git Bash)`, cpu, ramGiB, logicalCpus: execFileSync('node', ['-e', 'console.log(require("os").cpus().length)'], { encoding: 'utf8' }).trim(), versions: tool, osRelease: 'Windows 11 (MINGW64_NT-10.0)' };
}

export function containerLimits() {
  const out = {};
  for (const svc of ['api', 'db']) {
    try {
      const name = execFileSync('docker', ['compose', ...PERF_COMPOSE, 'ps', '-q', svc], { encoding: 'utf8' }).trim();
      if (!name) continue;
      const info = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }));
      const h = info[0].HostConfig || {};
      out[svc] = {
        name: info[0].Name.replace(/^\//, ''),
        image: info[0].Config.Image,
        nanoCpus: h.NanoCpus ?? null,
        memoryBytes: h.Memory ?? 0,
        memorySwapBytes: h.MemorySwap ?? 0,
      };
    } catch { /* container may be down; leave absent */ }
  }
  return out;
}

export function writeRaw(name, data) {
  mkdirSync(RAW_DIR, { recursive: true });
  const path = `${RAW_DIR}/${name}`;
  if (typeof data === 'string') writeFileSync(path, data);
  else writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
  return path;
}

export function psql(input, { capture = true } = {}) {
  return run('docker', ['compose', ...PERF_COMPOSE, 'exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'akashi', '-v', 'ON_ERROR_STOP=1', '-q'], { capture, input });
}

export function readState() {
  if (!existsSync(`${RUNTIME_DIR}/state.json`)) return null;
  return JSON.parse(readFileSync(`${RUNTIME_DIR}/state.json`, 'utf8'));
}

// Poll docker stats + /metrics while a load run executes. Returns samples.
export function startResourceSampler(token, intervalMs = 5000) {
  const samples = [];
  let stopped = false;
  const tick = async () => {
    while (!stopped) {
      const at = new Date().toISOString();
      const sample = { at };
      try {
        const stats = execFileSync('docker', ['stats', '--no-stream', '--format', '{{json .}}', `${PERF_PROJECT}-api-1`, `${PERF_PROJECT}-db-1`], { encoding: 'utf8', timeout: 15000 });
        for (const line of stats.trim().split(/\r?\n/).filter(Boolean)) {
          const j = JSON.parse(line);
          const key = j.Name.includes('-api-') ? 'api' : 'db';
          sample[key] = { memUsage: j.MemUsage, memPerc: j.MemPerc, cpuPerc: j.CPUPerc, netIO: j.NetIO, blockIO: j.BlockIO };
        }
      } catch (e) { sample.statsError = String(e.message).slice(0, 120); }
      if (token) {
        try {
          const res = await fetch(`${PERF_BASE}/metrics`, { headers: { Authorization: `Bearer ${token}` } });
          if (res.ok) {
            const text = await res.text();
            const grab = (re) => { const m = text.match(re); return m ? Number(m[1]) : null; };
            sample.metrics = {
              goroutines: grab(/^akashi_go_goroutines\s+(\d+)/m),
              allocBytes: grab(/^akashi_go_memstats_alloc_bytes\s+(\d+)/m),
              poolTotal: grab(/^akashi_db_pool_total_conn\s+(\d+)/m),
              poolIdle: grab(/^akashi_db_pool_idle_conn\s+(\d+)/m),
              poolAcquiringWait: grab(/^akashi_db_pool_acquire_count_total\s+(\d+)/m),
              outboxPending: grab(/^akashi_outbox_pending\{[^}]*\}\s+(\d+)/m),
              inflight: grab(/^akashi_http_requests_in_flight\s+(\d+)/m),
            };
          }
        } catch { /* metrics sample missed; keep stats only */ }
      }
      samples.push(sample);
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  };
  const promise = tick().catch(() => {});
  return { samples, stop: () => { stopped = true; return promise; } };
}

export function memUsageToMiB(s) {
  // docker stats MemUsage like "123.4MiB / 512MiB"
  const m = String(s || '').match(/^([\d.]+)([KMG]?iB)/);
  if (!m) return null;
  const n = Number(m[1]);
  if (m[2] === 'GiB') return n * 1024;
  if (m[2] === 'KiB') return n / 1024;
  return n;
}

export function cpuPercToNumber(s) {
  const m = String(s || '').match(/^([\d.]+)%/);
  return m ? Number(m[1]) : null;
}
