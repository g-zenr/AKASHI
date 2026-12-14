// Spawn the seed generator as its own process (keeps its CLI guard simple).
import { spawn } from 'node:child_process';

export function execSeed(fixture, seed) {
  return new Promise((resolveP, reject) => {
    const child = spawn('node', ['scripts/perf-seed.mjs', '--fixture', fixture, '--seed', String(seed)], { stdio: 'inherit', shell: false });
    child.on('close', (code) => (code === 0 ? resolveP(0) : reject(Object.assign(new Error(`perf-seed ${fixture} exited ${code}`), { code }))));
    child.on('error', reject);
  });
}
