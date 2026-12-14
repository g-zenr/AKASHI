#!/usr/bin/env node
// Akashi local setup: generate .env secrets (only when absent), start the
// compose stack, run migrations as akashi_owner, create the owner user
// through the GoTrue admin API. Idempotent; safe to re-run.
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID, generateKeyPairSync, createPrivateKey, sign as cryptoSign } from 'node:crypto';
import { loadEnvFile, writeEnvFile } from './env.mjs';

const AUTH_ISSUER_DEFAULT = 'http://127.0.0.1:59999';
const GOTRUE_URL_DEFAULT = 'http://127.0.0.1:59999';

function hex(bytes = 32) {
  return randomBytes(bytes).toString('hex');
}

function isPlaceholder(v) {
  return !v || v.includes('change-me') || v.includes('replace-by-setup');
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function mintJWT(privateKey, claims) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: claims.__kid }));
  const payload = { ...claims };
  delete payload.__kid;
  const data = `${header}.${b64url(JSON.stringify(payload))}`;
  const sig = cryptoSign('sha256', Buffer.from(data), privateKey);
  return `${data}.${b64url(sig)}`;
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: false, ...opts });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
  });
}

async function waitFor(url, label, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastErr = `status ${res.status}`;
    } catch (e) {
      lastErr = e.message;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${label} (${url}): ${lastErr}`);
}

async function main() {
  const env = loadEnvFile('.env');
  const set = (k, v) => env.set(k, v);
  const get = (k) => env.get(k) || '';

  // --- secrets (generated only when absent/placeholder) ---
  for (const key of ['POSTGRES_PASSWORD', 'AKASHI_OWNER_PASSWORD', 'AKASHI_APP_PASSWORD', 'GOTRUE_DB_PASSWORD']) {
    if (isPlaceholder(get(key))) set(key, hex(32));
  }
  if (isPlaceholder(get('MINIO_ROOT_PASSWORD'))) set('MINIO_ROOT_PASSWORD', hex(32));
  if (!get('MINIO_ROOT_USER')) set('MINIO_ROOT_USER', 'akashi-admin');
  if (!get('STORAGE_BUCKET')) set('STORAGE_BUCKET', 'akashi-private');
  if (isPlaceholder(get('GOTRUE_JWT_SECRET'))) set('GOTRUE_JWT_SECRET', hex(32));
  if (!get('AKASHI_OWNER_EMAIL')) set('AKASHI_OWNER_EMAIL', 'owner@akashi.local');
  if (isPlaceholder(get('AKASHI_OWNER_GOTRUE_PASSWORD'))) set('AKASHI_OWNER_GOTRUE_PASSWORD', `Akashi-${hex(9)}`);

  set('AUTH_ISSUER', get('AUTH_ISSUER') || AUTH_ISSUER_DEFAULT);
  set('AUTH_AUDIENCE', get('AUTH_AUDIENCE') || 'authenticated');
  set('AUTH_JWKS_URL', get('AUTH_JWKS_URL') || `${get('AUTH_ISSUER')}/.well-known/jwks.json`);
  set('GOTRUE_INTERNAL_URL', get('GOTRUE_INTERNAL_URL') || GOTRUE_URL_DEFAULT);
  if (!get('LOCAL_AUTH_PROXY')) set('LOCAL_AUTH_PROXY', 'true');
  if (!get('ALLOWED_ORIGINS')) set('ALLOWED_ORIGINS', 'http://127.0.0.1:5173,http://localhost:5173');
  if (!get('APP_ENV')) set('APP_ENV', 'development');
  if (!get('PUBLIC_APP_URL')) set('PUBLIC_APP_URL', 'http://127.0.0.1:5173');
  if (!get('LOG_LEVEL')) set('LOG_LEVEL', 'info');

  // Host DB port published by compose (default 55432; override when the
  // host OS reserves that range, e.g. WinNAT on Windows).
  const dbPort = get('AKASHI_DB_PORT') || process.env.AKASHI_DB_PORT || '55432';
  set('AKASHI_DB_PORT', dbPort);

  // Derived connection URLs always match the generated passwords.
  set('DATABASE_URL', `postgres://akashi_app:${get('AKASHI_APP_PASSWORD')}@127.0.0.1:${dbPort}/akashi?sslmode=disable`);
  set('MIGRATION_DATABASE_URL', `postgres://akashi_owner:${get('AKASHI_OWNER_PASSWORD')}@127.0.0.1:${dbPort}/akashi?sslmode=disable`);

  // --- asymmetric signing key (RSA JWK, RS256) ---
  let privateJWK = null;
  let privateKey = null;
  try {
    const parsed = JSON.parse(get('GOTRUE_JWT_KEYS') || '');
    if (Array.isArray(parsed) && parsed[0] && parsed[0].kty === 'RSA' && parsed[0].d) {
      privateJWK = parsed[0];
    }
  } catch { /* regenerate below */ }
  if (!privateJWK) {
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateJWK = pair.privateKey.export({ format: 'jwk' });
    privateJWK.kid = randomUUID();
    privateJWK.alg = 'RS256';
    privateJWK.use = 'sig';
    privateJWK.key_ops = ['sign'];
    privateKey = pair.privateKey;
    set('GOTRUE_JWT_KEYS', JSON.stringify([privateJWK]));
  } else {
    privateKey = createPrivateKey({ key: privateJWK, format: 'jwk' });
  }
  const kid = privateJWK.kid;
  const now = Math.floor(Date.now() / 1000);
  const issuer = get('AUTH_ISSUER');
  set('ANON_KEY', mintJWT(privateKey, { __kid: kid, role: 'anon', iss: issuer, aud: 'authenticated', iat: now, exp: now + 10 * 365 * 86400 }));
  set('SERVICE_ROLE_KEY', mintJWT(privateKey, { __kid: kid, role: 'service_role', iss: issuer, aud: 'authenticated', iat: now, exp: now + 365 * 86400 }));
  if (!get('HTTP_ADDR')) set('HTTP_ADDR', ':8080');

  writeEnvFile(env);
  console.log('[setup] .env ready (secrets generated where absent)');

  const childEnv = { ...process.env };
  for (const [k, v] of env) childEnv[k] = v;

  // --- compose stack ---
  console.log('[setup] starting postgres, gotrue, minio (building minio from pinned source on first run)...');
  await run('docker', ['compose', 'up', '-d', '--build'], { env: childEnv });
  await waitFor(`${GOTRUE_URL_DEFAULT}/health`, 'gotrue');
  await waitFor('http://127.0.0.1:59000/minio/health/live', 'minio');
  console.log('[setup] gotrue and minio healthy');

  // Ensure the private bucket exists (idempotent mc init).
  await run('docker', ['compose', 'run', '--rm', 'minio-init'], { env: childEnv });

  // --- migrations as akashi_owner (in the api image; runs on any host) ---
  console.log('[setup] running migrations as akashi_owner...');
  await run('docker', ['compose', 'run', '--rm', 'migrate'], { env: childEnv });

  // --- owner user via GoTrue admin API ---
  const gotrueUrl = GOTRUE_URL_DEFAULT;
  const serviceKey = get('SERVICE_ROLE_KEY');
  const ownerEmail = get('AKASHI_OWNER_EMAIL');
  const ownerPassword = get('AKASHI_OWNER_GOTRUE_PASSWORD');
  console.log(`[setup] ensuring owner user ${ownerEmail} via GoTrue admin API...`);
  let res = await fetch(`${gotrueUrl}/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
    body: JSON.stringify({ email: ownerEmail, password: ownerPassword, email_confirm: true, user_metadata: { name: 'Owner' } }),
  });
  let body = await res.json().catch(() => ({}));
  if (res.status === 422 && body.error_code === 'email_exists') {
    const listRes = await fetch(`${gotrueUrl}/admin/users?search=${encodeURIComponent(ownerEmail)}`, {
      headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey },
    });
    const list = await listRes.json().catch(() => ({}));
    const found = (list.users || []).find((u) => u.email === ownerEmail);
    console.log(`[setup] owner already exists (id ${found ? found.id : 'unknown'})`);
  } else if (!res.ok) {
    throw new Error(`GoTrue admin create failed: ${res.status} ${JSON.stringify(body)}`);
  } else {
    console.log(`[setup] owner created (id ${body.id})`);
  }

  console.log(`[setup] done. Postgres :${dbPort}, GoTrue :59999, MinIO :59000/:59001.`);
  console.log('[setup] owner login email:', ownerEmail, '(password is in .env as AKASHI_OWNER_GOTRUE_PASSWORD)');
  console.log('[setup] start the API with: npm run dev');
}

main().catch((e) => {
  console.error('[setup] failed:', e.message);
  process.exit(1);
});
