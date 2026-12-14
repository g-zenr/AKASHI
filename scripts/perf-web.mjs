#!/usr/bin/env node
// PERF-07 (mobile lab cold load) + PERF-08 (warm navigation/capture)
// via Playwright with CDP throttling (4x CPU, 150 ms latency,
// 1.6 Mbps down / 750 Kbps up), plus optional Lighthouse on /login.
// Usage: node scripts/perf-web.mjs [--lighthouse] [--cold-runs 5] [--warm-runs 20]
import { createRequire } from 'node:module';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { ensurePerfStack, summarize, writeRaw, hardwareInfo, PERF_BASE, RUNTIME_DIR } from './perf-lib.mjs';
import { run } from './perf-lib.mjs';

const requireE2E = createRequire(new URL('../tests/e2e/package.json', import.meta.url));
const { chromium } = requireE2E('@playwright/test');

const OBSERVER_INIT = `
window.__perf = { lcp: null, cls: 0, longtaskMs: 0, longtaskExcessMs: 0, fcp: null };
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.startTime) window.__perf.lcp = Math.max(window.__perf.lcp || 0, e.startTime); } }).observe({ type: 'largest-contentful-paint', buffered: true });
} catch {}
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (!e.hadRecentInput) window.__perf.cls += e.value; } }).observe({ type: 'layout-shift', buffered: true });
} catch {}
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__perf.longtaskMs += e.duration; window.__perf.longtaskExcessMs += Math.max(0, e.duration - 50); } }).observe({ type: 'longtask', buffered: true });
} catch {}
try {
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.name === 'first-contentful-paint' && !window.__perf.fcp) window.__perf.fcp = e.startTime; } }).observe({ type: 'paint', buffered: true });
} catch {}
`;

export async function runLighthouseLogin() {
  const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const lhOut = 'docs/execution/perf-raw/lighthouse-login.json';
  mkdirSync('docs/execution/perf-raw', { recursive: true });
  try {
    // Single-token chrome-flags: with shell:true on Windows, an arg
    // containing a space is split by cmd (exit 1 observed).
    const chromeArg = process.platform === 'win32' ? `--chrome-path="${chromePath}"` : `--chrome-path=${chromePath}`;
    await run('npx', ['--yes', 'lighthouse@13.8.0', `${PERF_BASE}/login`, '--output=json', `--output-path=${lhOut}`, chromeArg, '--form-factor=mobile', '--only-categories=performance', '--chrome-flags=--headless=new', '--throttlingMethod=devtools'], { capture: false, spawnOpts: process.platform === 'win32' ? { shell: true } : {} });
    if (existsSync(lhOut)) {
      const lh = JSON.parse(readFileSync(lhOut, 'utf8'));
      const a = lh.audits || {};
      return {
        finalUrl: lh.finalDisplayedUrl || lh.finalUrl || null,
        lcpMs: a['largest-contentful-paint']?.numericValue ?? null,
        cls: a['cumulative-layout-shift']?.numericValue ?? null,
        tbtMs: a['total-blocking-time']?.numericValue ?? null,
        performanceScore: lh.categories?.performance?.score ?? null,
        note: 'Lighthouse mobile lab on unauthenticated /login shell; authenticated Today metrics are the Playwright PERF-07 runs above.',
      };
    }
    return { error: 'lighthouse output not found' };
  } catch (e) {
    return { error: String(e.message).slice(0, 300) };
  }
}

function median(vals) {
  const s = [...vals].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
}

async function main() {
  const args = process.argv.slice(2);
  const doLighthouse = args.includes('--lighthouse');
  if (args.includes('--lighthouse-only')) {
    await ensurePerfStack({ build: false });
    const lighthouse = await runLighthouseLogin();
    const webPath = 'docs/execution/perf-raw/web.json';
    if (existsSync(webPath)) {
      const web = JSON.parse(readFileSync(webPath, 'utf8'));
      web.lighthouse = lighthouse;
      writeRaw('web.json', web);
    }
    console.log(`[perf-web] lighthouse-only: ${JSON.stringify(lighthouse)}`);
    process.exit(lighthouse.error ? 1 : 0);
  }
  const coldRuns = args.includes('--cold-runs') ? Number(args[args.indexOf('--cold-runs') + 1]) : 5;
  const warmRuns = args.includes('--warm-runs') ? Number(args[args.indexOf('--warm-runs') + 1]) : 20;
  const { env } = await ensurePerfStack({ build: false });
  mkdirSync(RUNTIME_DIR, { recursive: true });
  const statePath = `${RUNTIME_DIR}/auth-state.json`;
  const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chrome' } : {});

  // Login once through the real UI; reuse storage state for lab runs.
  const loginCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const loginPage = await loginCtx.newPage();
  await loginPage.goto(`${PERF_BASE}/login`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await loginPage.getByLabel('Email').fill(env.get('AKASHI_OWNER_EMAIL'));
  await loginPage.getByLabel('Password').fill(env.get('AKASHI_OWNER_GOTRUE_PASSWORD'));
  await loginPage.getByRole('button', { name: 'Sign in' }).click();
  await loginPage.waitForURL('**/today', { timeout: 120000 });
  await loginPage.getByRole('heading', { name: 'Today', exact: true }).waitFor({ timeout: 120000 });
  await loginCtx.storageState({ path: statePath });
  await loginCtx.close();
  console.log('[perf-web] UI login ok, storage state saved (runtime only)');

  // ---- PERF-07 cold mobile lab ----
  const cold = [];
  for (let i = 0; i < coldRuns; i++) {
    const started = Date.now();
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      storageState: statePath, serviceWorkers: 'block',
    });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      connectionType: 'cellular4g',
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.addInitScript(OBSERVER_INIT);
    let entry = { run: i + 1 };
    try {
      await page.goto(`${PERF_BASE}/today`, { waitUntil: 'load', timeout: 180000 });
      await page.getByRole('heading', { name: 'Today', exact: true }).waitFor({ timeout: 120000 });
      await page.waitForTimeout(4000);
      const m = await page.evaluate(() => window.__perf);
      entry = { run: i + 1, ...m, wallMs: Date.now() - started };
      if (i === 0) {
        entry.resources = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => {
          let p = r.name;
          try { const u = new URL(r.name); p = u.pathname; } catch {}
          return { path: p, start: Math.round(r.startTime), duration: Math.round(r.duration), transfer: r.transferSize, decoded: r.decodedBodySize };
        }));
        entry.pingMs = await page.evaluate(async () => { const t = performance.now(); await fetch('/healthz'); return Math.round(performance.now() - t); }).catch(() => null);
        entry.lcpElement = await page.evaluate(() => {
          let last = null;
          try {
            const entries = performance.getEntriesByType('largest-contentful-paint');
            const e = entries[entries.length - 1];
            last = e ? { startTime: Math.round(e.startTime), size: e.size, element: e.element ? (e.element.tagName + '.' + String(e.element.className || '').slice(0, 60)) : null, text: e.element ? String(e.element.textContent || '').slice(0, 80) : null } : null;
          } catch {}
          return last;
        }).catch(() => null);
      }
    } catch (e) {
      entry.error = String(e.message).slice(0, 300);
    }
    console.log(`[perf-web] cold run ${i + 1}: LCP=${entry.lcp} CLS=${entry.cls} blockingExcess=${entry.longtaskExcessMs} ${entry.error || ''}`);
    cold.push(entry);
    await ctx.close();
  }
  const lcpVals = cold.map((c) => c.lcp).filter((v) => typeof v === 'number');
  const perf07 = {
    runs: cold,
    medianLcpMs: median(lcpVals),
    worstLcpMs: lcpVals.length ? Math.max(...lcpVals) : null,
    maxCls: cold.reduce((a, c) => Math.max(a, c.cls || 0), 0),
    verdict: (median(lcpVals) !== null && median(lcpVals) <= 2500 && cold.every((c) => !c.error) && (cold.reduce((a, c) => Math.max(a, c.cls || 0), 0) <= 0.1)) ? 'PASS' : 'FAIL',
    conditions: '390x844 mobile viewport, CDP latency=150ms, 1.6Mbps down/750Kbps up, CPU 4x, cache disabled, service workers blocked, authenticated Today from production bundle in perf API image',
  };

  // ---- PERF-08 warm navigation + capture ----
  const warm = { navMs: [], captureFeedbackMs: [], errors: [] };
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: statePath, serviceWorkers: 'block' });
  const page2 = await ctx2.newPage();
  try {
    await page2.goto(`${PERF_BASE}/today`, { waitUntil: 'load', timeout: 120000 });
    await page2.getByRole('heading', { name: 'Today', exact: true }).waitFor({ timeout: 60000 });
    const routes = [['Tasks', 'tasks'], ['Notes', 'notes'], ['Today', 'today'], ['Projects', 'projects']];
    for (let i = 0; i < warmRuns; i++) {
      const [label, path] = routes[i % routes.length];
      const t0 = Date.now();
      await page2.locator(`a[href="/${path}"]`).first().click();
      await page2.waitForURL(`**/${path}`, { timeout: 30000 });
      await page2.getByRole('heading', { name: label, exact: true }).waitFor({ timeout: 30000 });
      warm.navMs.push(Date.now() - t0);
    }
    for (let i = 0; i < 10; i++) {
      // The 'c' shortcut is ignored while a button/link has focus
      // (AppShell guard); click the Quick capture button instead.
      await page2.getByRole('button', { name: 'Quick capture' }).first().click();
      const dialog = page2.getByRole('dialog', { name: 'Quick capture' });
      await dialog.waitFor({ timeout: 30000 });
      await dialog.getByPlaceholder('Capture a task, idea, link, or note…').fill(`perf08 warm capture ${i} ${Date.now()}`);
      const t0 = Date.now();
      await dialog.getByRole('button', { name: /^Capture$/ }).click();
      await page2.getByText(/Capturing…|Captured/).first().waitFor({ timeout: 30000 });
      warm.captureFeedbackMs.push(Date.now() - t0);
      // Close dialog (success view has Close / Capture another).
      const closeBtn = dialog.getByRole('button', { name: /^Close$/ });
      if (await closeBtn.count()) await closeBtn.first().click().catch(() => {});
      else await page2.keyboard.press('Escape');
      await page2.waitForTimeout(200);
    }
  } catch (e) {
    warm.errors.push(String(e.message).slice(0, 500));
    console.log(`[perf-web] warm section error: ${e.message}`);
  }
  await ctx2.close();
  const navSummary = summarize(warm.navMs);
  const capSummary = summarize(warm.captureFeedbackMs);
  const perf08 = {
    nav: navSummary, captureFeedback: capSummary, errors: warm.errors,
    verdict: (navSummary.p95 !== null && navSummary.p95 <= 200 && (capSummary.p95 === null || capSummary.p95 <= 200) && warm.errors.length === 0) ? 'PASS' : 'FAIL',
    note: 'Visible feedback = click to destination heading visible (nav) and Capture click to Capturing…/Captured text visible. Offline-ack-after-IndexedDB clause is covered by frontend offline-engine unit tests and the PERF-11 API replay script, not this script.',
  };

  // ---- Optional Lighthouse on /login (shell; authenticated Today LCP above is primary) ----
  let lighthouse = null;
  if (doLighthouse) {
    lighthouse = await runLighthouseLogin();
  }

  const result = {
    generatedAt: new Date().toISOString(), hardware: hardwareInfo(), base: PERF_BASE,
    perf07, perf08, lighthouse,
    verdict: perf07.verdict === 'PASS' && perf08.verdict === 'PASS' ? 'PASS' : 'FAIL',
  };
  writeRaw('web.json', result);
  console.log(`[perf-web] PERF-07 medianLCP=${perf07.medianLcpMs}ms worst=${perf07.worstLcpMs}ms maxCLS=${perf07.maxCls} verdict=${perf07.verdict}`);
  console.log(`[perf-web] PERF-08 nav p95=${navSummary.p95}ms capture p95=${capSummary.p95}ms verdict=${perf08.verdict}`);
  await browser.close();
  process.exit(result.verdict === 'PASS' ? 0 : 1);
}

main().catch((e) => { console.error('[perf-web] failed:', e.message); process.exit(e.code ?? 1); });
