#!/usr/bin/env node
// Integration tests: real compose PostgreSQL + real GoTrue tokens, executed
// in a pinned Go container attached to the compose network (db/auth DNS).
// Test secrets travel in a 0600 temp env file (--env-file, read by the
// Docker CLI) instead of `docker run -e` argv, where any local process
// could read them from the process list.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadEnvFile } from './env.mjs';

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: false, ...opts });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(0) : reject(Object.assign(new Error(`${cmd} exited ${code}`), { code }))));
  });
}

async function waitFor(url, label, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function main() {
  const env = loadEnvFile('.env');
  const childEnv = { ...process.env };
  for (const [k, v] of env) childEnv[k] = v;

  await run('docker', ['compose', 'up', '-d', '--build', 'db', 'auth', 'minio', 'minio-init'], { env: childEnv });
  await waitFor('http://127.0.0.1:59999/health', 'gotrue');
  await waitFor('http://127.0.0.1:59000/minio/health/live', 'minio');

  const testEnv = {
    INTEGRATION_ADMIN_URL: `postgres://postgres:${env.get('POSTGRES_PASSWORD')}@db:5432/postgres?sslmode=disable`,
    INTEGRATION_OWNER_TEMPLATE: `postgres://akashi_owner:${env.get('AKASHI_OWNER_PASSWORD')}@db:5432/{db}?sslmode=disable`,
    INTEGRATION_APP_TEMPLATE: `postgres://akashi_app:${env.get('AKASHI_APP_PASSWORD')}@db:5432/{db}?sslmode=disable`,
    GOTRUE_URL: 'http://auth:9999',
    AUTH_ISSUER: env.get('AUTH_ISSUER') || 'http://127.0.0.1:59999',
    AUTH_JWKS_URL: 'http://auth:9999/.well-known/jwks.json',
    SERVICE_ROLE_KEY: env.get('SERVICE_ROLE_KEY') || '',
    ANON_KEY: env.get('ANON_KEY') || '',
    AKASHI_OWNER_EMAIL: env.get('AKASHI_OWNER_EMAIL') || 'owner@akashi.local',
    AKASHI_OWNER_GOTRUE_PASSWORD: env.get('AKASHI_OWNER_GOTRUE_PASSWORD') || '',
    GOTRUE_JWT_KEYS: env.get('GOTRUE_JWT_KEYS') || '',
    STORAGE_ENDPOINT: 'http://minio:9000',
    STORAGE_BUCKET: env.get('STORAGE_BUCKET') || 'akashi-private',
    STORAGE_ACCESS_KEY: env.get('STORAGE_ACCESS_KEY') || env.get('MINIO_ROOT_USER') || '',
    STORAGE_SECRET_KEY: env.get('STORAGE_SECRET_KEY') || env.get('MINIO_ROOT_PASSWORD') || '',
    MINIO_ROOT_USER: env.get('MINIO_ROOT_USER') || '',
    MINIO_ROOT_PASSWORD: env.get('MINIO_ROOT_PASSWORD') || '',
  };
  const tmpDir = mkdtempSync(join(tmpdir(), 'akashi-test-env-'));
  const envFile = join(tmpDir, 'test.env');
  writeFileSync(
    envFile,
    Object.entries(testEnv).map(([k, v]) => `${k}=${v}`).join('\n') + '\n',
    { mode: 0o600 },
  );

  const repo = resolve('.').replace(/\\/g, '/');
  const args = [
    'run', '--rm',
    '--network', 'akashi-net',
    '--env-file', envFile,
    '-v', `${repo}:/src`,
    '-v', 'akashi-gomod:/root/go/pkg/mod',
    '-v', 'akashi-gocache:/root/.cache/go-build',
    '-w', '/src/backend',
    'golang:1.27.5-alpine3.24',
    'go', 'test', '-tags=integration', './...', '-count=1', '-timeout', '10m',
  ];
  let code = 0;
  try {
    await run('docker', args, { env: childEnv });
  } catch (e) {
    code = e.code ?? 1;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
  process.exit(code);
}

main().catch((e) => {
  console.error('[test-integration] failed:', e.message);
  process.exit(e.code ?? 1);
});
