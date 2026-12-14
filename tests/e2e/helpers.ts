import { expect, test as base, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
export const BASE_URL = process.env.AKASHI_BASE_URL ?? 'http://127.0.0.1:8080';

function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(join(repoRoot, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) env[m[1].trim()] = m[2].trim();
  }
  return env;
}

const env = readEnv();
export const ownerEmail = env.AKASHI_OWNER_EMAIL ?? '';
export const ownerPassword = env.AKASHI_OWNER_GOTRUE_PASSWORD ?? '';

let cachedToken: { token: string; expiresAt: number } | null = null;
let anonKey: string | null = null;

async function waitForApi(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`${BASE_URL}/healthz`);
      if (res.ok) return;
    } catch {
      /* api restarting; retry */
    }
    if (Date.now() > deadline) throw new Error('API did not become healthy in time');
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export async function accessToken(force = false): Promise<string> {
  if (!force && cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
  await waitForApi();
  if (!anonKey) {
    const cfg = (await (await fetch(`${BASE_URL}/api/v1/config`)).json()) as { anonKey: string };
    anonKey = cfg.anonKey;
  }
  let res = await fetch(`${BASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anonKey },
    body: JSON.stringify({ email: ownerEmail, password: ownerPassword }),
  });
  // The API rate-limits password grants (burst 5, refill 5/min); back off
  // and retry instead of failing the whole run when the bucket is empty.
  for (let attempt = 0; res.status === 429 && attempt < 6; attempt++) {
    const retryAfter = Number(res.headers.get('retry-after') ?? '5');
    await new Promise((r) => setTimeout(r, Math.min(65, Math.max(2, retryAfter)) * 1000));
    res = await fetch(`${BASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: anonKey },
      body: JSON.stringify({ email: ownerEmail, password: ownerPassword }),
    });
  }
  if (!res.ok) throw new Error(`owner login failed: ${res.status}`);
  const body = (await res.json()) as { access_token: string; expires_in?: number };
  cachedToken = {
    token: body.access_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
  };
  return cachedToken.token;
}

export interface ApiResult {
  status: number;
  body: any;
}

export async function apiRequest(method: string, path: string, body?: unknown, token?: string): Promise<ApiResult> {
  const doFetch = async (tk: string) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tk}`,
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed };
  };
  let result = await doFetch(token ?? (await accessToken()));
  if (result.status === 401 && !token) {
    result = await doFetch(await accessToken(true));
  }
  return result;
}

export async function createWorkspaceViaApi(name: string, timezone = 'Asia/Manila'): Promise<{ id: string; name: string }> {
  const res = await apiRequest('POST', '/api/v1/workspaces', {
    name,
    kind: 'personal',
    timezone,
    currency: 'PHP',
  });
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`create workspace failed: ${res.status} ${JSON.stringify(res.body)?.slice(0, 200)}`);
  }
  return res.body as { id: string; name: string };
}

export async function listItems(wsId: string, collection: string): Promise<any[]> {
  const res = await apiRequest('GET', `/api/v1/workspaces/${wsId}/${collection}?limit=100`);
  if (res.status !== 200) throw new Error(`list ${collection} failed: ${res.status}`);
  return (res.body?.items ?? []) as any[];
}

/** Sign in through the real login form and select the given workspace. */
export async function loginToWorkspace(page: Page, wsId: string): Promise<void> {
  await waitForApi();
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.goto(`${BASE_URL}/login`);
    if (page.url().includes('/today')) {
      lastError = null;
      break;
    }
    try {
      await page.getByLabel('Email').waitFor({ state: 'visible', timeout: 10_000 });
    } catch {
      if (page.url().includes('/today')) {
        lastError = null;
        break;
      }
      continue;
    }
    await page.getByLabel('Email').fill(ownerEmail);
    await page.getByLabel('Password').fill(ownerPassword);
    await page.getByRole('button', { name: 'Sign in' }).click();
    try {
      await page.waitForURL('**/today', { timeout: 15_000 });
      lastError = null;
      break;
    } catch (e) {
      if (page.url().includes('/today')) {
        lastError = null;
        break;
      }
      lastError = e;
      await page.waitForTimeout(3000 * (attempt + 1));
    }
  }
  if (lastError) throw lastError;
  await page.evaluate((id) => localStorage.setItem('akashi-workspace-id', id), wsId);
  await page.goto(`${BASE_URL}/today`);
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
}

/** Use the shared storageState session when present; fall back to UI sign-in. */
export async function ensureSession(page: Page, wsId: string): Promise<void> {
  await waitForApi();
  await page.goto(`${BASE_URL}/today`);
  // The URL is /today even before the auth redirect to /login fires, so
  // confirm the signed-in shell actually rendered its Today heading.
  const signedIn = await page
    .getByRole('heading', { name: 'Today', exact: true })
    .waitFor({ state: 'visible', timeout: 10_000 })
    .then(() => page.url().includes('/today'))
    .catch(() => false);
  if (!signedIn) {
    await loginToWorkspace(page, wsId);
    return;
  }
  await page.evaluate((id) => localStorage.setItem('akashi-workspace-id', id), wsId);
  await page.goto(`${BASE_URL}/today`);
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
}

let counter = 0;
export function uniq(prefix: string): string {
  counter += 1;
  return `${prefix} ${Date.now().toString(36)}${counter.toString(36)}`;
}
export function uniqToken(prefix: string): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}`.replace(/[^a-z0-9]/gi, '');
}

export function todayInTz(tz = 'Asia/Manila'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function expectNoAxeViolations(page: Page, label: string): Promise<void> {
  const require = createRequire(import.meta.url);
  const axePath = join(dirname(require.resolve('axe-core/package.json')), 'axe.min.js');
  // The app CSP is script-src 'self', which blocks inline injection, so
  // serve axe-core from the page origin via route interception instead.
  const axeSource = readFileSync(axePath, 'utf8');
  await page.route('**/axe-injected.js', async (route) => {
    await route.fulfill({ contentType: 'application/javascript', body: axeSource });
  });
  try {
    await page.addScriptTag({ url: `${BASE_URL}/axe-injected.js` });
  } catch {
    // WebKit does not route-intercept script requests from
    // service-worker-controlled pages, so the fulfilled route is
    // unreachable there; evaluate the same local axe source instead.
    await page.evaluate((src: string) => {
      (0, eval)(src);
    }, axeSource);
  }
  const violations = await page.evaluate(async () => {
    const axe = (window as any).axe;
    const result = await axe.run(document, { resultTypes: ['violations'] });
    return result.violations.map((v: any) => ({
      id: v.id,
      impact: v.impact,
      nodes: (v.nodes ?? []).slice(0, 6).map((n: any) => ({
        html: n.html?.slice(0, 160),
        target: (n.target ?? []).join(' '),
        msg: (n.any?.[0]?.message ?? n.all?.[0]?.message ?? '').slice(0, 160),
      })),
    }));
  });
  expect(violations, `${label} axe violations: ${JSON.stringify(violations).slice(0, 1500)}`).toEqual([]);
}

export async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth, `${label} horizontal overflow: ${JSON.stringify(dims)}`).toBeLessThanOrEqual(dims.clientWidth + 1);
}

interface Authed {
  wsId: string;
  wsName: string;
  externalRequests: string[];
}

export const test = base.extend<{ authed: Authed }>({
  authed: async ({ page }, use) => {
    const externalRequests: string[] = [];
    const localHosts = new Set(['127.0.0.1', 'localhost']);
    try {
      // In a container the app origin may be host.docker.internal or the
      // compose service name; that origin is still local to the test run.
      localHosts.add(new URL(BASE_URL).hostname);
    } catch {
      /* BASE_URL unparseable: keep the loopback defaults above */
    }
    page.on('request', (req) => {
      try {
        const url = new URL(req.url());
        if (!localHosts.has(url.hostname)) externalRequests.push(req.url());
      } catch {
        /* ignore */
      }
    });
    const wsName = uniq('E2E WS');
    const ws = await createWorkspaceViaApi(wsName);
    await ensureSession(page, ws.id);
    await use({ wsId: ws.id, wsName, externalRequests });
    expect(externalRequests, `non-local requests: ${externalRequests.join(', ')}`).toEqual([]);
  },
});

export { expect };
