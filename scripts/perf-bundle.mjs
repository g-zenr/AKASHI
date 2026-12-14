#!/usr/bin/env node
// PERF-09 bundle budget: initial-route JS <= 250 KiB compressed,
// total critical JS+CSS <= 350 KiB compressed (gzip level 9; brotli
// reported alongside). Initial route = index chunk + Today chunk +
// CSS referenced by dist/index.html, loaded uncached. Heavy chunks
// (editor/graph/calendar) must be separate lazy files.
// Usage: node scripts/perf-bundle.mjs [--no-build]
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { gzipSync, brotliCompressSync, constants } from 'node:zlib';
import { run, writeRaw, hardwareInfo } from './perf-lib.mjs';

const KiB = 1024;

function compressedSizes(buf) {
  return {
    raw: buf.length,
    gzip9: gzipSync(buf, { level: 9 }).length,
    brotli11: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
}

async function main() {
  const noBuild = process.argv.includes('--no-build');
  if (!noBuild) {
    console.log('[perf-bundle] building frontend production bundle...');
    await run('npm', ['--prefix', 'frontend', 'run', 'build'], { capture: false, spawnOpts: process.platform === 'win32' ? { shell: true } : {} });
  }
  const indexHtml = readFileSync('frontend/dist/index.html', 'utf8');
  const refs = [...indexHtml.matchAll(/(?:src|href)="\/([^"]+)"/g)].map((m) => m[1]);
  const jsRefs = refs.filter((r) => r.endsWith('.js'));
  const cssRefs = refs.filter((r) => r.endsWith('.css'));
  const assets = readdirSync('frontend/dist/assets');
  const todayChunk = assets.find((a) => /^Today-.*\.js$/.test(a));
  const initialJs = [...jsRefs];
  if (todayChunk && !initialJs.includes(`assets/${todayChunk}`)) initialJs.push(`assets/${todayChunk}`);
  const files = {};
  let jsRaw = 0, jsGzip = 0, jsBrotli = 0, cssRaw = 0, cssGzip = 0, cssBrotli = 0;
  for (const rel of initialJs) {
    const buf = readFileSync(`frontend/dist/${rel}`);
    const s = compressedSizes(buf);
    files[rel] = s;
    jsRaw += s.raw; jsGzip += s.gzip9; jsBrotli += s.brotli11;
  }
  for (const rel of cssRefs) {
    const buf = readFileSync(`frontend/dist/${rel}`);
    const s = compressedSizes(buf);
    files[rel] = s;
    cssRaw += s.raw; cssGzip += s.gzip9; cssBrotli += s.brotli11;
  }
  const lazy = {
    editor: assets.filter((a) => /NoteEditor|tiptap/i.test(a)),
    graph: assets.filter((a) => /cytoscape|GraphCanvas/i.test(a)),
    calendar: assets.filter((a) => /CalendarScreen|fullcalendar/i.test(a)),
  };
  const lazyNotInitial = [...lazy.editor, ...lazy.graph, ...lazy.calendar]
    .every((a) => !initialJs.includes(`assets/${a}`));
  const totalCriticalGzip = jsGzip + cssGzip;
  const passJs = jsGzip <= 250 * KiB;
  const passTotal = totalCriticalGzip <= 350 * KiB;
  const result = {
    generatedAt: new Date().toISOString(),
    hardware: hardwareInfo(),
    build: noBuild ? 'existing frontend/dist' : 'npm --prefix frontend run build',
    indexHtmlRefs: refs,
    initialJsFiles: initialJs,
    cssFiles: cssRefs,
    files,
    totals: {
      initialJs: { raw: jsRaw, gzip9: jsGzip, brotli11: jsBrotli },
      css: { raw: cssRaw, gzip9: cssGzip, brotli11: cssBrotli },
      criticalJsCssGzip9: totalCriticalGzip,
      criticalJsCssBrotli11: jsBrotli + cssBrotli,
    },
    budgets: {
      'PERF-09 initial JS gzip <= 250 KiB': { actualKiB: Math.round((jsGzip / KiB) * 10) / 10, pass: passJs },
      'PERF-09 critical JS+CSS gzip <= 350 KiB': { actualKiB: Math.round((totalCriticalGzip / KiB) * 10) / 10, pass: passTotal },
      'PERF-09 editor/graph/calendar lazy': { lazyChunks: lazy, pass: lazyNotInitial },
    },
    verdict: passJs && passTotal && lazyNotInitial ? 'PASS' : 'FAIL',
  };
  writeRaw('bundle.json', result);
  console.log(`[perf-bundle] initial JS gzip=${(jsGzip / KiB).toFixed(1)} KiB (budget 250) brotli=${(jsBrotli / KiB).toFixed(1)} KiB`);
  console.log(`[perf-bundle] critical JS+CSS gzip=${(totalCriticalGzip / KiB).toFixed(1)} KiB (budget 350)`);
  console.log(`[perf-bundle] lazy editor=${lazy.editor} graph=${lazy.graph} calendar=${lazy.calendar} notInitial=${lazyNotInitial}`);
  console.log(`[perf-bundle] verdict=${result.verdict}`);
  for (const [rel, s] of Object.entries(files)) console.log(`  ${rel}: raw=${s.raw} gzip9=${s.gzip9} brotli11=${s.brotli11}`);
  void statSync;
  process.exit(result.verdict === 'PASS' ? 0 : 1);
}

main().catch((e) => { console.error('[perf-bundle] failed:', e.message); process.exit(typeof e.code === 'number' ? e.code : 1); });
