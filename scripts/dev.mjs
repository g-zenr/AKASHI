#!/usr/bin/env node
// Local dev: build + start the compose stack (Postgres, GoTrue, MinIO, API)
// and stream API logs. The API runs in its container image so the same
// artifact is exercised as in deployment (and on hosts whose OS blocks
// executing locally built unsigned binaries).
import { spawn } from 'node:child_process';
import { loadEnvFile } from './env.mjs';

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: false, ...opts });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
  });
}

async function main() {
  const env = loadEnvFile('.env');
  if (env.size === 0) {
    console.error('[dev] .env not found. Run `npm run setup` first.');
    process.exit(1);
  }
  const childEnv = { ...process.env };
  for (const [k, v] of env) childEnv[k] = v;

  await run('docker', ['compose', 'up', '-d', '--build'], { env: childEnv });
  await run('docker', ['compose', 'run', '--rm', 'migrate'], { env: childEnv });
  await run('docker', ['compose', 'up', '-d', 'api'], { env: childEnv });

  console.log('[dev] API on http://127.0.0.1:8080 — streaming logs (Ctrl+C stops following; containers keep running)');
  const logs = spawn('docker', ['compose', 'logs', '-f', 'api'], { stdio: 'inherit', env: childEnv });
  const stop = () => logs.kill('SIGTERM');
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  logs.on('close', (code) => process.exit(code ?? 0));
}

main().catch((e) => {
  console.error('[dev] failed:', e.message);
  process.exit(1);
});
