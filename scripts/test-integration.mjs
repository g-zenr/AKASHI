#!/usr/bin/env node
// Integration tests: real compose PostgreSQL + real GoTrue tokens, executed
// in a pinned Go container attached to the compose network (db/auth DNS).
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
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

  const repo = resolve('.').replace(/\\/g, '/');
  const args = [
    'run', '--rm',
    '--network', 'akashi-net',
    '-v', `${repo}:/src`,
    '-v', 'akashi-gomod:/root/go/pkg/mod',
    '-v', 'akashi-gocache:/root/.cache/go-build',
    '-w', '/src/backend',
    '-e', `INTEGRATION_ADMIN_URL=postgres://postgres:${env.get('POSTGRES_PASSWORD')}@db:5432/postgres?sslmode=disable`,
    '-e', `INTEGRATION_OWNER_TEMPLATE=postgres://akashi_owner:${env.get('AKASHI_OWNER_PASSWORD')}@db:5432/{db}?sslmode=disable`,
    '-e', `INTEGRATION_APP_TEMPLATE=postgres://akashi_app:${env.get('AKASHI_APP_PASSWORD')}@db:5432/{db}?sslmode=disable`,
    '-e', 'GOTRUE_URL=http://auth:9999',
    '-e', `AUTH_ISSUER=${env.get('AUTH_ISSUER') || 'http://127.0.0.1:59999'}`,
    '-e', 'AUTH_JWKS_URL=http://auth:9999/.well-known/jwks.json',
    '-e', `SERVICE_ROLE_KEY=${env.get('SERVICE_ROLE_KEY') || ''}`,
    '-e', `ANON_KEY=${env.get('ANON_KEY') || ''}`,
    '-e', `AKASHI_OWNER_EMAIL=${env.get('AKASHI_OWNER_EMAIL') || 'owner@akashi.local'}`,
    '-e', `AKASHI_OWNER_GOTRUE_PASSWORD=${env.get('AKASHI_OWNER_GOTRUE_PASSWORD') || ''}`,
    '-e', `GOTRUE_JWT_KEYS=${env.get('GOTRUE_JWT_KEYS') || ''}`,
    '-e', 'STORAGE_ENDPOINT=http://minio:9000',
    '-e', `STORAGE_BUCKET=${env.get('STORAGE_BUCKET') || 'akashi-private'}`,
    '-e', `STORAGE_ACCESS_KEY=${env.get('STORAGE_ACCESS_KEY') || env.get('MINIO_ROOT_USER') || ''}`,
    '-e', `STORAGE_SECRET_KEY=${env.get('STORAGE_SECRET_KEY') || env.get('MINIO_ROOT_PASSWORD') || ''}`,
    '-e', `MINIO_ROOT_USER=${env.get('MINIO_ROOT_USER') || ''}`,
    '-e', `MINIO_ROOT_PASSWORD=${env.get('MINIO_ROOT_PASSWORD') || ''}`,
    'golang:1.27.5-alpine3.24',
    'go', 'test', '-tags=integration', './...', '-count=1', '-timeout', '10m',
  ];
  let code = 0;
  try {
    await run('docker', args, { env: childEnv });
  } catch (e) {
    code = e.code ?? 1;
  }
  process.exit(code);
}

main().catch((e) => {
  console.error('[test-integration] failed:', e.message);
  process.exit(e.code ?? 1);
});
