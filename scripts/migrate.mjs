#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { loadEnvFile } from './env.mjs';

const env = loadEnvFile('.env');
const childEnv = { ...process.env };
for (const [k, v] of env) childEnv[k] = v;
const cmd = process.argv[2] || 'up';
const child = spawn('docker', ['compose', 'run', '--rm', 'migrate', cmd], { stdio: 'inherit', env: childEnv });
child.on('close', (code) => process.exit(code ?? 1));
