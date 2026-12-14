import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';

export function parseEnv(text) {
  const map = new Map();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2) {
      const q = value[0];
      if ((q === '"' || q === "'") && value[value.length - 1] === q) {
        value = value.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n');
      }
    }
    map.set(key, value);
  }
  return map;
}

export function loadEnvFile(path = '.env') {
  if (!existsSync(path)) return new Map();
  return parseEnv(readFileSync(path, 'utf8'));
}

export function writeEnvFile(map, path = '.env') {
  const lines = [];
  for (const [k, v] of map) {
    // Quote values containing whitespace, quotes, #, or JSON brackets so the
    // file round-trips through docker compose and our own parser.
    if (/[\s#"'\[\]{}]/.test(v) && !v.startsWith('[')) {
      lines.push(`${k}=${JSON.stringify(v)}`);
    } else if (v.startsWith('[') || v.includes(',')) {
      lines.push(`${k}='${v}'`);
    } else {
      lines.push(`${k}=${v}`);
    }
  }
  // .env holds DB passwords, the GoTrue signing key and the owner login
  // password: owner-only from creation, and tightened on every rewrite
  // (setup re-runs must not leave a previously loose file readable).
  writeFileSync(path, lines.join('\n') + '\n', { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* best effort (e.g. Windows) */ }
}

export function applyToProcess(map) {
  for (const [k, v] of map) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
