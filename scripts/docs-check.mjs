#!/usr/bin/env node
// Documentation gate (master plan section 15): every required file must
// exist, and internal markdown links in docs/ + README.md must resolve.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const REQUIRED_FILES = [
  'README.md',
  'docs/README.md',
  'docs/product-spec.md',
  'docs/technology-stack.md',
  'docs/architecture.md',
  'docs/data-model.md',
  'docs/openapi.yaml',
  'docs/api-guide.md',
  'docs/ui-ux.md',
  'docs/user-guide.md',
  'docs/mobile-pwa.md',
  'docs/memora-integration.md',
  'docs/security-threat-model.md',
  'docs/privacy-data-lifecycle.md',
  'docs/development.md',
  'docs/testing.md',
  'docs/performance.md',
  'docs/configuration.md',
  'docs/deployment.md',
  'docs/operations.md',
  'docs/backup-restore.md',
  'docs/release-checklist.md',
  'CHANGELOG.md',
  'docs/execution/MASTER_PLAN.md',
  'docs/execution/WORK_PACKAGES.md',
  'docs/execution/EXECUTION_STATE.json',
  'docs/execution/EVIDENCE.md',
  'docs/execution/BLOCKERS.md',
  'docs/execution/TRACEABILITY.md',
  'docs/execution/FINAL_ACCEPTANCE_REPORT.md',
  // Additional required artifacts (V4):
  'docs/brand.md',
  'docs/capacity-and-slo.md',
  'docs/enterprise-readiness.md',
  'docs/runbooks/incident-response.md',
  'docs/runbooks/credential-rotation.md',
  'docs/runbooks/release-rollback.md',
  'docs/runbooks/restore-drill.md',
  'docs/dependency-inventory.md',
  'docs/execution/RELEASE_EVIDENCE_MANIFEST.json',
  'docs/execution/PERFORMANCE_RESULTS.md',
  'docs/execution/RESUME.md',
];
const REQUIRED_DIRS = ['docs/adr', 'docs/sbom'];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

function main() {
  const missing = [];
  for (const f of REQUIRED_FILES) if (!existsSync(f)) missing.push(f);
  for (const d of REQUIRED_DIRS) {
    if (!existsSync(d) || !statSync(d).isDirectory() || readdirSync(d).length === 0) missing.push(`${d}/ (missing or empty)`);
  }

  const mdFiles = [];
  if (existsSync('README.md')) mdFiles.push('README.md');
  if (existsSync('docs')) mdFiles.push(...walk('docs').map((p) => p.replace(/\\/g, '/')));
  const broken = [];
  const linkRe = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const file of mdFiles) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(linkRe)) {
      const target = m[1];
      if (/^(https?:|mailto:|#|data:)/.test(target)) continue;
      const clean = target.split('#')[0];
      if (!clean) continue;
      const decoded = decodeURIComponent(clean);
      const abs = resolve(dirname(file), decoded);
      if (!existsSync(abs)) broken.push(`${file} -> ${target}`);
    }
  }

  console.log(`[docs-check] required files: ${REQUIRED_FILES.length + REQUIRED_DIRS.length} entries, ${missing.length} missing`);
  for (const f of missing) console.log(`  MISSING ${f}`);
  console.log(`[docs-check] internal links checked in ${mdFiles.length} files, ${broken.length} broken`);
  for (const b of broken) console.log(`  BROKEN ${b}`);
  if (missing.length || broken.length) {
    console.error('[docs-check] FAIL');
    process.exit(1);
  }
  console.log('[docs-check] PASS');
}

main();
