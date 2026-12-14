#!/usr/bin/env node
// Encrypted backup of PostgreSQL (app + auth databases) and private
// document blobs, with a versioned manifest and SHA-256 checksums.
// Payloads are AES-256-GCM encrypted (see backup-lib.mjs); plaintext
// staging files are deleted after encryption. Requires
// BACKUP_PASSPHRASE or BACKUP_KEY_HEX in the environment (see .env.example).
// Flags: --prune-retention (7 daily / 4 weekly / 3 monthly, see docs/backup-restore.md)
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { mergedEnv, childEnv, run, runToFile, backupKey, encryptFileSync, sha256FileSync, listObjects, getObject, tableCounts } from './backup-lib.mjs';

const args = process.argv.slice(2);
const pruneRetention = args.includes('--prune-retention');
const env = mergedEnv();
const key = backupKey(env);
const backupRoot = resolve(env.get('BACKUP_DIR') || 'backups');
const endpoint = (env.get('STORAGE_ENDPOINT') || 'http://127.0.0.1:59000').replace(/\/$/, '');
const bucket = env.get('STORAGE_BUCKET') || 'akashi-private';

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

async function main() {
  const started = Date.now();
  const name = `${stamp()}-${randomBytes(3).toString('hex')}`;
  const dir = join(backupRoot, name);
  mkdirSync(join(dir, 'blobs'), { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* Windows */ }

  // 1) Database dumps (custom format, consistent snapshot per dump).
  const envOpts = { env: childEnv(env) };
  await runToFile('docker', ['compose', 'exec', '-T', 'db', 'pg_dump', '-U', 'postgres', '-d', 'akashi', '-Fc'], join(dir, 'db.dump'), envOpts);
  await runToFile('docker', ['compose', 'exec', '-T', 'db', 'pg_dump', '-U', 'postgres', '-d', 'akashi_auth', '-Fc'], join(dir, 'db-auth.dump'), envOpts);

  // 2) Row counts at backup time (restore verification baseline).
  const counts = await tableCounts(['docker', 'compose'], 'akashi', env);
  const authRes = await run('docker', ['compose', 'exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'akashi_auth', '-At', '-c', 'SELECT COUNT(*) FROM auth.users'], envOpts);
  const authUsers = Number(authRes.stdout.trim() || 0);

  // 3) Private blobs.
  const blobEntries = [];
  let keys = [];
  try {
    keys = await listObjects(env, endpoint, bucket);
  } catch (e) {
    console.error(`[backup] blob listing failed (${e.message}); continuing with no blobs`);
  }
  keys.sort();
  for (let i = 0; i < keys.length; i++) {
    const buf = await getObject(env, endpoint, bucket, keys[i]);
    if (buf === null) continue;
    const plain = join(dir, 'blobs', `${String(i).padStart(4, '0')}.bin`);
    writeFileSync(plain, buf);
    blobEntries.push({
      key: keys[i],
      plain: `blobs/${String(i).padStart(4, '0')}.bin`,
      enc: `blobs/${String(i).padStart(4, '0')}.bin.enc`,
      sha256: createHash('sha256').update(buf).digest('hex'),
      size: buf.length,
    });
  }

  const files = {};
  for (const [id, plain] of [['database', 'db.dump'], ['authDatabase', 'db-auth.dump']]) {
    files[id] = {
      plain, enc: `${plain}.enc`,
      sha256: sha256FileSync(join(dir, plain)),
      size: statSync(join(dir, plain)).size,
    };
  }

  // 4) Encrypt every payload, then delete plaintext.
  for (const f of Object.values(files)) {
    encryptFileSync(key, join(dir, f.plain), join(dir, f.enc));
    rmSync(join(dir, f.plain), { force: true });
  }
  for (const b of blobEntries) {
    encryptFileSync(key, join(dir, b.plain), join(dir, b.enc));
    rmSync(join(dir, b.plain), { force: true });
  }

  const manifest = {
    version: 1,
    app: 'Akashi',
    createdAt: new Date().toISOString(),
    databases: ['akashi', 'akashi_auth'],
    bucket,
    files,
    blobs: blobEntries,
    tableCounts: counts,
    authUsers,
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });

  // 5) Freshness marker for the metrics endpoint + optional retention prune.
  writeFileSync(join(backupRoot, '.last-success'), `${Math.floor(Date.now() / 1000)}\n`);
  let pruned = [];
  if (pruneRetention) pruned = pruneOldBackups(backupRoot);

  const summary = {
    backupDir: dir,
    databases: Object.keys(files).length,
    blobs: blobEntries.length,
    tableCounts: counts,
    authUsers,
    pruned,
    durationMs: Date.now() - started,
  };
  console.log(JSON.stringify(summary, null, 2));
}

function isoWeekKey(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${week}`;
}

// Retention: keep everything <= N days old (default 7), then the newest
// backup of each of the next 4 ISO weeks, then the newest of each of
// the next 3 months. All other backup directories are deleted.
function pruneOldBackups(root) {
  const keepDays = Number(process.env.BACKUP_RETENTION_DAYS || 7);
  const entries = [];
  for (const name of readdirSync(root)) {
    const p = join(root, name);
    try {
      if (!statSync(p).isDirectory()) continue;
      const m = JSON.parse(readFileSync(join(p, 'manifest.json'), 'utf8'));
      entries.push({ name, path: p, at: new Date(m.createdAt) });
    } catch { /* not a backup dir */ }
  }
  entries.sort((a, b) => b.at - a.at);
  const now = Date.now();
  const keep = new Set();
  const dailyCutoff = now - keepDays * 86400000;
  for (const e of entries) if (e.at.getTime() >= dailyCutoff) keep.add(e.name);
  const older = entries.filter((e) => !keep.has(e.name));
  const weeks = new Map();
  for (const e of older) {
    const wk = isoWeekKey(e.at);
    if (!weeks.has(wk)) weeks.set(wk, e);
  }
  for (const e of [...weeks.values()].slice(0, 4)) keep.add(e.name);
  const rest = older.filter((e) => !keep.has(e.name));
  const months = new Map();
  for (const e of rest) {
    const mk = `${e.at.getFullYear()}-${e.at.getMonth()}`;
    if (!months.has(mk)) months.set(mk, e);
  }
  for (const e of [...months.values()].slice(0, 3)) keep.add(e.name);
  const pruned = [];
  for (const e of entries) {
    if (!keep.has(e.name)) {
      rmSync(e.path, { recursive: true, force: true });
      pruned.push(e.name);
    }
  }
  return pruned;
}

main().catch((e) => {
  console.error('[backup] failed:', e.message);
  process.exit(1);
});
