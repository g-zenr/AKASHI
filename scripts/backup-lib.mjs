// Shared helpers for backup.mjs / restore.mjs / restore-test.mjs.
// Encryption format (per file): magic "AKB1", uint32be chunk size, then
// records of nonce(12) || uint32be length || AES-256-GCM ciphertext+tag.
// Chunking keeps memory bounded regardless of dump size.
import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, createHash, createHmac } from 'node:crypto';
import { openSync, readSync, writeSync, closeSync, createWriteStream, readFileSync, rmSync } from 'node:fs';
import { loadEnvFile } from './env.mjs';

export function mergedEnv() {
  const env = new Map(loadEnvFile('.env'));
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) env.set(k, v);
  }
  return env;
}

export function childEnv(env) {
  const out = { ...process.env };
  for (const [k, v] of env) out[k] = v;
  return out;
}

export function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false, ...opts });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (opts.capture === false) process.stdout.write(stdout);
      if (code === 0) resolve({ stdout, stderr, code });
      else reject(Object.assign(new Error(`${cmd} ${args.join(' ')} exited ${code}: ${stderr.slice(-500)}`), { code, stdout, stderr }));
    });
    if (opts.input !== undefined) child.stdin.write(opts.input);
    child.stdin.end();
  });
}

// Stream a command's stdout into a file (pg_dump -> file direction).
export function runToFile(cmd, args, filePath, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { shell: false, ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    const ws = createWriteStream(filePath);
    let stderr = '';
    child.stdout.pipe(ws);
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      ws.end(() => {
        if (code === 0) resolve({ code });
        else reject(Object.assign(new Error(`${cmd} exited ${code}: ${stderr.slice(-500)}`), { code }));
      });
    });
  });
}

export function backupKey(env) {
  const hex = env.get('BACKUP_KEY_HEX') || '';
  if (hex) {
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error('BACKUP_KEY_HEX must be 64 hex characters (32 bytes)');
    return Buffer.from(hex, 'hex');
  }
  const pass = env.get('BACKUP_PASSPHRASE') || '';
  if (!pass) throw new Error('set BACKUP_PASSPHRASE or BACKUP_KEY_HEX (see .env.example)');
  return createHash('sha256').update(pass, 'utf8').digest();
}

const CHUNK = 1024 * 1024;

export function encryptFileSync(key, src, dst) {
  const infd = openSync(src, 'r');
  const outfd = openSync(dst, 'w');
  try {
    const header = Buffer.alloc(8);
    header.write('AKB1', 0, 'ascii');
    header.writeUInt32BE(CHUNK, 4);
    writeSync(outfd, header);
    const buf = Buffer.alloc(CHUNK);
    for (;;) {
      const n = readSync(infd, buf, 0, CHUNK, null);
      if (n === 0) break;
      const chunk = buf.subarray(0, n);
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const ct = Buffer.concat([cipher.update(chunk), cipher.final()]);
      const tag = cipher.getAuthTag();
      const prefix = Buffer.alloc(16);
      nonce.copy(prefix, 0);
      prefix.writeUInt32BE(ct.length + tag.length, 12);
      writeSync(outfd, prefix);
      writeSync(outfd, ct);
      writeSync(outfd, tag);
      if (n < CHUNK) break;
    }
  } finally {
    closeSync(infd);
    closeSync(outfd);
  }
}

export function decryptFileSync(key, src, dst) {
  const infd = openSync(src, 'r');
  const outfd = openSync(dst, 'w');
  try {
    const header = Buffer.alloc(8);
    if (readSync(infd, header, 0, 8, 0) !== 8 || header.toString('ascii', 0, 4) !== 'AKB1') {
      throw new Error(`bad backup format: ${src}`);
    }
    let pos = 8;
    for (;;) {
      const prefix = Buffer.alloc(16);
      const got = readSync(infd, prefix, 0, 16, pos);
      if (got === 0) break;
      if (got !== 16) throw new Error(`truncated backup record in ${src}`);
      pos += 16;
      const len = prefix.readUInt32BE(12);
      const payload = Buffer.alloc(len);
      if (readSync(infd, payload, 0, len, pos) !== len) throw new Error(`truncated backup record in ${src}`);
      pos += len;
      const ct = payload.subarray(0, len - 16);
      const tag = payload.subarray(len - 16);
      const decipher = createDecipheriv('aes-256-gcm', key, prefix.subarray(0, 12));
      decipher.setAuthTag(tag);
      const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
      writeSync(outfd, pt);
    }
  } finally {
    closeSync(infd);
    closeSync(outfd);
  }
}

export function decryptBufferSync(key, src) {
  const tmp = `${src}.dec.tmp`;
  decryptFileSync(key, src, tmp);
  const buf = readFileSync(tmp);
  rmSync(tmp, { force: true });
  return buf;
}

export function sha256FileSync(path) {
  const fd = openSync(path, 'r');
  const h = createHash('sha256');
  const buf = Buffer.alloc(CHUNK);
  try {
    for (;;) {
      const n = readSync(fd, buf, 0, CHUNK, null);
      if (n === 0) break;
      h.update(buf.subarray(0, n));
      if (n < CHUNK) break;
    }
  } finally { closeSync(fd); }
  return h.digest('hex');
}

// --- Minimal SigV4 S3 client (path-style, works with MinIO & S3) ---
export async function s3Request(env, method, urlStr, { body = null, contentType = null } = {}) {
  const ch = createHmac;
  const endpoint = urlStr.origin;
  const accessKey = env.get('STORAGE_ACCESS_KEY') || env.get('MINIO_ROOT_USER') || '';
  const secretKey = env.get('STORAGE_SECRET_KEY') || env.get('MINIO_ROOT_PASSWORD') || '';
  const region = env.get('STORAGE_REGION') || 'us-east-1';
  if (!accessKey || !secretKey) throw new Error('storage credentials missing (STORAGE_ACCESS_KEY/STORAGE_SECRET_KEY or MINIO_ROOT_*)');
  const bodyBuf = body === null ? Buffer.alloc(0) : (Buffer.isBuffer(body) ? body : Buffer.from(body));
  const payloadHash = createHash('sha256').update(bodyBuf).digest('hex');
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const dateStamp = amzDate.slice(0, 8);
  const headers = { host: urlStr.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  if (contentType) headers['content-type'] = contentType;
  if (method === 'PUT' && bodyBuf.length) headers['content-length'] = String(bodyBuf.length);
  const names = Object.keys(headers).sort();
  const canonHeaders = names.map((n) => `${n}:${String(headers[n]).trim()}\n`).join('');
  const canonUri = urlStr.pathname.split('/').map((seg) => encodeURIComponent(decodeURIComponent(seg))).join('/');
  const canonical = [method, canonUri, urlStr.search ? urlStr.search.slice(1) : '', canonHeaders, names.join(';'), payloadHash].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, createHash('sha256').update(canonical).digest('hex')].join('\n');
  const kDate = ch('sha256', 'AWS4' + secretKey).update(dateStamp).digest();
  const kRegion = ch('sha256', kDate).update(region).digest();
  const kService = ch('sha256', kRegion).update('s3').digest();
  const kSigning = ch('sha256', kService).update('aws4_request').digest();
  const signature = ch('sha256', kSigning).update(stringToSign).digest('hex');
  const fetchHeaders = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
  if (contentType) fetchHeaders['Content-Type'] = contentType;
  const res = await fetch(urlStr.toString(), { method, headers: fetchHeaders, body: method === 'GET' || method === 'HEAD' ? undefined : bodyBuf });
  return res;
}

function objectUrl(endpoint, bucket, key) {
  const base = endpoint.replace(/\/$/, '');
  const keyPath = key.split('/').map(encodeURIComponent).join('/');
  return new URL(`${base}/${encodeURIComponent(bucket)}/${keyPath}`);
}

export async function listObjects(env, endpoint, bucket) {
  const keys = [];
  let token = '';
  for (;;) {
    const u = objectUrl(endpoint, bucket, '');
    u.pathname = `/${encodeURIComponent(bucket)}/`;
    u.searchParams.set('list-type', '2');
    u.searchParams.set('max-keys', '1000');
    if (token) u.searchParams.set('continuation-token', token);
    const res = await s3Request(env, 'GET', u);
    const text = await res.text();
    if (!res.ok) throw new Error(`list objects failed ${res.status}: ${text.slice(0, 200)}`);
    const matches = [...text.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => decodeXml(m[1]));
    keys.push(...matches);
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(text);
    if (!truncated) break;
    const next = text.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
    if (!next) break;
    token = decodeXml(next[1]);
  }
  return keys;
}

function decodeXml(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}

export async function getObject(env, endpoint, bucket, key) {
  const res = await s3Request(env, 'GET', objectUrl(endpoint, bucket, key));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`get object ${key} failed ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function putObject(env, endpoint, bucket, key, body, contentType = 'application/octet-stream') {
  const res = await s3Request(env, 'PUT', objectUrl(endpoint, bucket, key), { body, contentType });
  if (!res.ok) throw new Error(`put object ${key} failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function deleteObject(env, endpoint, bucket, key) {
  const res = await s3Request(env, 'DELETE', objectUrl(endpoint, bucket, key));
  if (!res.ok && res.status !== 404) throw new Error(`delete object ${key} failed ${res.status}`);
}

export async function ensureBucket(env, endpoint, bucket) {
  const u = new URL(endpoint.replace(/\/$/, '') + '/' + encodeURIComponent(bucket) + '/');
  const head = await s3Request(env, 'HEAD', u);
  if (head.status === 200) return;
  const res = await s3Request(env, 'PUT', u);
  if (!res.ok && res.status !== 409) throw new Error(`create bucket failed ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export const APP_TABLES = [
  'users', 'user_settings', 'workspaces', 'workspace_members', 'items', 'links', 'tags',
  'item_tags', 'revisions', 'habit_logs', 'activity', 'audit_events', 'mutation_receipts', 'outbox',
];

export async function tableCounts(composeArgs, dbName, env) {
  // composeArgs: array like ['compose', '-p', proj, '-f', f1, '-f', f2]
  const union = APP_TABLES.map((t) => `SELECT '${t}', COUNT(*) FROM ${t}`).join(' UNION ALL ');
  const { stdout } = await run(composeArgs[0], [...composeArgs.slice(1), 'exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', dbName, '-At', '-F', '|', '-c', union], { env: childEnv(env) });
  const counts = {};
  for (const line of stdout.trim().split(/\r?\n/)) {
    if (!line) continue;
    const [name, n] = line.split('|');
    counts[name] = Number(n);
  }
  return counts;
}
