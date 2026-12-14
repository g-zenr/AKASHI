#!/usr/bin/env node
// Automated restore drill: take a fresh encrypted backup, restore it
// into the isolated akashi-restore-test compose project (own ports and
// volumes, see infrastructure/compose.restore-test.yaml), verify row
// counts + blob checksums, boot the restored auth/api, smoke them, and
// record measured durations to <BACKUP_DIR>/restore-test-result.json.
// The main stack is never stopped, rebuilt, or deleted. Drill volumes
// are kept (no `down -v`); re-runs restore over them with pg_restore
// --clean and bucket mirror-delete.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { mergedEnv, childEnv } from './backup-lib.mjs';

const PROJECT = 'akashi-restore-test';
const COMPOSE = ['compose', '-p', PROJECT, '-f', 'compose.yaml', '-f', 'infrastructure/compose.restore-test.yaml'];
const env = mergedEnv();

// Ephemeral passphrase for a disposable drill backup when none configured.
let ephemeralKey = false;
if (!env.get('BACKUP_PASSPHRASE') && !env.get('BACKUP_KEY_HEX')) {
  env.set('BACKUP_PASSPHRASE', randomBytes(32).toString('hex'));
  ephemeralKey = true;
  console.log('[restore-test] no BACKUP_PASSPHRASE/BACKUP_KEY_HEX set; using an ephemeral passphrase for this disposable drill backup');
}
const backupRoot = resolve(env.get('BACKUP_DIR') || 'backups');
const resultPath = join(backupRoot, 'restore-test-result.json');
const drillEnv = childEnv(env);

function runNode(script, args, label) {
  return new Promise((resolveP, rejectP) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: drillEnv });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; process.stdout.write(d); });
    child.stderr.on('data', (d) => { stderr += d; process.stderr.write(d); });
    child.on('error', rejectP);
    child.on('close', (code) => {
      if (code === 0) resolveP({ stdout, durationMs: Date.now() - t0 });
      else rejectP(new Error(`${label} exited ${code}: ${stderr.slice(-600)}`));
    });
  });
}

function runDocker(args, label) {
  return new Promise((resolveP, rejectP) => {
    const child = spawn('docker', args, { stdio: 'inherit', env: drillEnv, shell: false });
    child.on('error', rejectP);
    child.on('close', (code) => (code === 0 ? resolveP() : rejectP(new Error(`${label} exited ${code}`))));
  });
}

async function waitFor(url, label, timeoutMs = 180000, headers = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { headers });
      if (res.ok) return res;
      last = `status ${res.status}`;
    } catch (e) { last = e.message; }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`timed out waiting for ${label} (${last})`);
}

function lastJson(stdout) {
  for (let i = stdout.lastIndexOf('{'); i >= 0; i = stdout.lastIndexOf('{', i - 1)) {
    try { return JSON.parse(stdout.slice(i)); } catch { /* keep scanning */ }
  }
  throw new Error('no JSON summary in subprocess output');
}

async function main() {
  const started = Date.now();
  mkdirSync(backupRoot, { recursive: true });
  const result = { startedAt: new Date().toISOString(), project: PROJECT, ephemeralKey };

  // Ensure any previous drill stack is stopped (volumes kept on purpose).
  await runDocker([...COMPOSE, 'down'], 'drill down (pre-clean)').catch(() => {});

  const backup = await runNode('scripts/backup.mjs', [], 'backup');
  result.backup = lastJson(backup.stdout);
  result.backupMs = backup.durationMs;
  const backupDir = resolve(result.backup.backupDir);

  const restore = await runNode('scripts/restore.mjs', [backupDir], 'restore');
  result.restore = lastJson(restore.stdout);
  result.restoreMs = restore.durationMs;

  try {
    // Boot restored auth + api on the drill project and smoke them.
    await runDocker([...COMPOSE, 'up', '-d', 'auth', 'api'], 'drill auth/api up');
    await waitFor('http://127.0.0.1:59998/health', 'drill gotrue');
    // Owner login against the restored auth database proves auth restore.
    const ownerEmail = env.get('AKASHI_OWNER_EMAIL') || 'owner@akashi.local';
    const ownerPass = env.get('AKASHI_OWNER_GOTRUE_PASSWORD') || '';
    const login = await fetch('http://127.0.0.1:59998/token?grant_type=password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: env.get('ANON_KEY') || '' },
      body: JSON.stringify({ email: ownerEmail, password: ownerPass }),
    });
    if (!login.ok) throw new Error(`drill owner login failed: ${login.status}`);
    const loginBody = await login.json();
    if (!loginBody.access_token) throw new Error('drill owner login returned no access_token');
    result.ownerLogin = 'pass';

    await waitFor('http://127.0.0.1:18080/healthz', 'drill api healthz');
    await waitFor('http://127.0.0.1:18080/readyz', 'drill api readyz');
    const cfg = await fetch('http://127.0.0.1:18080/api/v1/config');
    if (!cfg.ok) throw new Error(`drill api /config failed: ${cfg.status}`);
    const wsRes = await fetch('http://127.0.0.1:18080/api/v1/workspaces', {
      headers: { Authorization: `Bearer ${loginBody.access_token}` },
    });
    if (!wsRes.ok) throw new Error(`drill api workspaces failed: ${wsRes.status}`);
    result.apiSmoke = 'pass';
  } finally {
    await runDocker([...COMPOSE, 'down'], 'drill down (cleanup)').catch(() => {});
  }

  result.durationMs = Date.now() - started;
  result.finishedAt = new Date().toISOString();
  writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n');
  console.log(`[restore-test] PASS in ${result.durationMs}ms (backup ${result.backupMs}ms, restore ${result.restoreMs}ms); result: ${resultPath}`);
}

main().catch((e) => {
  console.error('[restore-test] FAIL:', e.message);
  process.exit(1);
});
