import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  expect, test, loginToWorkspace, ownerEmail, todayInTz, addDaysISO,
  uniq, uniqToken, apiRequest, listItems, createWorkspaceViaApi, BASE_URL, accessToken,
} from './helpers';
import type { Locator, Page } from '@playwright/test';

function esc(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function section(page: Page, label: string) {
  return page.locator(`section[aria-label="${label}"]`);
}

async function openForm(page: Page, buttonName: string): Promise<void> {
  await page.getByRole('button', { name: buttonName, exact: true }).first().click();
}

async function fillItemForm(scope: any, opts: { title?: string; body?: string; dueDate?: string; status?: string; projectLabel?: string }) {
  if (opts.title !== undefined) await scope.getByLabel('Title', { exact: true }).fill(opts.title);
  if (opts.body !== undefined) await scope.getByLabel('Body', { exact: true }).fill(opts.body);
  if (opts.status !== undefined) await scope.getByLabel('Status', { exact: true }).selectOption(opts.status);
  if (opts.dueDate !== undefined) await scope.getByLabel('Due date').fill(opts.dueDate);
  if (opts.projectLabel !== undefined) await scope.getByLabel('Project').selectOption({ label: opts.projectLabel });
}

interface CreatePostWatch {
  sent: string[];
  succeeded: string[];
}

function watchCreatePosts(page: Page, wsId: string, collection: string): CreatePostWatch {
  const watch: CreatePostWatch = { sent: [], succeeded: [] };
  const isCreate = (url: string, method: string) => {
    if (method !== 'POST') return false;
    try {
      const pathname = new URL(url).pathname;
      return (
        pathname === `/api/v1/workspaces/${wsId}/${collection}` ||
        pathname === `/api/v1/workspaces/${wsId}/sync/mutations`
      );
    } catch {
      return false;
    }
  };
  page.on('request', (req) => {
    if (isCreate(req.url(), req.method())) watch.sent.push(`${req.method()} ${req.url()}`);
  });
  page.on('response', (res) => {
    if (isCreate(res.url(), res.request().method()) && res.status() >= 200 && res.status() < 300) {
      watch.succeeded.push(`${res.status()} ${res.url()}`);
    }
  });
  return watch;
}

// ItemForm's Title is a native `required` input (frontend/src/components/ItemForm.tsx)
// with no `noValidate`, so an empty title is rejected by constraint validation:
// the browser fires `invalid` on the field, marks it `:user-invalid`, and moves
// focus to it instead of submitting. Arm a counter before clicking submit and
// wait for one of those observable outcomes before asserting nothing was saved.
// (Progress inputs with min/max behave the same way via range validation.)
async function armInvalidWatcher(input: Locator): Promise<void> {
  await input.evaluate((el) => {
    const w = window as any;
    w.__akashiInvalidCount = 0;
    el.addEventListener('invalid', () => {
      w.__akashiInvalidCount = ((w.__akashiInvalidCount as number) ?? 0) + 1;
    });
  });
}

async function fieldRejected(input: Locator): Promise<boolean> {
  return input
    .evaluate((el) => {
      const w = window as any;
      if (((w.__akashiInvalidCount as number) ?? 0) > 0) return true;
      let userInvalid = false;
      try {
        userInvalid = el.matches(':user-invalid');
      } catch {
        userInvalid = false;
      }
      const inputEl = el as HTMLInputElement;
      return (
        userInvalid ||
        (document.activeElement === el && !inputEl.validity.valid && inputEl.validationMessage.length > 0)
      );
    })
    .catch(() => false);
}

async function expectFieldRejected(input: Locator, what: string, extra?: () => Promise<boolean>): Promise<void> {
  await expect
    .poll(
      async () => {
        if (await fieldRejected(input)) return true;
        return extra ? extra() : false;
      },
      {
        timeout: 10_000,
        message: `${what} must be rejected by the form (native invalid event, :user-invalid, focused invalid field, or visible alert)`,
      },
    )
    .toBe(true);
}

async function expectNoSuccessfulCreate(page: Page, watch: CreatePostWatch, what: string): Promise<void> {
  // Let any wrongly-sent create request finish so the recorded lists are final.
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  expect(watch.sent, `no create POST for ${what} may be sent: ${watch.sent.join(', ')}`).toEqual([]);
  expect(watch.succeeded, `no ${what} create may succeed: ${watch.succeeded.join(', ')}`).toEqual([]);
}

async function createTask(page: Page, title: string, opts: { body?: string; dueDate?: string; projectLabel?: string } = {}) {
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await openForm(page, 'New task');
  const form = await section(page, 'New task');
  await fillItemForm(form, { title, body: opts.body, dueDate: opts.dueDate, projectLabel: opts.projectLabel });
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
}

async function createNote(page: Page, title: string, bodyText: string) {
  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
  await openForm(page, 'New note');
  const form = await section(page, 'New note');
  await fillItemForm(form, { title });
  await form.getByRole('button', { name: 'Create note' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
  const editor = page.getByRole('textbox', { name: 'Note body' });
  await editor.waitFor({ state: 'visible', timeout: 30_000 });
  await editor.click({ timeout: 30_000 });
  await page.keyboard.type(bodyText);
  await expect(page.getByText(/Saved \d/)).toBeVisible({ timeout: 20_000 });
}

async function createProject(page: Page, title: string, status = 'active') {
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await openForm(page, 'New project');
  const form = await section(page, 'New project');
  await fillItemForm(form, { title, status });
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
}

async function rawFetch(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, text };
}

async function createViaApi(wsId: string, collection: string, body: unknown) {
  const res = await apiRequest('POST', `/api/v1/workspaces/${wsId}/${collection}`, body);
  expect([200, 201], `create ${collection}: ${JSON.stringify(res.body)?.slice(0, 200)}`).toContain(res.status);
  return res.body as any;
}

test('TC-AUTH-P1 positive: owner signs in through the form and reaches Today and Tasks', async ({ browser, authed }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await loginToWorkspace(page, authed.wsId);
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
    await page.goto('/tasks');
    await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('TC-AUTH-N1 negative: wrong password stays on login with an error and no session', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel('Email').fill(ownerEmail);
    await page.getByLabel('Password').fill('WrongPassword123!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect.');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Today', exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('TC-INBOX-P1 positive: inbox capture, reload and convert to task', async ({ authed, page }) => {
  const title = uniq('Inbox positive');
  const bodyToken = uniqToken('ibxpos');
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await openForm(page, 'Capture');
  const form = await section(page, 'Capture to inbox');
  await fillItemForm(form, { title, body: bodyToken });
  await form.getByRole('button', { name: 'Capture to inbox' }).click();
  await expect(page.getByText('Captured to your inbox.')).toBeVisible();
  await page.reload();
  await expect(page.getByText(title).first()).toBeVisible();
  await expect(page.getByText(bodyToken).first()).toBeVisible();
  await page.getByLabel('Convert to').selectOption('task');
  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.getByText(new RegExp(`Converted “${esc(title)}” to a task`))).toBeVisible();
  await page.goto('/tasks');
  await expect(page.getByText(title).first()).toBeVisible();
});

test('TC-INBOX-N1 negative: capture with empty title saves nothing to the inbox', async ({ authed, page }) => {
  const token = uniqToken('ibxneg');
  const creates = watchCreatePosts(page, authed.wsId, 'inbox');
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
  await openForm(page, 'Capture');
  const form = await section(page, 'Capture to inbox');
  await form.getByLabel('Body', { exact: true }).fill(token);
  const title = form.getByLabel('Title', { exact: true });
  await armInvalidWatcher(title);
  await form.getByRole('button', { name: 'Capture to inbox' }).click();
  await expectFieldRejected(title, 'inbox capture with an empty title');
  await expectNoSuccessfulCreate(page, creates, 'inbox');
  await expect(page.getByText('Captured to your inbox.')).toHaveCount(0);
  await expect(form).toBeVisible();
  const inbox = await listItems(authed.wsId, 'inbox');
  expect(inbox.some((i) => `${i.title} ${i.body}`.includes(token)), 'no inbox item may contain the token').toBe(false);
});

test('TC-TASK-P1 positive: UI task appears after reload and keyboard move persists', async ({ authed, page }) => {
  const title = uniq('Task positive');
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await openForm(page, 'New task');
  const form = await section(page, 'New task');
  await fillItemForm(form, { title });
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
  await page.reload();
  const card = page.getByLabel(new RegExp(`^${esc(title)}\\. To do\\.`));
  await expect(card).toBeVisible();
  await card.focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => {
    const items = await listItems(authed.wsId, 'tasks');
    return items.find((t) => t.title === title)?.status;
  }, { timeout: 15_000 }).toBe('in_progress');
  await page.reload();
  if ((page.viewportSize()?.width ?? 9999) < 768) {
    await page.getByLabel('Column', { exact: true }).selectOption('in_progress');
  }
  await expect(page.getByLabel(new RegExp(`^${esc(title)}\\. In progress\\.`))).toBeVisible();
});

test('TC-TASK-N1 negative: task with empty title is not created', async ({ authed, page }) => {
  const token = uniqToken('taskneg');
  const creates = watchCreatePosts(page, authed.wsId, 'tasks');
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await openForm(page, 'New task');
  const form = await section(page, 'New task');
  await form.getByLabel('Body', { exact: true }).fill(token);
  const title = form.getByLabel('Title', { exact: true });
  await armInvalidWatcher(title);
  await form.getByRole('button', { name: 'Create task' }).click();
  await expectFieldRejected(title, 'task with an empty title');
  await expectNoSuccessfulCreate(page, creates, 'tasks');
  await expect(page.locator('p[role="status"]', { hasText: token })).toHaveCount(0);
  await expect(form).toBeVisible();
  const tasks = await listItems(authed.wsId, 'tasks');
  expect(tasks.some((t) => `${t.title} ${t.body}`.includes(token)), 'no task may contain the body token').toBe(false);
});

test('TC-TASK-N2 negative API protocol: unknown field on task create is rejected with 422', async ({ authed }) => {
  const title = uniq('Bogus field task');
  const res = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title, bogusField: 1 });
  expect(res.status, JSON.stringify(res.body)?.slice(0, 200)).toBe(422);
  const tasks = await listItems(authed.wsId, 'tasks');
  expect(tasks.some((t) => t.title === title)).toBe(false);
});

test('TC-TASK-N3 negative API protocol: repeating an Idempotency-Key replays without a duplicate', async ({ authed }) => {
  const title = uniq('Idempotent task');
  const token = await accessToken();
  const key = crypto.randomUUID();
  const post = async () => {
    const res = await fetch(`${BASE_URL}/api/v1/workspaces/${authed.wsId}/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'Idempotency-Key': key,
      },
      body: JSON.stringify({ title }),
    });
    return { status: res.status, replayed: res.headers.get('idempotency-replayed'), body: await res.json() };
  };
  const first = await post();
  expect(first.status).toBe(201);
  expect(first.replayed).not.toBe('true');
  const second = await post();
  expect(second.status).toBe(200);
  expect(second.replayed).toBe('true');
  expect(second.body.id).toBe(first.body.id);
  const tasks = await listItems(authed.wsId, 'tasks');
  expect(tasks.filter((t) => t.title === title)).toHaveLength(1);
});

test('TC-PROJ-P1 positive: project linked task moves progress from 0% to 100%', async ({ authed, page }) => {
  const projectTitle = uniq('Project positive');
  const taskTitle = uniq('Project task');
  await createProject(page, projectTitle, 'active');
  await createTask(page, taskTitle, { projectLabel: projectTitle });
  await page.goto('/projects');
  await page.getByRole('button', { name: projectTitle }).click();
  const detail = await section(page, 'Project details');
  await expect(detail.getByText(/Progress: 0% \(0\/1 tasks done\)/)).toBeVisible();
  await detail.getByLabel(new RegExp(`Complete ${esc(taskTitle)}`)).click();
  await expect(detail.getByText(/Progress: 100% \(1\/1 tasks done\)/)).toBeVisible();
});

test('TC-PROJ-N1 negative: project with empty title saves nothing', async ({ authed, page }) => {
  const token = uniqToken('projneg');
  const creates = watchCreatePosts(page, authed.wsId, 'projects');
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await openForm(page, 'New project');
  const form = await section(page, 'New project');
  await form.getByLabel('Body', { exact: true }).fill(token);
  const title = form.getByLabel('Title', { exact: true });
  await armInvalidWatcher(title);
  await form.getByRole('button', { name: 'Create project' }).click();
  await expectFieldRejected(title, 'project with an empty title');
  await expectNoSuccessfulCreate(page, creates, 'projects');
  await expect(page.locator('p[role="status"]', { hasText: token })).toHaveCount(0);
  await expect(form).toBeVisible();
  const projects = await listItems(authed.wsId, 'projects');
  expect(projects.some((p) => `${p.title} ${p.body}`.includes(token)), 'no project may contain the body token').toBe(false);
});

test('TC-NOTE-P1 positive: note body saves, link to project shows backlink and reload keeps body', async ({ authed, page }) => {
  const projectTitle = uniq('Note link project');
  const noteTitle = uniq('Linked note');
  const bodyToken = uniqToken('notepos');
  await createProject(page, projectTitle);
  await createNote(page, noteTitle, `body ${bodyToken}`);
  const noteDetail = await section(page, 'Note details');
  await noteDetail.getByLabel('Link to item').selectOption({ label: `${projectTitle} (project)` });
  await noteDetail.locator('button[type="submit"]', { hasText: 'Add link' }).click();
  await expect(noteDetail.getByText('Link added.')).toBeVisible();
  await page.goto('/projects');
  await page.getByRole('button', { name: projectTitle }).click();
  const projectDetail = await section(page, 'Project details');
  await expect(projectDetail.getByText(/Backlinks/)).toBeVisible();
  await expect(projectDetail.getByText(noteTitle).first()).toBeVisible();
  await page.goto('/notes');
  await page.reload();
  await page.getByRole('button', { name: noteTitle, exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Note body' });
  await editor.waitFor({ state: 'visible', timeout: 30_000 });
  await expect(editor).toContainText(bodyToken);
});

test('TC-NOTE-N1 negative API: stale note version is rejected without overwriting', async ({ authed }) => {
  const origTitle = uniq('Original note');
  const origBody = `original body ${uniqToken('orig')}`;
  const created = await createViaApi(authed.wsId, 'notes', { title: origTitle, body: origBody });
  const current = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/notes/${created.id}`);
  expect(current.status).toBe(200);
  const version = current.body.version as number;
  const stale = await apiRequest('PATCH', `/api/v1/workspaces/${authed.wsId}/notes/${created.id}`, {
    title: 'Stale overwrite',
    version: version - 1,
  });
  expect(stale.status).toBe(409);
  expect(stale.body?.error?.code).toBe('version_conflict');
  const after = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/notes/${created.id}`);
  expect(after.status).toBe(200);
  expect(after.body.title).toBe(origTitle);
  expect(after.body.body).toBe(origBody);
});

test('TC-NOTE-N2 negative: script tag in a note title renders as text and never runs', async ({ authed, page }) => {
  const token = uniqToken('xssprobe');
  const title = `<script>window.__akashiXss=1</script> ${token}`;
  await createViaApi(authed.wsId, 'notes', { title, body: `body ${token}` });
  await page.goto('/notes');
  expect(await page.evaluate(() => (window as any).__akashiXss)).toBeUndefined();
  await expect(page.locator('script', { hasText: token })).toHaveCount(0);
  await expect(page.locator('body')).toContainText(token);
});

test('TC-CAL-P1 positive: event, dated task and project appear on calendar API and month shows a holiday', async ({ authed, page }) => {
  const today = todayInTz();
  const to = addDaysISO(today, 2);
  const eventTitle = uniq('Timed calendar event');
  const taskTitle = uniq('Calendar due task');
  const projectTitle = uniq('Calendar project');
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New event' }).click();
  const dialog = page.getByRole('dialog', { name: 'New event' });
  await dialog.getByLabel('Title').fill(eventTitle);
  await dialog.getByLabel('Starts').fill(`${today}T09:00`);
  await dialog.getByLabel('Ends').fill(`${today}T10:00`);
  await dialog.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByText('Event created.')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(esc(eventTitle)) }).first()).toBeVisible();
  const task = await createViaApi(authed.wsId, 'tasks', { title: taskTitle, status: 'todo', dueDate: today });
  const project = await createViaApi(authed.wsId, 'projects', { title: projectTitle, status: 'active', startDate: today, dueDate: to });
  const events = await listItems(authed.wsId, 'events');
  const event = events.find((e) => e.title === eventTitle);
  expect(event, 'event created via UI').toBeTruthy();
  const calendar = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/calendar?from=${today}&to=${to}`);
  expect(calendar.status, JSON.stringify(calendar.body)?.slice(0, 200)).toBe(200);
  const entries = (calendar.body?.entries ?? []) as any[];
  const ids = entries.map((e) => e.itemId);
  expect(ids, 'calendar includes the UI event').toContain(event.id);
  expect(ids, 'calendar includes the dated task').toContain(task.id);
  expect(ids, 'calendar includes the dated project').toContain(project.id);

  await page.getByRole('button', { name: 'Month', exact: true }).click();
  const [ty, tm] = today.split('-').map(Number);
  const monthDiff = (2026 - ty) * 12 + (12 - tm);
  for (let i = 0; i < monthDiff; i++) await page.locator('.fc-next-button').click();
  for (let i = 0; i < -monthDiff; i++) await page.locator('.fc-prev-button').click();
  await expect(page.getByRole('button', { name: /Christmas Day/ }).first()).toBeVisible();
});

test('TC-CAL-N1 negative: event ending before it starts shows an error and saves nothing', async ({ authed, page }) => {
  const today = todayInTz();
  const title = uniq('Backwards event');
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'New event' }).click();
  const dialog = page.getByRole('dialog', { name: 'New event' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('Starts').fill(`${today}T10:00`);
  await dialog.getByLabel('Ends').fill(`${today}T09:00`);
  await dialog.getByRole('button', { name: 'Create event' }).click();
  await expect(dialog.getByRole('alert')).toContainText('End must be at or after the start.');
  await expect(page.getByText('Event created.')).toHaveCount(0);
  const events = await listItems(authed.wsId, 'events');
  expect(events.some((e) => e.title === title)).toBe(false);
});

test('TC-CAL-N2 negative API: impossible due date 2026-02-30 is rejected with 422', async ({ authed }) => {
  const title = uniq('Bad due date task');
  const res = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title, dueDate: '2026-02-30' });
  expect(res.status, JSON.stringify(res.body)?.slice(0, 200)).toBe(422);
  const tasks = await listItems(authed.wsId, 'tasks');
  expect(tasks.some((t) => t.title === title)).toBe(false);
});

test('TC-JOUR-P1 positive: today journal entry saves and reopens with the body', async ({ authed, page }) => {
  const today = todayInTz();
  const title = uniq('Journal positive');
  const body = `Walked and wrote ${uniqToken('jourpos')}`;
  await page.goto('/journal');
  await expect(page.getByRole('heading', { name: 'Journal', exact: true })).toBeVisible();
  await openForm(page, 'New entry');
  const form = await section(page, 'New journal entry');
  await form.getByLabel('Title (optional)').fill(title);
  await form.getByLabel('Entry', { exact: true }).fill(body);
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Journal entry for ${today} saved`))).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: title }).click();
  const detail = await section(page, 'Journal entry details');
  await expect(detail.getByLabel('Entry', { exact: true })).toHaveValue(body);
});

test('TC-JOUR-N1 negative: a second journal entry for the same date is rejected', async ({ authed, page }) => {
  const today = todayInTz();
  const title1 = uniq('Journal first');
  const body1 = `First entry ${uniqToken('jourdup1')}`;
  const title2 = uniq('Journal second');
  const body2 = `Second entry ${uniqToken('jourdup2')}`;
  await page.goto('/journal');
  await expect(page.getByRole('heading', { name: 'Journal', exact: true })).toBeVisible();
  await openForm(page, 'New entry');
  const form1 = await section(page, 'New journal entry');
  await form1.getByLabel('Title (optional)').fill(title1);
  await form1.getByLabel('Entry', { exact: true }).fill(body1);
  await form1.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Journal entry for ${today} saved`))).toBeVisible();
  await openForm(page, 'New entry');
  const form2 = await section(page, 'New journal entry');
  await form2.getByLabel('Title (optional)').fill(title2);
  await form2.getByLabel('Entry', { exact: true }).fill(body2);
  await form2.getByRole('button', { name: 'Save entry' }).click();
  await expect(
    page.locator('[role="status"], [role="alert"]').filter({ hasText: /already exists/i }).first(),
    'second save for the same date must show an already-exists error',
  ).toBeVisible();
  const journal = await listItems(authed.wsId, 'journal');
  const todayEntries = journal.filter((i) => i.startDate === today);
  expect(todayEntries, `exactly one journal entry for ${today}; got ${JSON.stringify(todayEntries).slice(0, 400)}`).toHaveLength(1);
  expect(todayEntries[0].title).toBe(title1);
  expect(todayEntries[0].body).toBe(body1);
  expect(journal.some((i) => i.title === title2), 'second entry must not be saved').toBe(false);
  expect(journal.some((i) => i.body === body2), 'second entry body must not be saved').toBe(false);
});

test('TC-BOOK-P1 positive: bookmark saves, reloads and is visible', async ({ authed, page }) => {
  const title = uniq('Bookmark positive');
  const token = uniqToken('bookpos');
  await page.goto('/library/bookmarks');
  await expect(page.getByRole('heading', { name: 'Bookmarks', exact: true })).toBeVisible();
  await openForm(page, 'New bookmark');
  const form = await section(page, 'New bookmark');
  await fillItemForm(form, { title, body: 'worth reading' });
  await form.getByLabel('URL').fill(`https://example.com/${token}`);
  await form.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(page.getByText(new RegExp(`Bookmark “${esc(title)}” saved`))).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(esc(title)) }).first()).toBeVisible();
});

test('TC-BOOK-N1 negative: javascript URL is rejected and no bookmark is saved', async ({ authed, page }) => {
  const title = uniq('Unsafe bookmark');
  await page.goto('/library/bookmarks');
  await expect(page.getByRole('heading', { name: 'Bookmarks', exact: true })).toBeVisible();
  await openForm(page, 'New bookmark');
  const form = await section(page, 'New bookmark');
  await fillItemForm(form, { title });
  await form.getByLabel('URL').fill('javascript:alert(1)');
  await form.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Only http:// and https:// links can be saved.' }).first()).toBeVisible();
  const bookmarks = await listItems(authed.wsId, 'bookmarks');
  expect(bookmarks.some((b) => b.title === title)).toBe(false);
});

test('TC-DOC-P1 positive: document upload checksum, download content and reload', async ({ authed, page }) => {
  const token = uniqToken('docpos');
  const content = Buffer.from(`synthetic document ${token}\n`);
  const expectedSha = createHash('sha256').update(content).digest('hex');
  const title = uniq('Positive doc');
  await page.goto('/library/documents');
  await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
  await page.getByLabel('File').setInputFiles({ name: 'positive.txt', mimeType: 'text/plain', buffer: content });
  await page.getByLabel('Title (optional)').fill(title);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText(new RegExp(`Uploaded “${esc(title)}”`))).toBeVisible({ timeout: 30_000 });
  const detail = await section(page, 'Document details');
  await expect(detail.locator('dd').last()).toHaveText(expectedSha);
  const downloadPromise = page.waitForEvent('download');
  await detail.getByRole('button', { name: `Download ${title}` }).click();
  const download = await downloadPromise;
  const dlPath = await download.path();
  expect(readFileSync(dlPath!, 'utf8')).toContain(token);
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(esc(title)) }).first()).toBeVisible();
});

test('TC-DOC-N1 negative: disallowed file type is rejected and no document is created', async ({ authed, page }) => {
  const title = uniq('Evil doc');
  await page.goto('/library/documents');
  await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
  await page.getByLabel('File').setInputFiles({ name: 'evil.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
  await page.getByLabel('Title (optional)').fill(title);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /file type is not allowed/i }).first()).toBeVisible();
  await expect(page.locator('p[role="status"]', { hasText: title })).toHaveCount(0);
  const docs = await listItems(authed.wsId, 'documents');
  expect(docs.some((d) => d.title === title)).toBe(false);
});

test('TC-DOC-N2 negative: file over 25 MiB is rejected and no document is created', async ({ authed, page }) => {
  const title = uniq('Too big doc');
  await page.goto('/library/documents');
  await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
  await page.getByLabel('File').setInputFiles({
    name: 'big.txt',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(25 * 1024 * 1024 + 1, 0x61),
  });
  await page.getByLabel('Title (optional)').fill(title);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /too large \(25 MiB maximum\)/i }).first()).toBeVisible();
  await expect(page.locator('p[role="status"]', { hasText: title })).toHaveCount(0);
  const docs = await listItems(authed.wsId, 'documents');
  expect(docs.some((d) => d.title === title)).toBe(false);
});

test('TC-DEC-P1 positive: decision records alternatives, rationale and outcome after reload', async ({ authed, page }) => {
  const title = uniq('Decision positive');
  const token = uniqToken('decpos');
  const outcome = `Outcome ${token}`;
  await page.goto('/decisions');
  await expect(page.getByRole('heading', { name: 'Decisions', exact: true })).toBeVisible();
  await openForm(page, 'New decision');
  const form = await section(page, 'New decision');
  await fillItemForm(form, { title, body: `context ${token}` });
  await form.getByLabel(/Alternatives considered/).fill('Singapore\nFrankfurt');
  await form.getByLabel('Rationale').fill(`closest to users ${token}`);
  await form.getByLabel('Outcome').fill(outcome);
  await form.getByRole('button', { name: 'Record decision' }).click();
  await expect(page.getByText(new RegExp(`Decision “${esc(title)}” recorded`))).toBeVisible();
  const detail = await section(page, 'Decision details');
  await expect(detail.locator('dd', { hasText: token }).first()).toBeVisible();
  await expect(detail.getByText(outcome).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(esc(title)) }).first()).toBeVisible();
});

test('TC-DEC-N1 negative: decision with empty title saves nothing', async ({ authed, page }) => {
  const token = uniqToken('decneg');
  const creates = watchCreatePosts(page, authed.wsId, 'decisions');
  await page.goto('/decisions');
  await expect(page.getByRole('heading', { name: 'Decisions', exact: true })).toBeVisible();
  await openForm(page, 'New decision');
  const form = await section(page, 'New decision');
  await fillItemForm(form, { body: `context ${token}` });
  await form.getByLabel(/Alternatives considered/).fill('A');
  await form.getByLabel('Rationale').fill('because');
  const title = form.getByLabel('Title', { exact: true });
  await armInvalidWatcher(title);
  await form.getByRole('button', { name: 'Record decision' }).click();
  await expectFieldRejected(title, 'decision with an empty title');
  await expectNoSuccessfulCreate(page, creates, 'decisions');
  await expect(page.getByText(/Decision “.*” recorded/)).toHaveCount(0);
  await expect(form).toBeVisible();
  const decisions = await listItems(authed.wsId, 'decisions');
  expect(decisions.some((d) => `${d.title} ${d.body}`.includes(token)), 'no decision may contain the context token').toBe(false);
});

test('TC-HAB-P1 positive: habit done today shows streak 1 and persists after reload', async ({ authed, page }) => {
  const title = uniq('Habit positive');
  const today = todayInTz();
  await page.goto('/habits');
  await expect(page.getByRole('heading', { name: 'Habits', exact: true })).toBeVisible();
  await openForm(page, 'New habit');
  const form = await section(page, 'New habit');
  await fillItemForm(form, { title });
  await form.getByRole('button', { name: 'Create habit' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
  const detail = await section(page, 'Habit details');
  await detail.getByRole('button', { name: `${today}, not logged. Activate to mark done.` }).click();
  await expect(detail.getByRole('button', { name: `${today}, done. Activate to mark skip.` })).toBeVisible();
  await expect(detail.getByText(/Current streak:/)).toContainText('1');
  await page.reload();
  await page.getByRole('button', { name: title }).click();
  const detail2 = await section(page, 'Habit details');
  await expect(detail2.getByRole('button', { name: `${today}, done. Activate to mark skip.` })).toBeVisible();
});

test('TC-HAB-N1 negative: habit with empty title saves nothing', async ({ authed, page }) => {
  const token = uniqToken('habneg');
  const creates = watchCreatePosts(page, authed.wsId, 'habits');
  await page.goto('/habits');
  await expect(page.getByRole('heading', { name: 'Habits', exact: true })).toBeVisible();
  await openForm(page, 'New habit');
  const form = await section(page, 'New habit');
  await form.getByLabel('Body', { exact: true }).fill(token);
  const title = form.getByLabel('Title', { exact: true });
  await armInvalidWatcher(title);
  await form.getByRole('button', { name: 'Create habit' }).click();
  await expectFieldRejected(title, 'habit with an empty title');
  await expectNoSuccessfulCreate(page, creates, 'habits');
  await expect(page.locator('p[role="status"]', { hasText: token })).toHaveCount(0);
  await expect(form).toBeVisible();
  const habits = await listItems(authed.wsId, 'habits');
  expect(habits.some((h) => `${h.title} ${h.body}`.includes(token)), 'no habit may contain the body token').toBe(false);
});

test('TC-GOAL-P1 positive: goal milestone completes and survives reload', async ({ authed, page }) => {
  const goalTitle = uniq('Goal positive');
  const msTitle = uniq('Goal milestone');
  await page.goto('/goals');
  await expect(page.getByRole('heading', { name: 'Goals', exact: true })).toBeVisible();
  await openForm(page, 'New goal');
  const form = await section(page, 'New goal');
  await fillItemForm(form, { title: goalTitle });
  await form.getByLabel('Progress (%)').fill('20');
  await form.getByRole('button', { name: 'Create goal' }).click();
  await expect(page.locator('p[role="status"]', { hasText: goalTitle }).first()).toBeVisible();
  const detail = await section(page, 'Goal details');
  await detail.getByLabel('New milestone').fill(msTitle);
  await detail.getByRole('button', { name: 'Add milestone' }).click();
  await expect(detail.getByText(msTitle)).toBeVisible();
  await detail.getByLabel(new RegExp(`Complete milestone ${esc(msTitle)}`)).click();
  await expect(detail.getByText(/1 of 1 milestones done/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: goalTitle }).click();
  const detail2 = await section(page, 'Goal details');
  await expect(detail2.getByLabel(new RegExp(`Reopen milestone ${esc(msTitle)}`))).toBeChecked();
});

test('TC-GOAL-N1 negative: progress 150 is rejected and no goal is saved', async ({ authed, page }) => {
  const title = uniq('Overprogress goal');
  const creates = watchCreatePosts(page, authed.wsId, 'goals');
  await page.goto('/goals');
  await expect(page.getByRole('heading', { name: 'Goals', exact: true })).toBeVisible();
  await openForm(page, 'New goal');
  const form = await section(page, 'New goal');
  await fillItemForm(form, { title });
  const progress = form.getByLabel('Progress (%)');
  await progress.fill('150');
  await armInvalidWatcher(progress);
  await form.getByRole('button', { name: 'Create goal' }).click();
  await expectFieldRejected(progress, 'goal progress 150', () =>
    form.getByRole('alert').first().isVisible().catch(() => false),
  );
  await expectNoSuccessfulCreate(page, creates, 'goals');
  await expect(page.locator('p[role="status"]', { hasText: title })).toHaveCount(0);
  const goals = await listItems(authed.wsId, 'goals');
  expect(goals.some((g) => g.title === title), 'no goal with progress 150 may be saved').toBe(false);
});

test('TC-EXP-P1 positive: expense saves exact amount and appears in summaries after reload', async ({ authed, page }) => {
  const title = uniq('Expense positive');
  await page.goto('/expenses');
  await expect(page.getByRole('heading', { name: 'Expenses', exact: true })).toBeVisible();
  await openForm(page, 'New entry');
  const form = await section(page, 'New expense or income');
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByLabel('Category').fill('Food');
  await form.getByLabel('Amount').fill('12.50');
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Saved expense “${esc(title)}”`))).toBeVisible();
  await page.reload();
  await expect(page.getByText(title).first()).toBeVisible();
  const summaries = await section(page, 'Summaries by currency');
  await expect(summaries).toContainText('12.50 PHP');
});

test('TC-EXP-N1 negative: negative and non-numeric expense amounts save nothing', async ({ authed, page }) => {
  const title1 = uniq('Negative expense');
  const title2 = uniq('Text expense');
  await page.goto('/expenses');
  await expect(page.getByRole('heading', { name: 'Expenses', exact: true })).toBeVisible();
  await openForm(page, 'New entry');
  const form = await section(page, 'New expense or income');
  await form.getByLabel('Title', { exact: true }).fill(title1);
  await form.getByLabel('Category').fill('Food');
  await form.getByLabel('Amount').fill('-5');
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(form.getByRole('alert').filter({ hasText: /positive amount/i }).first()).toBeVisible();
  await expect(page.getByText(/Saved (expense|income)/)).toHaveCount(0);
  await form.getByLabel('Title', { exact: true }).fill(title2);
  await form.getByLabel('Amount').fill('abc');
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(form.getByRole('alert').filter({ hasText: /plain number/i }).first()).toBeVisible();
  await expect(page.getByText(/Saved (expense|income)/)).toHaveCount(0);
  const expenses = await listItems(authed.wsId, 'expenses');
  expect(expenses.some((e) => e.title === title1), 'negative expense must not be saved').toBe(false);
  expect(expenses.some((e) => e.title === title2), 'non-numeric expense must not be saved').toBe(false);
});

test('TC-EXP-N2 negative API protocol: negative expense amountMinor is rejected with 422', async ({ authed }) => {
  const title = uniq('Negative API expense');
  const res = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/expenses`, {
    title,
    amountMinor: -500,
    currency: 'PHP',
    data: { kind: 'expense', category: 'Food' },
  });
  const expenses = await listItems(authed.wsId, 'expenses');
  const persisted = expenses.filter((e) => e.title === title);
  expect.soft(res.status, `negative expense should be rejected with 422; got ${res.status} ${JSON.stringify(res.body)?.slice(0, 200)}`).toBe(422);
  expect.soft(persisted, `negative expense was persisted: ${JSON.stringify(persisted).slice(0, 200)}`).toEqual([]);
});

test('TC-LEARN-P1 positive: learning item records a session and shows minutes after reload', async ({ authed, page }) => {
  const title = uniq('Learning positive');
  const sessionTitle = uniq('Learning session');
  await page.goto('/learning');
  await expect(page.getByRole('heading', { name: 'Learning', exact: true })).toBeVisible();
  await openForm(page, 'New learning item');
  const form = await section(page, 'New learning item');
  await fillItemForm(form, { title });
  await form.getByLabel('Progress (%)').fill('10');
  await form.getByRole('button', { name: 'Create item' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
  const detail = await section(page, 'Learning details');
  await detail.getByLabel('Session title').fill(sessionTitle);
  await detail.getByLabel('Minutes').fill('25');
  await detail.getByRole('button', { name: 'Record session' }).click();
  await expect(detail.getByText(/25 minutes studied/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: title }).click();
  const detail2 = await section(page, 'Learning details');
  await expect(detail2.getByText(sessionTitle)).toBeVisible();
});

test('TC-LEARN-N1 negative: learning item with empty title saves nothing', async ({ authed, page }) => {
  const token = uniqToken('learnneg');
  const creates = watchCreatePosts(page, authed.wsId, 'learning');
  await page.goto('/learning');
  await expect(page.getByRole('heading', { name: 'Learning', exact: true })).toBeVisible();
  await openForm(page, 'New learning item');
  const form = await section(page, 'New learning item');
  await form.getByLabel('Body', { exact: true }).fill(token);
  const title = form.getByLabel('Title', { exact: true });
  await armInvalidWatcher(title);
  await form.getByRole('button', { name: 'Create item' }).click();
  await expectFieldRejected(title, 'learning item with an empty title');
  await expectNoSuccessfulCreate(page, creates, 'learning');
  await expect(page.locator('p[role="status"]', { hasText: token })).toHaveCount(0);
  await expect(form).toBeVisible();
  const learning = await listItems(authed.wsId, 'learning');
  expect(learning.some((l) => `${l.title} ${l.body}`.includes(token)), 'no learning item may contain the body token').toBe(false);
});

test('TC-SEARCH-P1 positive: search finds a task and type filter excludes it for notes', async ({ authed, page }) => {
  const token = uniqToken('srchpos');
  const title = `Find ${token} task`;
  await createTask(page, title, { body: `body ${token}` });
  await page.goto('/search');
  await page.getByLabel('Query').fill(token);
  await expect(page.getByRole('button', { name: new RegExp(token) }).first()).toBeVisible();
  await page.getByLabel('Type').selectOption('note');
  await expect(page.getByText(new RegExp(`No results for “${esc(token)}”`))).toBeVisible();
  await page.reload();
  await page.getByLabel('Query').fill(token);
  await expect(page.getByRole('button', { name: new RegExp(token) }).first()).toBeVisible();
});

test('TC-SEARCH-N1 negative: deleted task never appears in UI or API search', async ({ authed, page }) => {
  const token = uniqToken('srchdel');
  const title = `Deleted ${token}`;
  const created = await createViaApi(authed.wsId, 'tasks', { title, status: 'todo' });
  const deleted = await apiRequest('DELETE', `/api/v1/workspaces/${authed.wsId}/tasks/${created.id}?version=${created.version}`);
  expect(deleted.status, JSON.stringify(deleted.body)?.slice(0, 200)).toBe(200);
  await page.goto('/search');
  await page.getByLabel('Query').fill(token);
  await expect(page.getByText(new RegExp(`No results for “${esc(token)}”`))).toBeVisible();
  const api = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/search?q=${token}`);
  expect(api.status).toBe(200);
  const results = (api.body?.results ?? []) as any[];
  expect(results.some((r) => r.item?.id === created.id), 'deleted task must not be in API search results').toBe(false);
});

test('TC-SET-P1 positive: settings creates a workspace and saves light theme', async ({ authed, page }) => {
  const wsName = uniq('Positivity WS');
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByLabel('New workspace name').fill(wsName);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText(new RegExp(`Workspace “${esc(wsName)}” created`))).toBeVisible();
  await page.getByLabel('Light', { exact: true }).check().catch(async () => {
    await page.locator('label', { hasText: 'Light' }).first().click();
  });
  await expect(page.getByText(/Theme saved: light/)).toBeVisible();
  await page.reload();
  const wsSection = await section(page, 'Workspaces');
  await expect(wsSection.getByText(wsName)).toBeVisible();
});

test('TC-SET-N1 negative API: theme neon is rejected with 422 and theme stays unchanged', async ({ authed }) => {
  const before = await apiRequest('GET', '/api/v1/me');
  expect(before.status).toBe(200);
  const themeBefore = before.body?.settings?.theme;
  expect(typeof themeBefore).toBe('string');
  const bad = await apiRequest('PATCH', '/api/v1/me', { theme: 'neon' });
  expect(bad.status, JSON.stringify(bad.body)?.slice(0, 200)).toBe(422);
  const after = await apiRequest('GET', '/api/v1/me');
  expect(after.status).toBe(200);
  expect(after.body?.settings?.theme).toBe(themeBefore);
});

test('TC-OFF-P1 positive: offline task queues with pending sync and replays exactly once', async ({ authed, page }) => {
  const title = uniq('Offline positive task');
  await page.goto('/settings/offline');
  await expect(page.getByRole('heading', { name: 'Offline', exact: true })).toBeVisible();
  await page.getByLabel(new RegExp(`Enable offline caching for ${esc(authed.wsName)}`)).click();
  await expect(page.getByLabel(new RegExp(`Enable offline caching for ${esc(authed.wsName)}`))).toBeChecked();
  await page.goto('/tasks');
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
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(title).first()).toBeVisible({ timeout: 20_000 });
  await page.context().setOffline(false);
  await page.getByRole('button', { name: /Sync now/ }).first().click();
  await expect.poll(async () => {
    const items = await listItems(authed.wsId, 'tasks');
    return items.filter((t) => t.title === title).length;
  }, { timeout: 30_000 }).toBe(1);
});

test('TC-OFF-N1 negative API protocol: identical sync mutation sent twice applies once and replays', async ({ authed }) => {
  const title = uniq('Replayed sync task');
  const mutation = {
    mutationId: crypto.randomUUID(),
    op: 'create',
    type: 'task',
    id: crypto.randomUUID(),
    baseVersion: 0,
    patch: { title },
  };
  const first = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/sync/mutations`, { mutations: [mutation] });
  expect(first.status).toBe(200);
  expect(first.body?.results?.[0]?.status).toBe('applied');
  const second = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/sync/mutations`, { mutations: [mutation] });
  expect(second.status).toBe(200);
  expect(second.body?.results?.[0]?.status).toBe('replayed');
  const tasks = await listItems(authed.wsId, 'tasks');
  expect(tasks.filter((t) => t.title === title)).toHaveLength(1);
});

test('TC-ACCESS-P1 positive: API can read its own task with a matching title', async ({ authed }) => {
  const secret = uniqToken('accesspos');
  const title = `Own task ${secret}`;
  const task = await createViaApi(authed.wsId, 'tasks', { title, status: 'todo' });
  const res = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/tasks/${task.id}`);
  expect(res.status).toBe(200);
  expect(res.body.title).toBe(title);
  expect(res.body.error).toBeUndefined();
});

test('TC-ACCESS-N1 negative: unauthenticated task read is 401 and leaks nothing', async ({ authed }) => {
  const secret = uniqToken('accessanon');
  const title = `Private task ${secret}`;
  const task = await createViaApi(authed.wsId, 'tasks', { title, status: 'todo' });
  const res = await rawFetch(`/api/v1/workspaces/${authed.wsId}/tasks/${task.id}`);
  expect(res.status).toBe(401);
  expect(res.text).not.toContain(secret);
  expect(res.text).not.toContain(title);
});

test('TC-ACCESS-N2 negative: cross-workspace PATCH is 404, leaks nothing and leaves the task unchanged', async ({ authed }) => {
  const secret = uniqToken('accesscross');
  const title = `Cross guarded ${secret}`;
  const other = await createWorkspaceViaApi(uniq('Other access WS'));
  const task = await createViaApi(authed.wsId, 'tasks', { title, status: 'todo' });
  const token = await accessToken();
  const res = await rawFetch(`/api/v1/workspaces/${other.id}/tasks/${task.id}`, {
    method: 'PATCH',
    token,
    body: { title: 'evil', version: 1 },
  });
  expect(res.status).toBe(404);
  expect(res.text).not.toContain(secret);
  expect(res.text).not.toContain(title);
  const after = await apiRequest('GET', `/api/v1/workspaces/${authed.wsId}/tasks/${task.id}`);
  expect(after.status).toBe(200);
  expect(after.body.title).toBe(title);
});

test('TC-EXPORT-P1 positive: export zip imports into another workspace with note and task', async ({ authed, page }) => {
  const noteTitle = uniq('Export note');
  const taskTitle = uniq('Export task');
  await createViaApi(authed.wsId, 'notes', { title: noteTitle, body: 'export body' });
  await createViaApi(authed.wsId, 'tasks', { title: taskTitle, status: 'todo' });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  const exportPromise = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Export workspace' }).click();
  const download = await exportPromise;
  const zipPath = await download.path();
  const zip = readFileSync(zipPath!);
  expect(zip.subarray(0, 2).toString()).toBe('PK');
  const ws2 = await apiRequest('POST', '/api/v1/workspaces', {
    name: uniq('Import WS'),
    kind: 'personal',
    timezone: 'Asia/Manila',
    currency: 'PHP',
  });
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
});

test('TC-EXPORT-N1 negative API: invalid import zip is 422 and writes no notes', async ({ authed }) => {
  const before = (await listItems(authed.wsId, 'notes')).length;
  const token = await accessToken();
  const form = new FormData();
  form.append('file', new Blob([Buffer.from('not a zip at all')], { type: 'application/zip' }), 'bad.zip');
  const res = await fetch(`${BASE_URL}/api/v1/workspaces/${authed.wsId}/imports`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const text = await res.text();
  expect(res.status, text.slice(0, 200)).toBe(422);
  const after = await listItems(authed.wsId, 'notes');
  expect(after.length).toBe(before);
});
