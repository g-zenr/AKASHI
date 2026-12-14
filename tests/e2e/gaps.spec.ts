import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  expect, test, apiRequest, listItems, loginToWorkspace, todayInTz,
  createWorkspaceViaApi, uniq, uniqToken, BASE_URL, accessToken,
  expectNoAxeViolations, expectNoHorizontalOverflow,
} from './helpers';
import type { Page } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');

async function rawFetch(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, text: buffer.toString('utf8'), buffer };
}

async function createViaApi(wsId: string, collection: string, body: unknown) {
  const res = await apiRequest('POST', `/api/v1/workspaces/${wsId}/${collection}`, body);
  expect([200, 201], `create ${collection}: ${JSON.stringify(res.body)?.slice(0, 200)}`).toContain(res.status);
  return res.body as any;
}

/** Minimal central-directory zip reader (Go archive/zip, Deflate entries). */
function unzipText(buf: Buffer): string {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  expect(eocd, 'zip end-of-central-directory').toBeGreaterThanOrEqual(0);
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  let out = '';
  for (let n = 0; n < count; n++) {
    expect(buf.readUInt32LE(off)).toBe(0x02014b50);
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    const localOff = buf.readUInt32LE(off + 42);
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const data = buf.subarray(dataStart, dataStart + compSize);
    const content = method === 8 ? inflateRawSync(data) : data;
    out += `${name}\n${content.toString('utf8')}\n`;
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function envValue(key: string): string {
  for (const line of readFileSync(join(repoRoot, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && m[1].trim() === key) return m[2].trim();
  }
  return '';
}

test('E2E-06 access boundary: anon and cross-workspace attacks leak nothing', async ({ authed, page }) => {
  const secret = uniqToken('boundarysecret');
  const wsB = await createWorkspaceViaApi(uniq('Boundary B'));
  const a = authed.wsId;
  const b = wsB.id;
  const projectA = await createViaApi(a, 'projects', { title: `Secret project ${secret}` });
  const noteA = await createViaApi(a, 'notes', { title: `Secret note ${secret}`, body: `classified ${secret}` });
  const taskA = await createViaApi(a, 'tasks', { title: `Secret task ${secret}`, projectId: projectA.id });
  const bToken = uniqToken('ownb');
  await createViaApi(b, 'notes', { title: `Own B note ${bToken}`, body: bToken });

  // A document in A (UI upload, same path as E2E-08) for file-URL attacks.
  const docTitle = uniq('Boundary doc');
  await page.goto('/library/documents');
  await page.getByLabel('File').setInputFiles({
    name: 'boundary.txt', mimeType: 'text/plain',
    buffer: Buffer.from(`boundary file ${secret}\n`),
  });
  await page.getByLabel('Title (optional)').fill(docTitle);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText(new RegExp(`Uploaded “${docTitle}”`))).toBeVisible({ timeout: 30_000 });
  const docsA = await listItems(a, 'documents');
  const docA = docsA.find((d) => d.title === docTitle);
  expect(docA, 'document created in A').toBeTruthy();

  const today = todayInTz();
  const scopedReads = [
    `/api/v1/workspaces/${a}/tasks/${taskA.id}`,
    `/api/v1/workspaces/${a}/notes/${noteA.id}`,
    `/api/v1/workspaces/${a}/notes`,
    `/api/v1/workspaces/${a}/search?q=${secret}`,
    `/api/v1/workspaces/${a}/graph`,
    `/api/v1/workspaces/${a}/dashboard`,
    `/api/v1/workspaces/${a}/calendar?from=${today}&to=${today}`,
    `/api/v1/workspaces/${a}/analytics?from=${today}&to=${today}`,
    `/api/v1/workspaces/${a}/activity`,
    `/api/v1/workspaces/${a}/tags`,
    `/api/v1/workspaces/${a}/links`,
    `/api/v1/workspaces/${a}/sync/changes?since=0`,
    `/api/v1/workspaces/${a}/documents/${docA.id}/download`,
    `/api/v1/workspaces/${a}/expenses/export.csv`,
    `/api/v1/workspaces/${a}/habits/${taskA.id}/logs`,
    `/api/v1/workspaces/${a}/notes/${noteA.id}/revisions`,
  ];
  // Unauthenticated: every scoped read is 401 and carries no secret.
  for (const path of scopedReads) {
    const res = await rawFetch(path);
    expect(res.status, `anon ${path}`).toBe(401);
    expect(res.text, `anon ${path} leaked`).not.toContain(secret);
  }
  const anonGarbage = await rawFetch(`/api/v1/workspaces/${a}/tasks/${taskA.id}`, { token: 'not-a-real-jwt' });
  expect(anonGarbage.status).toBe(401);
  const anonExport = await rawFetch(`/api/v1/workspaces/${a}/exports`, { method: 'POST', body: {} });
  expect(anonExport.status).toBe(401);

  // Cross-workspace: A's ids addressed through B's path are 404; B-scoped
  // aggregates/search/graph/export contain B data only, never A's secret.
  const token = await accessToken();
  const notFound: { name: string; method: string; path: string; body?: unknown }[] = [
    { name: 'get task', method: 'GET', path: `/api/v1/workspaces/${b}/tasks/${taskA.id}` },
    { name: 'get note', method: 'GET', path: `/api/v1/workspaces/${b}/notes/${noteA.id}` },
    { name: 'patch task', method: 'PATCH', path: `/api/v1/workspaces/${b}/tasks/${taskA.id}`, body: { title: 'evil', version: 1 } },
    { name: 'delete task', method: 'DELETE', path: `/api/v1/workspaces/${b}/tasks/${taskA.id}?version=1` },
    { name: 'restore task', method: 'POST', path: `/api/v1/workspaces/${b}/tasks/${taskA.id}/restore`, body: {} },
    { name: 'purge task', method: 'POST', path: `/api/v1/workspaces/${b}/tasks/${taskA.id}/purge`, body: {} },
    { name: 'complete task', method: 'POST', path: `/api/v1/workspaces/${b}/tasks/${taskA.id}/complete`, body: {} },
    { name: 'item links', method: 'GET', path: `/api/v1/workspaces/${b}/items/${noteA.id}/links` },
    { name: 'revisions', method: 'GET', path: `/api/v1/workspaces/${b}/notes/${noteA.id}/revisions` },
    { name: 'habit logs', method: 'GET', path: `/api/v1/workspaces/${b}/habits/${taskA.id}/logs` },
    { name: 'document download', method: 'GET', path: `/api/v1/workspaces/${b}/documents/${docA.id}/download` },
  ];
  for (const tc of notFound) {
    const res = await rawFetch(tc.path, { method: tc.method, token, body: tc.body });
    expect(res.status, `cross-ws ${tc.name}: ${res.text.slice(0, 160)}`).toBe(404);
    expect(res.text, `cross-ws ${tc.name} leaked`).not.toContain(secret);
  }
  for (const path of [
    `/api/v1/workspaces/${b}/tasks?q=${secret}`,
    `/api/v1/workspaces/${b}/search?q=${secret}`,
    `/api/v1/workspaces/${b}/graph`,
    `/api/v1/workspaces/${b}/dashboard`,
    `/api/v1/workspaces/${b}/calendar?from=${today}&to=${today}`,
    `/api/v1/workspaces/${b}/analytics?from=${today}&to=${today}`,
    `/api/v1/workspaces/${b}/activity`,
    `/api/v1/workspaces/${b}/sync/changes?since=0`,
    `/api/v1/workspaces/${b}/expenses/export.csv`,
  ]) {
    const res = await rawFetch(path, { token });
    expect(res.status, `B-scoped ${path}`).toBe(200);
    expect(res.text, `B-scoped ${path} leaked A secret`).not.toContain(secret);
    expect(res.text, `B-scoped ${path} leaked A ids`).not.toContain(taskA.id);
  }
  // Sync mutation in B trying to update A's task: per-mutation error, no write.
  const evilSync = await apiRequest('POST', `/api/v1/workspaces/${b}/sync/mutations`, {
    mutations: [{
      mutationId: crypto.randomUUID(), op: 'update', type: 'task', id: taskA.id,
      baseVersion: 1, patch: { title: 'evil sync' },
    }],
  });
  expect(evilSync.status).toBe(200);
  expect(evilSync.body?.results?.[0]?.status).toBe('error');
  const taskAfter = await apiRequest('GET', `/api/v1/workspaces/${a}/tasks/${taskA.id}`);
  expect(taskAfter.body?.title).toBe(`Secret task ${secret}`);
  // Export of B contains B's marker and not A's secret; export of an
  // unknown workspace is refused.
  const exportB = await rawFetch(`/api/v1/workspaces/${b}/exports`, { method: 'POST', token, body: {} });
  expect(exportB.status).toBe(200);
  const zipText = unzipText(exportB.buffer);
  expect(zipText).toContain(bToken);
  expect(zipText).not.toContain(secret);
  const foreignExport = await rawFetch(`/api/v1/workspaces/${crypto.randomUUID()}/exports`, { method: 'POST', token, body: {} });
  expect([403, 404]).toContain(foreignExport.status);

  // A second synthetic GoTrue account is not provisioned for this API:
  // it can read neither the workspace list nor A's items.
  const serviceKey = envValue('SERVICE_ROLE_KEY');
  const anonKey = ((await (await fetch(`${BASE_URL}/api/v1/config`)).json()) as { anonKey: string }).anonKey;
  const secondEmail = `e2e-boundary-${uniqToken('second')}@akashi.local`;
  const secondPassword = `E2e-${crypto.randomUUID()}-Passw0rd!`;
  let secondId = '';
  try {
    const created = await fetch(`${BASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify({ email: secondEmail, password: secondPassword, email_confirm: true }),
    });
    expect(created.status, `create second user: ${created.status}`).toBeLessThan(300);
    secondId = ((await created.json()) as { id: string }).id;
    let login = await fetch(`${BASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: anonKey },
      body: JSON.stringify({ email: secondEmail, password: secondPassword }),
    });
    for (let attempt = 0; login.status === 429 && attempt < 8; attempt++) {
      const retryAfter = Number(login.headers.get('retry-after') ?? '5');
      await new Promise((r) => setTimeout(r, Math.min(65, Math.max(2, retryAfter)) * 1000));
      login = await fetch(`${BASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: anonKey },
        body: JSON.stringify({ email: secondEmail, password: secondPassword }),
      });
    }
    expect(login.status, `second user login: ${login.status}`).toBe(200);
    const secondToken = ((await login.json()) as { access_token: string }).access_token;
    const list = await rawFetch('/api/v1/workspaces', { token: secondToken });
    expect(list.status).toBe(403);
    const readA = await rawFetch(`/api/v1/workspaces/${a}/tasks/${taskA.id}`, { token: secondToken });
    expect(readA.status).toBe(403);
    expect(readA.text).not.toContain(secret);
  } finally {
    if (secondId && serviceKey) {
      await fetch(`${BASE_URL}/auth/v1/admin/users/${secondId}`, {
        method: 'DELETE',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      }).catch(() => undefined);
    }
  }
});

test('E2E-11 resilience: duplicate delivery applies once and failed sync retries without loss', async ({ authed, page, browser }) => {
  // Duplicate delivery: the identical sync mutation sent twice (as a
  // retrying client would) applies once and replays the stored result.
  const title = uniq('Resilient sync task');
  const mutation = {
    mutationId: crypto.randomUUID(), op: 'create', type: 'task',
    id: crypto.randomUUID(), baseVersion: 0, patch: { title },
  };
  const first = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/sync/mutations`, { mutations: [mutation] });
  expect(first.body?.results?.[0]?.status).toBe('applied');
  const second = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/sync/mutations`, { mutations: [mutation] });
  expect(second.body?.results?.[0]?.status).toBe('replayed');
  const tasks = await listItems(authed.wsId, 'tasks');
  expect(tasks.filter((t) => t.title === title)).toHaveLength(1);

  // Failed-sync retry: a mutation queued offline survives a failed sync
  // attempt (still offline) and applies exactly once after reconnect.
  const offlineTitle = uniq('Retry after failed sync');
  await page.goto('/settings/offline');
  await page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`)).click();
  await expect(page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`))).toBeChecked();
  await page.goto('/tasks');
  await page.waitForFunction(async () => {
    if (!navigator.serviceWorker.controller) return false;
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs.length > 0;
  }, undefined, { timeout: 20_000 }).catch(() => undefined);
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  const form = page.locator('section[aria-label="New task"]');
  await form.getByLabel('Title', { exact: true }).fill(offlineTitle);
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('p[role="status"]', { hasText: 'pending sync' }).first()).toBeVisible({ timeout: 20_000 });
  // Sync attempt while still offline must fail without dropping the queue.
  await page.getByRole('button', { name: /Sync now/ }).first().click();
  await page.waitForTimeout(2_000);
  expect((await listItems(authed.wsId, 'tasks')).some((t) => t.title === offlineTitle)).toBe(false);
  await page.context().setOffline(false);
  await page.getByRole('button', { name: /Sync now/ }).first().click();
  await expect.poll(async () => (await listItems(authed.wsId, 'tasks')).filter((t) => t.title === offlineTitle).length, { timeout: 30_000 }).toBe(1);

  // The synced data survives a brand-new browser session (a fresh
  // context sign-in), i.e. it was persisted server-side, not queued.
  const otherContext = await browser.newContext();
  const page2 = await otherContext.newPage();
  try {
    await loginToWorkspace(page2, authed.wsId);
    await page2.goto('/tasks');
    await expect(page2.getByText(offlineTitle).first()).toBeVisible();
    await expect(page2.getByText(title).first()).toBeVisible();
  } finally {
    await otherContext.close();
  }
});

test('E2E-12 release: production build served, readiness/config healthy, migration rehearsal idempotent', async ({ authed, page }, testInfo) => {
  const marker = uniq('Release marker task');
  await createViaApi(authed.wsId, 'tasks', { title: marker });

  const health = await rawFetch('/healthz');
  expect(health.status).toBe(200);
  expect(health.text).toContain('"ok"');
  const ready = await rawFetch('/readyz');
  expect(ready.status).toBe(200);
  expect(ready.text).toContain('"ready"');
  const cfg = await rawFetch('/api/v1/config');
  expect(cfg.status).toBe(200);
  const cfgBody = JSON.parse(cfg.text) as { appName: string; authUrl: string; anonKey: string };
  expect(cfgBody.appName).toBe('Akashi');
  expect(cfgBody.authUrl.length).toBeGreaterThan(0);
  expect(cfgBody.anonKey.length).toBeGreaterThan(0);

  // The same-origin production bundle is served: index references a
  // hashed asset that loads with real content.
  const home = await rawFetch('/');
  expect(home.status).toBe(200);
  expect(home.text).toContain('id="root"');
  const asset = home.text.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  expect(asset, 'index references a built JS asset').toBeTruthy();
  const assetRes = await rawFetch(asset!);
  expect(assetRes.status).toBe(200);
  expect(assetRes.buffer.length).toBeGreaterThan(10_000);

  // Migration rehearsal: re-running the migrator against the applied
  // schema is a no-op and existing data survives. Only possible where
  // the Docker CLI is present (host runs); elsewhere it is annotated.
  let dockerAvailable = false;
  try {
    execSync('docker --version', { stdio: 'ignore', timeout: 15_000 });
    dockerAvailable = true;
  } catch { /* annotated below */ }
  if (dockerAvailable) {
    execSync('docker compose run --rm migrate up', { cwd: repoRoot, stdio: 'pipe', timeout: 180_000 });
    const readyAfter = await rawFetch('/readyz');
    expect(readyAfter.status).toBe(200);
    expect((await listItems(authed.wsId, 'tasks')).some((t) => t.title === marker)).toBe(true);
  } else {
    testInfo.annotations.push({
      type: 'E2E-12 migration step skipped',
      description: 'docker CLI not available in this runner; migrate rehearsal must run on the host',
    });
  }
  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
});

test('E2E-03 320px viewport: capture/complete work with no overflow and clean axe', async ({ authed, page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const title = uniq('Narrow task');
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible();
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  const form = page.locator('section[aria-label="New task"]');
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.getByText(title).first()).toBeVisible();
  // Below 1024px the detail replaces the list; go back before the list-row checkbox.
  const back = page.getByRole('button', { name: /^Back to / }).first();
  if (await back.isVisible().catch(() => false)) await back.click();
  await page.getByLabel(new RegExp(`Complete ${title}`)).click();
  await expect(page.getByLabel(new RegExp(`Reopen ${title}`))).toBeChecked();
  await expectNoHorizontalOverflow(page, '/tasks @320px');
  await expectNoAxeViolations(page, '/tasks @320px');
  for (const route of [
    { path: '/today', heading: 'Today' },
    { path: '/search', heading: 'Search' },
    { path: '/expenses', heading: 'Expenses' },
    { path: '/analytics', heading: 'Analytics' },
    { path: '/settings/offline', heading: 'Offline' },
  ]) {
    await page.goto(route.path);
    await expect(page.getByRole('heading', { name: route.heading, exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(900);
    await expectNoHorizontalOverflow(page, `${route.path} @320px`);
    await expectNoAxeViolations(page, `${route.path} @320px`);
  }
});
