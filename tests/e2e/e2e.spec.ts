import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, apiRequest, listItems, loginToWorkspace, todayInTz, addDaysISO, uniq, uniqToken, BASE_URL, accessToken } from './helpers';
import type { Page } from '@playwright/test';

async function section(page: Page, label: string) {
  return page.locator(`section[aria-label="${label}"]`);
}

// Below 1024px the detail pane replaces the list (DESIGN.md); go back to the
// list before using list-row controls. No-op on wider viewports.
async function backToList(page: Page) {
  const close = page.getByRole('button', { name: 'Close details' }).first();
  if (await close.isVisible().catch(() => false)) await close.click();
  const back = page.getByRole('button', { name: /^Back to / }).first();
  if (await back.isVisible().catch(() => false)) await back.click();
}

async function createTask(page: Page, title: string, opts: { dueDate?: string; projectLabel?: string; recurrence?: string } = {}) {
  await page.goto('/tasks');
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  const form = await section(page, 'New task');
  await form.getByLabel('Title', { exact: true }).fill(title);
  if (opts.dueDate) await form.getByLabel('Due date').fill(opts.dueDate);
  if (opts.projectLabel) await form.getByLabel('Project').selectOption({ label: opts.projectLabel });
  if (opts.recurrence) await form.getByLabel('Recurrence').selectOption(opts.recurrence);
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
}

async function createNote(page: Page, title: string, bodyText?: string) {
  await page.goto('/notes');
  await page.getByRole('button', { name: 'New note', exact: true }).first().click();
  const form = await section(page, 'New note');
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByRole('button', { name: 'Create note' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
  if (bodyText) {
    const editor = page.getByRole('textbox', { name: 'Note body' });
    await editor.waitFor({ state: 'visible', timeout: 30_000 });
    await editor.click({ timeout: 30_000 });
    await page.keyboard.type(bodyText);
    await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });
  }
}

async function createProject(page: Page, title: string) {
  await page.goto('/projects');
  await page.getByRole('button', { name: 'New project', exact: true }).first().click();
  const form = await section(page, 'New project');
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
}

test('E2E-01 owner day: capture, schedule, complete, journal, today', async ({ authed, page }) => {
  const today = todayInTz();
  const taskTitle = uniq('Day task');
  const captureButton = page.getByRole('button', { name: 'Quick capture', exact: true }).filter({ visible: true }).first();
  await captureButton.click();
  const dialog = page.getByRole('dialog', { name: 'Quick capture' });
  await dialog.getByLabel(/What’s on your mind\?/).fill(taskTitle);
  await dialog.getByLabel('Save as').selectOption('task');
  await dialog.getByRole('button', { name: 'Capture', exact: true }).click();
  await expect(page.getByText(/Created task/)).toBeVisible();
  await page.getByRole('button', { name: 'Open item' }).click();
  const detail = await section(page, 'Task details');
  await detail.getByLabel('Due date').fill(today);
  await detail.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('p[role="status"]', { hasText: 'Saved' }).first()).toBeVisible();
  await page.goto('/today');
  await expect(page.getByText(taskTitle)).toBeVisible();
  const journalTitle = uniq('Day journal');
  await page.goto('/journal');
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const jform = await section(page, 'New journal entry');
  await jform.getByLabel('Title (optional)').fill(journalTitle);
  await jform.getByLabel('Entry', { exact: true }).fill('finished the thing');
  await jform.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Journal entry for ${today} saved`))).toBeVisible();
  await page.goto('/tasks');
  // Wait for the real complete response before reloading: in direct (non-offline)
  // mode a reload while the fetch is in flight aborts it and loses the change.
  const completeResponse = page.waitForResponse((r) => r.url().includes('/complete') && r.ok(), { timeout: 20_000 });
  await page.getByLabel(new RegExp(`Complete ${taskTitle}`)).click();
  await completeResponse;
  await expect(page.getByLabel(new RegExp(`Reopen ${taskTitle}`))).toBeChecked();
  await page.reload();
  await expect(page.getByLabel(new RegExp(`Reopen ${taskTitle}`))).toBeChecked();
  await page.goto('/journal');
  await expect(page.getByText(journalTitle)).toBeVisible();
});

// Regression for the E2E-01 reload flake, offline variant: a completion queued
// in Dexie must still show completed after a reload even while every sync push
// is blocked, and must replay (same mutationId) once sync is allowed again.
// Sync is blocked with context.setOffline (not page.route abort): WebKit does
// not route-intercept requests from service-worker-controlled pages, and
// postDataJSON()/postData() yield nothing there. The queued mutationId is
// read back from IndexedDB instead - the same record replay uses.
test('E2E-01b queued completion survives reload while sync is blocked', async ({ authed, page }) => {
  const title = uniq('Queued complete task');
  const created = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title, status: 'todo' });
  expect([200, 201]).toContain(created.status);
  const taskId = (created.body?.item || created.body)?.id as string;
  expect(taskId).toBeTruthy();
  await page.goto('/settings/offline');
  await page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`)).click();
  await expect(page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`))).toBeChecked();
  await page.goto('/tasks');
  await expect(page.getByLabel(new RegExp(`Complete ${title}`))).toBeVisible();
  const queuedIds = () => page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('akashi-offline');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const all = await new Promise<{ mutationId?: string; mutation?: { mutationId?: string; id?: string } }[]>((resolve, reject) => {
      const q = db.transaction('mutations', 'readonly').objectStore('mutations').getAll();
      q.onsuccess = () => resolve(q.result as never);
      q.onerror = () => reject(q.error);
    });
    db.close();
    return all
      .filter((m) => m.mutation?.id === id)
      .map((m) => m.mutation?.mutationId || m.mutationId || '')
      .filter(Boolean);
  }, taskId);
  await page.context().setOffline(true);
  await page.getByLabel(new RegExp(`Complete ${title}`)).click();
  await expect(page.getByText(/pending sync/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel(new RegExp(`Reopen ${title}`))).toBeChecked();
  await expect.poll(queuedIds, { timeout: 10_000 }).toHaveLength(1);
  const idsBeforeReload = await queuedIds();
  await page.reload();
  await expect(page.getByLabel(new RegExp(`Reopen ${title}`))).toBeChecked({ timeout: 20_000 });
  await expect.poll(queuedIds, { timeout: 10_000 }).toEqual(idsBeforeReload);
  await page.context().setOffline(false);
  await page.reload();
  await expect.poll(async () => {
    const items = await listItems(authed.wsId, 'tasks');
    return items.find((i) => i.title === title)?.status ?? '';
  }, { timeout: 30_000 }).toBe('done');
  await expect(page.getByLabel(new RegExp(`Reopen ${title}`))).toBeChecked({ timeout: 20_000 });
});

test('E2E-02 connected knowledge: project links, graph and search', async ({ authed, page }) => {
  const token = uniqToken('connected');
  const projectTitle = uniq('Connected project');
  const noteTitle = uniq('Connected note');
  const taskTitle = uniq('Connected task');
  await createProject(page, projectTitle);
  await createNote(page, noteTitle, `body token ${token}`);
  // Link note -> project from the note detail.
  const noteDetail = await section(page, 'Note details');
  await noteDetail.getByLabel('Link to item').selectOption({ label: `${projectTitle} (project)` });
  await noteDetail.locator('button[type="submit"]', { hasText: 'Add link' }).click();
  await expect(noteDetail.getByText('Link added.')).toBeVisible();
  await createTask(page, taskTitle, { projectLabel: projectTitle });
  // Decision linked to the project via its project selector.
  await page.goto('/decisions');
  await page.getByRole('button', { name: 'New decision', exact: true }).first().click();
  const dform = await section(page, 'New decision');
  const decisionTitle = uniq('Connected decision');
  await dform.getByLabel('Title', { exact: true }).fill(decisionTitle);
  await dform.getByLabel('Project').selectOption({ label: projectTitle });
  await dform.getByLabel(/Alternatives considered/).fill('A\nB');
  await dform.getByLabel('Rationale').fill('because');
  await dform.getByLabel('Outcome').fill('A');
  await dform.getByRole('button', { name: 'Record decision' }).click();
  await expect(page.getByText(new RegExp(`Decision “${decisionTitle}” recorded`))).toBeVisible();
  // Bookmark attached to the project.
  await page.goto('/library/bookmarks');
  await page.getByRole('button', { name: 'New bookmark', exact: true }).first().click();
  const bform = await section(page, 'New bookmark');
  const bookmarkTitle = uniq('Connected bookmark');
  await bform.getByLabel('Title', { exact: true }).fill(bookmarkTitle);
  await bform.getByLabel('Project').selectOption({ label: projectTitle });
  await bform.getByLabel('URL').fill(`https://example.com/${token}`);
  await bform.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(page.getByText(new RegExp(`Bookmark “${bookmarkTitle}” saved`))).toBeVisible();
  // Backlink on the project, graph edge, and search hit.
  await page.goto('/projects');
  await page.getByRole('button', { name: projectTitle }).click();
  const pdetail = await section(page, 'Project details');
  await expect(pdetail.getByText(/Backlinks/)).toBeVisible();
  await expect(pdetail.getByText(noteTitle).first()).toBeVisible();
  await page.goto('/graph');
  const links = await section(page, 'Typed links');
  await expect(links.getByText(noteTitle).first()).toBeVisible();
  await expect(links.getByText(projectTitle).first()).toBeVisible();
  await page.goto('/search');
  await page.getByLabel('Query').fill(token);
  await expect(page.getByRole('button', { name: new RegExp(noteTitle) }).first()).toBeVisible();
});

test('E2E-03 mobile journey: capture, complete, search, no overflow', async ({ authed, page }) => {
  const token = uniqToken('mobileprobe');
  const title = `Mobile ${token}`;
  await page.goto('/tasks');
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  const form = await section(page, 'New task');
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.getByText(title).first()).toBeVisible();
  await backToList(page);
  await page.getByLabel(new RegExp(`Complete ${title}`)).click();
  await expect(page.getByLabel(new RegExp(`Reopen ${title}`))).toBeChecked();
  await page.goto('/search');
  await page.getByLabel('Query').fill(token);
  await expect(page.getByRole('button', { name: new RegExp(token) }).first()).toBeVisible();
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth).toBeLessThanOrEqual(dims.clientWidth + 1);
});

test('E2E-04 offline queue replays once and second session sees it', async ({ authed, page, browser }) => {
  const title = uniq('Offline task');
  await page.goto('/settings/offline');
  await page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`)).click();
  await expect(page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`))).toBeChecked();
  await expect(page.getByText(/Offline enabled for this workspace/)).toBeVisible();
  await page.goto('/tasks');
  // Wait until the service worker controls this page so offline reload works.
  await page.waitForFunction(async () => {
    if (!navigator.serviceWorker.controller) return false;
    const regs = await navigator.serviceWorker.getRegistrations();
    return regs.length > 0;
  }, undefined, { timeout: 20_000 }).catch(() => undefined);
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'New task', exact: true }).first().click();
  const form = await section(page, 'New task');
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('p[role="status"]', { hasText: 'pending sync' }).first()).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });
  await page.context().setOffline(false);
  await page.getByRole('button', { name: /Sync now/ }).first().click();
  await expect.poll(async () => {
    const items = await listItems(authed.wsId, 'tasks');
    return items.some((i) => i.title === title);
  }, { timeout: 30_000 }).toBe(true);
  const otherContext = await browser.newContext();
  const page2 = await otherContext.newPage();
  try {
    await loginToWorkspace(page2, authed.wsId);
    await page2.goto('/tasks');
    await expect(page2.getByText(title).first()).toBeVisible();
  } finally {
    await otherContext.close();
  }
});

test('E2E-05 conflict: second session edit surfaces and both versions survive', async ({ authed, page, browser }) => {
  const title = uniq('Conflict note');
  await createNote(page, title, 'alpha original body');
  const notes = await listItems(authed.wsId, 'notes');
  const note = notes.find((n) => n.title === title);
  expect(note, 'note created via UI').toBeTruthy();
  const otherContext = await browser.newContext();
  const page2 = await otherContext.newPage();
  try {
    await loginToWorkspace(page2, authed.wsId);
    await page2.goto(`/notes?open=${note.id}`);
    const titleB = uniq('Conflict note B');
    await page2.getByLabel('Title', { exact: true }).fill(titleB);
    await expect(page2.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });
    // Session A edits with its stale version.
    const editor = page.getByRole('textbox', { name: 'Note body' });
    await editor.click();
    await page.keyboard.type(' beta draft from A');
    await expect(page.getByText(/Changed elsewhere — your draft is preserved/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Keep my draft and save' }).click();
    await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });
    const revisions = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/notes/${note.id}/revisions`);
    expect(revisions.status).toBe(200);
    const revTitles = ((revisions.body?.revisions ?? []) as any[]).map((r) => r.title);
    expect(revTitles).toContain(titleB);
    const current = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/notes/${note.id}`);
    expect(current.status).toBe(200);
    expect(String(current.body?.body ?? '')).toContain('beta draft from A');
  } finally {
    await otherContext.close();
  }
});

test('E2E-07 calendar recurrence, occurrence exception and recurring task', async ({ authed, page }) => {
  const today = todayInTz();
  const eventTitle = uniq('Weekly standup');
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await page.getByRole('button', { name: 'New event' }).click();
  let dialog = page.getByRole('dialog', { name: 'New event' });
  await dialog.getByLabel('Title').fill(eventTitle);
  await dialog.getByLabel('Starts').fill(`${today}T09:00`);
  await dialog.getByLabel('Ends').fill(`${today}T10:00`);
  await dialog.getByLabel('Repeat').selectOption('weekly');
  await dialog.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByText('Event created.')).toBeVisible();
  const agenda = page.locator('section[aria-label="Agenda list"]');
  await expect(agenda.getByText(eventTitle).first()).toBeVisible();
  // Switch to month so next week's occurrence is in the agenda range.
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(agenda.getByText(new RegExp(eventTitle)).first()).toBeVisible();
  await agenda.getByRole('button', { name: new RegExp(eventTitle) }).first().click();
  await page.getByRole('button', { name: 'Edit this occurrence only' }).click();
  const exceptionTitle = uniq('Standup exception');
  dialog = page.getByRole('dialog', { name: 'Edit this occurrence only' });
  await dialog.getByLabel('Title').fill(exceptionTitle);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Only this occurrence was changed/)).toBeVisible();
  await expect(agenda.getByText(exceptionTitle).first()).toBeVisible();
  await expect(agenda.getByText(eventTitle).first()).toBeVisible();
  // Recurring task completion creates the next occurrence.
  const taskTitle = uniq('Water plants');
  await createTask(page, taskTitle, { dueDate: today, recurrence: 'weekly' });
  await page.getByLabel(new RegExp(`${taskTitle}\\. To do\\.`)).click();
  const detail = await section(page, 'Task details');
  await detail.getByRole('button', { name: 'Complete task' }).click();
  await expect(detail.getByRole('button', { name: 'Reopen task' })).toBeVisible();
  await page.reload();
  const rows = page.getByRole('button', { name: taskTitle });
  await expect(rows.first()).toBeVisible();
  const next = await listItems(authed.wsId, 'tasks');
  const matching = next.filter((t) => t.title === taskTitle);
  expect(matching.length).toBe(2);
  expect(matching.some((t) => t.dueDate === addDaysISO(today, 7) && t.status === 'todo')).toBe(true);
});

test('E2E-08 document lifecycle: upload, checksum download, reject, trash restore', async ({ authed, page }) => {
  const token = uniqToken('filelife');
  const content = Buffer.from(`synthetic file ${token}\n`);
  const expectedSha = createHash('sha256').update(content).digest('hex');
  const title = uniq('Lifecycle doc');
  await page.goto('/library/documents');
  await page.getByLabel('File').setInputFiles({ name: 'life.txt', mimeType: 'text/plain', buffer: content });
  await page.getByLabel('Title (optional)').fill(title);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText(new RegExp(`Uploaded “${title}”`))).toBeVisible({ timeout: 30_000 });
  const detail = await section(page, 'Document details');
  await expect(detail.locator('dd').last()).toContainText(expectedSha);
  const downloadPromise = page.waitForEvent('download');
  await detail.getByRole('button', { name: `Download ${title}` }).click();
  const download = await downloadPromise;
  const dlPath = await download.path();
  expect(readFileSync(dlPath!, 'utf8')).toContain(token);
  // Invalid type is rejected in the UI before upload.
  await page.getByLabel('File').setInputFiles({ name: 'evil.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /file type is not allowed/i }).first()).toBeVisible();
  // Unauthorized download attempts.
  const docs = await listItems(authed.wsId, 'documents');
  const doc = docs.find((d) => d.title === title);
  expect(doc).toBeTruthy();
  const anon = await fetch(`${BASE_URL}/api/v1/workspaces/${authed.wsId}/documents/${doc.id}/download`);
  expect(anon.status).toBe(401);
  const otherWs = await apiRequest('POST', '/api/v1/workspaces', { name: uniq('Other WS'), kind: 'personal', timezone: 'Asia/Manila', currency: 'PHP' });
  const cross = await apiRequest('GET', `/api/v1/workspaces/${otherWs.body.id}/documents/${doc.id}/download`);
  expect(cross.status).toBe(404);
  // Trash then restore through the UI (detail pane action; the list row has the same action).
  await (await section(page, 'Document details')).getByRole('button', { name: new RegExp(`Move ${title} to trash`) }).click();
  await expect(page.getByText(new RegExp(`Moved “${title}” to trash`))).toBeVisible();
  await page.getByLabel(/Show trash/).check();
  await expect(page.getByRole('button', { name: new RegExp(title) }).first()).toBeVisible();
  await page.getByRole('button', { name: `Restore ${title}` }).click();
  await expect(page.getByText(new RegExp(`Restored “${title}”`))).toBeVisible();
  await page.getByLabel(/Show trash/).uncheck();
  await expect(page.getByRole('button', { name: new RegExp(title) }).first()).toBeVisible();
});

test('E2E-09 recovery: delete/restore and export/import round trip', async ({ authed, page }) => {
  const noteTitle = uniq('Recovery note');
  const taskTitle = uniq('Recovery task');
  await createNote(page, noteTitle, 'recoverable body');
  await createTask(page, taskTitle);
  await page.goto('/notes');
  await page.getByRole('button', { name: noteTitle, exact: true }).click();
  await page.getByRole('button', { name: 'Delete note' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete note' }).click();
  await expect(page.getByText('Note moved to Trash.')).toBeVisible();
  await page.goto('/trash');
  await expect(page.getByText(noteTitle).first()).toBeVisible();
  await page.getByRole('button', { name: 'Restore' }).first().click();
  await expect(page.getByText(new RegExp(`Restored “${noteTitle}”`))).toBeVisible();
  await page.goto('/notes');
  await expect(page.getByText(noteTitle).first()).toBeVisible();
  // Export the workspace, then import into a fresh workspace.
  await page.goto('/settings');
  const exportPromise = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Export workspace' }).click();
  const download = await exportPromise;
  const zipPath = await download.path();
  const zip = readFileSync(zipPath!);
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  const ws2 = await apiRequest('POST', '/api/v1/workspaces', { name: uniq('Import WS'), kind: 'personal', timezone: 'Asia/Manila', currency: 'PHP' });
  expect([200, 201]).toContain(ws2.status);
  await page.evaluate((id) => localStorage.setItem('akashi-workspace-id', id), ws2.body.id);
  await page.goto('/settings');
  await page.getByLabel(/Import file/).setInputFiles(zipPath!);
  await page.getByRole('button', { name: 'Import workspace' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Import' }).click();
  await expect(page.getByText(/Imported \d+ item/)).toBeVisible({ timeout: 60_000 });
  await page.goto('/notes');
  await expect(page.getByText(noteTitle).first()).toBeVisible();
  await page.goto('/tasks');
  await expect(page.getByText(taskTitle).first()).toBeVisible();
  // Importing the same export again changes nothing.
  await page.goto('/settings');
  await page.getByLabel(/Import file/).setInputFiles(zipPath!);
  await page.getByRole('button', { name: 'Import workspace' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Import' }).click();
  await expect(page.getByText(/Nothing new imported/)).toBeVisible({ timeout: 60_000 });
});

test('E2E-10 P2 daily life aggregates are deterministic', async ({ authed, page }) => {
  const today = todayInTz();
  // Habit done today.
  const habitTitle = uniq('P2 habit');
  await page.goto('/habits');
  await page.getByRole('button', { name: 'New habit', exact: true }).first().click();
  let form = await section(page, 'New habit');
  await form.getByLabel('Title', { exact: true }).fill(habitTitle);
  await form.getByRole('button', { name: 'Create habit' }).click();
  await expect(page.locator('p[role="status"]', { hasText: habitTitle }).first()).toBeVisible();
  await (await section(page, 'Habit details')).getByRole('button', { name: `${today}, not logged. Activate to mark done.` }).click();
  await expect((await section(page, 'Habit details')).getByRole('button', { name: `${today}, done. Activate to mark skip.` })).toBeVisible();
  // Goal with one achieved milestone = 100%.
  const goalTitle = uniq('P2 goal');
  await page.goto('/goals');
  await page.getByRole('button', { name: 'New goal', exact: true }).first().click();
  form = await section(page, 'New goal');
  await form.getByLabel('Title', { exact: true }).fill(goalTitle);
  await form.getByRole('button', { name: 'Create goal' }).click();
  await expect(page.locator('p[role="status"]', { hasText: goalTitle }).first()).toBeVisible();
  let detail = await section(page, 'Goal details');
  const msTitle = uniq('P2 milestone');
  await detail.getByLabel('New milestone').fill(msTitle);
  await detail.getByRole('button', { name: 'Add milestone' }).click();
  await detail.getByLabel(new RegExp(`Complete milestone ${msTitle}`)).click();
  await expect(detail.getByText(/1 of 1 milestones done/)).toBeVisible();
  // Income 100.00 and expense 12.50 in PHP.
  await page.goto('/expenses');
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  form = await section(page, 'New expense or income');
  await form.getByLabel('Title', { exact: true }).fill(uniq('Salary'));
  await form.getByLabel('Type').selectOption('income');
  await form.getByLabel('Category').fill('Income');
  await form.getByLabel('Amount').fill('100.00');
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(/Saved income/)).toBeVisible();
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  form = await section(page, 'New expense or income');
  await form.getByLabel('Title', { exact: true }).fill(uniq('Food bill'));
  await form.getByLabel('Category').fill('Food');
  await form.getByLabel('Amount').fill('12.50');
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(/Saved expense/)).toBeVisible();
  const summaries = await section(page, 'Summaries by currency');
  await expect(summaries).toContainText('100.00 PHP');
  await expect(summaries).toContainText('12.50 PHP');
  // Learning session of 30 minutes.
  await page.goto('/learning');
  await page.getByRole('button', { name: 'New learning item', exact: true }).first().click();
  form = await section(page, 'New learning item');
  await form.getByLabel('Title', { exact: true }).fill(uniq('P2 course'));
  await form.getByRole('button', { name: 'Create item' }).click();
  await expect(page.locator('p[role="status"]', { hasText: 'created' }).first()).toBeVisible();
  detail = await section(page, 'Learning details');
  await detail.getByLabel('Session title').fill(uniq('P2 session'));
  await detail.getByLabel('Minutes').fill('30');
  await detail.getByRole('button', { name: 'Record session' }).click();
  await expect(detail.getByText(/30 minutes studied/)).toBeVisible();
  // One task created and completed; one journal day.
  const taskTitle = uniq('P2 task');
  await createTask(page, taskTitle, { dueDate: today });
  await backToList(page);
  await page.getByLabel(new RegExp(`Complete ${taskTitle}`)).click();
  await expect(page.getByLabel(new RegExp(`Reopen ${taskTitle}`))).toBeChecked({ timeout: 20_000 });
  await page.goto('/journal');
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const jform = await section(page, 'New journal entry');
  await jform.getByLabel('Title (optional)').fill(uniq('P2 journal'));
  await jform.getByLabel('Entry', { exact: true }).fill('p2 day');
  await jform.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Journal entry for ${today} saved`))).toBeVisible();
  // Analytics aggregates.
  await page.goto('/analytics');
  const stats = page.locator('section[aria-label="Summary statistics"]');
  await expect(stats).toContainText('Tasks created');
  await expect(stats).toContainText('100%');
  await expect(stats).toContainText('30');
  await expect(page.getByText(/Habits in range: 1 done, 0 skipped\. Journal days: 1\. Learning minutes: 30\./)).toBeVisible();
});

// BD-01 in docs/execution/BACKEND_DEFECTS.md (fixed): the dashboard date
// buckets contain tasks only (master plan F01); handleDashboard restricts
// to type='task'. This used to be test.fail() with a non-exact 'Entry'
// label that strict-mode-violated on the 'Entry date' input, so the
// dashboard assertion below never ran - and a passing body under
// test.fail() would invert to an unexpected-pass CI failure.
test('BD-01 dashboard Today bucket contains only tasks', async ({ authed, page }) => {
  const journalTitle = uniq('Dashboard journal');
  await page.goto('/journal');
  await page.getByRole('button', { name: 'New entry', exact: true }).first().click();
  const jform = await section(page, 'New journal entry');
  await jform.getByLabel('Title (optional)').fill(journalTitle);
  await jform.getByLabel('Entry', { exact: true }).fill('dated today');
  await jform.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Journal entry for ${todayInTz()} saved`))).toBeVisible();
  // Positive control: a dated task today, so the Today tasks section renders
  // (an empty bucket shows the empty state instead of the section).
  const taskTitle = uniq('Dashboard task');
  await createTask(page, taskTitle, { dueDate: todayInTz() });
  await page.goto('/today');
  await expect(page.locator('section[aria-label="Today tasks"]')).toContainText(taskTitle);
  await expect(page.locator('section[aria-label="Today tasks"]')).not.toContainText(journalTitle);
});

test('E2E-13 native journey records zero non-local requests', async ({ authed, page }) => {
  const token = uniqToken('nativejourney');
  const projectTitle = uniq('Native project');
  const noteTitle = uniq('Native note');
  await createProject(page, projectTitle);
  await createNote(page, noteTitle, `native token ${token}`);
  const noteDetail = await section(page, 'Note details');
  await noteDetail.getByLabel('Link to item').selectOption({ label: `${projectTitle} (project)` });
  await noteDetail.locator('button[type="submit"]', { hasText: 'Add link' }).click();
  await expect(noteDetail.getByText('Link added.')).toBeVisible();
  await page.goto('/graph');
  await expect((await section(page, 'Typed links')).getByText(noteTitle).first()).toBeVisible();
  await page.goto('/search');
  await page.getByLabel('Query').fill(token);
  await expect(page.getByRole('button', { name: new RegExp(noteTitle) }).first()).toBeVisible();
  await page.goto('/settings');
  const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Export workspace' }).click();
  const download = await downloadPromise;
  const zipPath = await download.path();
  expect(readFileSync(zipPath!).subarray(0, 2).toString()).toBe('PK');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  expect(authed.externalRequests).toEqual([]);
});
