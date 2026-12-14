#!/usr/bin/env node
// Unit tests run in a pinned Go container: this host's Windows Smart App
// Control refuses to execute locally built unsigned test binaries, and the
// container keeps the toolchain identical everywhere.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const repo = resolve('.').replace(/\\/g, '/');
const child = spawn('docker', [
  'run', '--rm',
  '-v', `${repo}:/src`,
  '-v', 'akashi-gomod:/root/go/pkg/mod',
  '-v', 'akashi-gocache:/root/.cache/go-build',
  '-w', '/src/backend',
  'golang:1.27.5-alpine3.24',
  'go', 'test', './...', '-count=1',
], { stdio: 'inherit' });
child.on('close', (code) => process.exit(code ?? 1));
