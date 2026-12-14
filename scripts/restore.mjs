#!/usr/bin/env node
// Restore an encrypted Akashi backup (scripts/backup.mjs) into an
// isolated target: separate compose project, separate ports and volumes.
// Usage:
//   node scripts/restore.mjs <backupDir> [--project akashi-restore-test]
//     [--endpoint http://127.0.0.1:59002]
// Defaults target the restore-test project defined in
// infrastructure/compose.restore-test.yaml. The main stack is never touched.
import { readFileSync, existsSync, rmSync, mkdtempSync, createReadStream } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { mergedEnv, childEnv, run, backupKey, decryptFileSync, decryptBufferSync, sha256FileSync, listObjects, putObject, deleteObject, ensureBucket, tableCounts } from './backup-lib.mjs';

const argv = process.argv.slice(2);
const positional = argv.find((a) => !a.startsWith('--') && !String(argv[argv.indexOf(a) - 1]).startsWith('--'));
function flag(name, def) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
}
const backupDir = resolve(positional || '');
const project = flag('--project', 'akashi-restore-test');
const endpoint = (flag('--endpoint', 'http://127.0.0.1:59002') || '').replace(/\/$/, '');
const env = mergedEnv();
const key = backupKey(env);
const composeBase = ['docker', 'compose', '-p', project, '-f', 'compose.yaml', '-f', 'infrastructure/compose.restore-test.yaml'];
const envOpts = { env: childEnv(env) };

async function waitReady(label, fn, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try { if (await fn()) return; } catch (e) { last = e.message; }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`timed out waiting for ${label} (${last})`);
}

// --clean --if-exists makes re-runs into a drill project idempotent
// without ever deleting volumes.
function runStreamingPgRestore(dbName, dumpPath) {
  return new Promise((resolveP, rejectP) => {
    import('node:child_process').then(({ spawn }) => {
      const child = spawn('docker', [...composeBase.slice(1), 'exec', '-T', 'db', 'pg_restore', '-U', 'postgres', '-d', dbName, '--clean', '--if-exists', '--exit-on-error'], { env: childEnv(env), stdio: ['pipe', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d; });
      child.stdout.on('data', () => {});
      child.on('error', rejectP);
      child.on('close', (code) => {
        if (code === 0) resolveP();
        else rejectP(new Error(`pg_restore into ${dbName} exited ${code}: ${stderr.slice(-800)}`));
      });
      createReadStream(dumpPath).pipe(child.stdin);
    });
  });
}

async function main() {
  if (!positional || !existsSync(join(backupDir, 'manifest.json'))) {
    console.error('usage: node scripts/restore.mjs <backupDir> [--project NAME] [--endpoint URL]');
    process.exit(2);
  }
  const started = Date.now();
  const manifest = JSON.parse(readFileSync(join(backupDir, 'manifest.json'), 'utf8'));
  if (manifest.version !== 1) throw new Error(`unsupported backup manifest version ${manifest.version}`);
  const bucket = manifest.bucket || env.get('STORAGE_BUCKET') || 'akashi-private';
  const tmp = mkdtempSync(join(tmpdir(), 'akashi-restore-'));
  try {
    // 1) Decrypt databases, verify plaintext SHA-256 against the manifest.
    const dumps = {};
    for (const [id, dbName] of [['database', 'akashi'], ['authDatabase', 'akashi_auth']]) {
      const spec = manifest.files?.[id];
      if (!spec) throw new Error(`manifest missing ${id} dump`);
      const plain = join(tmp, `${id}.dump`);
      decryptFileSync(key, join(backupDir, spec.enc), plain);
      const got = sha256FileSync(plain);
      if (got !== spec.sha256) throw new Error(`checksum mismatch for ${id}: manifest ${spec.sha256}, decrypted ${got}`);
      dumps[dbName] = plain;
    }

    // 2) Bring the isolated db/minio up and restore.
    await run(composeBase[0], [...composeBase.slice(1), 'up', '-d', 'db', 'minio'], envOpts);
    await waitReady('restore db', async () => {
      const r = await run(composeBase[0], [...composeBase.slice(1), 'exec', '-T', 'db', 'pg_isready', '-U', 'postgres'], envOpts);
      return r.stdout.includes('accepting connections');
    });
    await runStreamingPgRestore('akashi', dumps.akashi);
    await runStreamingPgRestore('akashi_auth', dumps.akashi_auth);

    // 3) Blobs: remove anything not in the manifest, upload + verify each.
    await waitReady('restore minio', async () => {
      const res = await fetch(`${endpoint}/minio/health/live`);
      return res.ok;
    });
    await ensureBucket(env, endpoint, bucket);
    const wanted = new Set(manifest.blobs.map((b) => b.key));
    const existing = await listObjects(env, endpoint, bucket);
    for (const k of existing) {
      if (!wanted.has(k)) await deleteObject(env, endpoint, bucket, k);
    }
    let blobsUploaded = 0;
    for (const b of manifest.blobs) {
      const buf = decryptBufferSync(key, join(backupDir, b.enc));
      const got = createHash('sha256').update(buf).digest('hex');
      if (got !== b.sha256) throw new Error(`checksum mismatch decrypting blob ${b.key}`);
      await putObject(env, endpoint, bucket, b.key, buf);
      blobsUploaded++;
    }

    // 4) Verify: row counts vs manifest, auth user count, blob hashes
    //    re-read from the target bucket.
    const counts = await tableCounts(composeBase, 'akashi', env);
    const mismatches = [];
    for (const [t, want] of Object.entries(manifest.tableCounts || {})) {
      if (counts[t] !== want) mismatches.push(`${t}: manifest ${want}, restored ${counts[t]}`);
    }
    const authRes = await run(composeBase[0], [...composeBase.slice(1), 'exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'akashi_auth', '-At', '-c', 'SELECT COUNT(*) FROM auth.users'], envOpts);
    const authUsers = Number(authRes.stdout.trim() || 0);
    if (manifest.authUsers !== undefined && authUsers !== manifest.authUsers) {
      mismatches.push(`auth.users: manifest ${manifest.authUsers}, restored ${authUsers}`);
    }
    const { getObject } = await import('./backup-lib.mjs');
    for (const b of manifest.blobs) {
      const buf = await getObject(env, endpoint, bucket, b.key);
      if (buf === null) { mismatches.push(`blob missing after restore: ${b.key}`); continue; }
      const got = createHash('sha256').update(buf).digest('hex');
      if (got !== b.sha256) mismatches.push(`blob checksum mismatch after restore: ${b.key}`);
    }
    if (mismatches.length) throw new Error(`restore verification failed:\n${mismatches.join('\n')}`);

    console.log(JSON.stringify({
      backupDir,
      project,
      endpoint,
      bucket,
      blobsUploaded,
      tableCounts: counts,
      authUsers,
      countsMatch: true,
      durationMs: Date.now() - started,
    }, null, 2));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error('[restore] failed:', e.message);
  process.exit(1);
});
