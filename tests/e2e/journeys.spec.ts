import { expect, test, loginToWorkspace, todayInTz, addDaysISO, uniq, uniqToken } from './helpers';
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

async function openForm(page: Page, buttonName: string): Promise<void> {
  await page.getByRole('button', { name: buttonName, exact: true }).first().click();
}

async function fillItemForm(scope: any, opts: { title?: string; body?: string; dueDate?: string; startDate?: string; tags?: string; status?: string; projectLabel?: string }) {
  if (opts.title !== undefined) await scope.getByLabel('Title', { exact: true }).fill(opts.title);
  if (opts.body !== undefined) await scope.getByLabel('Body', { exact: true }).fill(opts.body);
  if (opts.status !== undefined) await scope.getByLabel('Status', { exact: true }).selectOption(opts.status);
  if (opts.dueDate !== undefined) await scope.getByLabel('Due date').fill(opts.dueDate);
  if (opts.startDate !== undefined) await scope.getByLabel('Start date').fill(opts.startDate);
  if (opts.tags !== undefined) await scope.getByLabel('Tags (comma separated)').fill(opts.tags);
  if (opts.projectLabel !== undefined) await scope.getByLabel('Project').selectOption({ label: opts.projectLabel });
}

async function createTask(page: Page, title: string, opts: { body?: string; dueDate?: string; tags?: string; projectLabel?: string; recurrence?: string } = {}) {
  await page.goto('/tasks');
  await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible();
  await openForm(page, 'New task');
  const form = await section(page, 'New task');
  await fillItemForm(form, { title, body: opts.body, dueDate: opts.dueDate, tags: opts.tags, projectLabel: opts.projectLabel });
  if (opts.recurrence) await form.getByLabel('Recurrence').selectOption(opts.recurrence);
  await form.getByRole('button', { name: 'Create task' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
}

async function createNote(page: Page, title: string, bodyText?: string) {
  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible();
  await openForm(page, 'New note');
  const form = await section(page, 'New note');
  await fillItemForm(form, { title });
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

async function createProject(page: Page, title: string, status?: string) {
  await page.goto('/projects');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await openForm(page, 'New project');
  const form = await section(page, 'New project');
  await fillItemForm(form, { title, status });
  await form.getByRole('button', { name: 'Create project' }).click();
  await expect(page.locator('p[role="status"]', { hasText: title }).first()).toBeVisible();
}

async function createJournalEntry(page: Page, title: string, body: string, date?: string) {
  const today = todayInTz();
  await page.goto('/journal');
  await expect(page.getByRole('heading', { name: 'Journal' })).toBeVisible();
  await openForm(page, 'New entry');
  const form = await section(page, 'New journal entry');
  if (date) await form.getByLabel('Entry date').fill(date);
  await form.getByLabel('Title (optional)').fill(title);
  await form.getByLabel('Entry', { exact: true }).fill(body);
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Journal entry for ${date ?? today} saved`))).toBeVisible();
}

test('sign-in form creates a session in a fresh browser', async ({ browser, authed }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await loginToWorkspace(page, authed.wsId);
    await page.goto('/tasks');
    await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('F01 today shows due task and inbox count after reload', async ({ authed, page }) => {
  const today = todayInTz();
  const taskTitle = uniq('Today task');
  await expect(page.getByText('A clear day')).toBeVisible();
  await createTask(page, taskTitle, { dueDate: today });
  await page.goto('/inbox');
  await openForm(page, 'Capture');
  const inboxForm = await section(page, 'Capture to inbox');
  await fillItemForm(inboxForm, { title: uniq('Inbox thought') });
  await inboxForm.getByRole('button', { name: 'Capture to inbox' }).click();
  await expect(page.getByText('Captured to your inbox.')).toBeVisible();
  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await expect(page.getByText(taskTitle)).toBeVisible();
  await expect(page.getByText(/Inbox: 1 waiting/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(taskTitle)).toBeVisible();
});

test('F02 inbox capture converts once to a task', async ({ authed, page }) => {
  const title = uniq('Inbox idea');
  await page.goto('/inbox');
  await openForm(page, 'Capture');
  const form = await section(page, 'Capture to inbox');
  await fillItemForm(form, { title, body: 'make it actionable' });
  await form.getByRole('button', { name: 'Capture to inbox' }).click();
  await expect(page.getByText('Captured to your inbox.')).toBeVisible();
  await page.reload();
  await expect(page.getByText(title)).toBeVisible();
  await page.getByLabel('Convert to').selectOption('task');
  await page.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(page.getByText(new RegExp(`Converted “${title}” to a task`))).toBeVisible();
  await page.goto('/tasks');
  await expect(page.getByText(title)).toBeVisible();
});

test('F03 tasks create, subtask, complete and reload', async ({ authed, page }) => {
  const title = uniq('Weekly review task');
  const today = todayInTz();
  await createTask(page, title, { body: 'prepare notes', dueDate: today, tags: 'e2e' });
  await page.getByLabel(new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` + '\\. To do\\.')).click();
  const detail = await section(page, 'Task details');
  await detail.getByLabel('New subtask title').fill('Book the room');
  await detail.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(detail.locator('section[aria-label="Subtasks"]').getByRole('button', { name: 'Book the room' })).toBeVisible();
  await detail.getByRole('button', { name: 'Complete task' }).click();
  await expect(detail.getByRole('button', { name: 'Reopen task' })).toBeVisible();
  await page.reload();
  if ((page.viewportSize()?.width ?? 9999) < 768) {
    await page.getByLabel('Column', { exact: true }).selectOption('done');
  }
  await expect(page.getByText(title)).toBeVisible();
  await expect(page.getByLabel(new RegExp(`Reopen ${title}`))).toBeChecked();
});

test('F04 notes autosave, pin and reload', async ({ authed, page }) => {
  const title = uniq('Reading note');
  const body = `Savings ideas ${uniqToken('note')}`;
  await createNote(page, title, body);
  await page.getByRole('button', { name: 'Pin note' }).click();
  await expect(page.getByRole('button', { name: /Pinned — tap to unpin/ })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Note body' })).toContainText(body);
  await expect(page.getByRole('button', { name: /Pinned — tap to unpin/ })).toBeVisible();
});

test('F05 projects create, link task, progress, archive', async ({ authed, page }) => {
  const projectTitle = uniq('Home studio');
  const taskTitle = uniq('Studio task');
  await createProject(page, projectTitle, 'active');
  await page.reload();
  await expect(page.getByText(projectTitle)).toBeVisible();
  await page.getByRole('button', { name: projectTitle }).click();
  let detail = await section(page, 'Project details');
  await expect(detail.getByText(/Progress: no linked tasks yet/)).toBeVisible();
  await createTask(page, taskTitle, { projectLabel: projectTitle });
  await page.goto('/projects');
  await page.getByRole('button', { name: projectTitle }).click();
  detail = await section(page, 'Project details');
  await expect(detail.getByText(/Task board \(1\)/)).toBeVisible();
  await expect(detail.getByText(/Progress: 0% \(0\/1 tasks done\)/)).toBeVisible();
  await detail.getByLabel(new RegExp(`Complete ${taskTitle}`)).click();
  await expect(detail.getByText(/Progress: 100% \(1\/1 tasks done\)/)).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Edit details' })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Save changes' })).toBeHidden();
  await detail.getByRole('button', { name: 'Edit details' }).click();
  await detail.getByRole('button', { name: 'Archive project' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Archive project' }).click();
  await expect(page.getByText(new RegExp(`Archived “${projectTitle}”`))).toBeVisible();
});

test('F06 search finds a created task and respects type filter', async ({ authed, page }) => {
  const token = uniqToken('searchprobe');
  const title = `Find ${token} please`;
  await createTask(page, title, { body: `body ${token}` });
  await page.goto('/search');
  await page.getByLabel('Query').fill(token);
  await expect(page.getByRole('button', { name: new RegExp(token) }).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(`<b>${token}</b>`);
  await page.getByLabel('Type').selectOption('note');
  await expect(page.getByText(new RegExp(`No results for “${token}”`))).toBeVisible();
  await page.reload();
  await page.getByLabel('Query').fill(token);
  await expect(page.getByRole('button', { name: new RegExp(token) }).first()).toBeVisible();
});

test('F07 settings creates a workspace and saves theme', async ({ authed, page }) => {
  const wsName = uniq('Settings WS');
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByLabel('New workspace name').fill(wsName);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText(new RegExp(`Workspace “${wsName}” created`))).toBeVisible();
  await page.getByLabel('Light', { exact: true }).check().catch(async () => {
    await page.locator('label', { hasText: 'Light' }).first().click();
  });
  await expect(page.getByText(/Theme saved: light/)).toBeVisible();
  await page.reload();
  const wsSection = await section(page, 'Workspaces');
  await expect(wsSection.getByText(wsName)).toBeVisible();
});

test('F08 graph creates a typed link visible after reload', async ({ authed, page }) => {
  const projectTitle = uniq('Graph project');
  const noteTitle = uniq('Graph note');
  await createProject(page, projectTitle);
  await createNote(page, noteTitle, 'graph body');
  await page.goto('/graph');
  await expect(page.getByRole('heading', { name: 'Graph' })).toBeVisible();
  await page.getByLabel('From', { exact: true }).selectOption({ label: `${noteTitle} (Note)` });
  await page.getByLabel('To', { exact: true }).selectOption({ label: `${projectTitle} (Project)` });
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.getByText(new RegExp(`Linked “${noteTitle}”`))).toBeVisible();
  const links = await section(page, 'Typed links');
  await expect(links.getByText(noteTitle).first()).toBeVisible();
  await expect(links.getByText(projectTitle).first()).toBeVisible();
  await page.reload();
  await expect((await section(page, 'Typed links')).getByText(noteTitle).first()).toBeVisible();
});

test('F09 calendar creates timed and all-day events', async ({ authed, page }) => {
  const today = todayInTz();
  const timed = uniq('Timed sync');
  const allDay = uniq('All day fair');
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await page.getByRole('button', { name: 'New event' }).click();
  const dialog = page.getByRole('dialog', { name: 'New event' });
  await dialog.getByLabel('Title').fill(timed);
  await dialog.getByLabel('Starts').fill(`${today}T09:00`);
  await dialog.getByLabel('Ends').fill(`${today}T10:00`);
  await dialog.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByText('Event created.')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(timed) }).first()).toBeVisible();
  await page.getByRole('button', { name: 'New event' }).click();
  const dialog2 = page.getByRole('dialog', { name: 'New event' });
  await dialog2.getByLabel('Title').fill(allDay);
  await dialog2.getByLabel('All day').check();
  await dialog2.getByLabel('Start date').fill(today);
  await dialog2.getByLabel('End date').fill(today);
  await dialog2.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByText('Event created.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(allDay) }).first()).toBeVisible();
});

test('F10 journal creates an entry for today and reloads', async ({ authed, page }) => {
  const title = uniq('Today journal');
  const body = `Walked and thought ${uniqToken('journal')}`;
  await createJournalEntry(page, title, body);
  await page.reload();
  await page.getByRole('button', { name: title }).click();
  const detail = await section(page, 'Journal entry details');
  await expect(detail.getByLabel('Entry', { exact: true })).toHaveValue(body);
});

test('F11 bookmarks save a URL and reload', async ({ authed, page }) => {
  const title = uniq('Saved article');
  const token = uniqToken('bookmark');
  await page.goto('/library/bookmarks');
  await expect(page.getByRole('heading', { name: 'Bookmarks' })).toBeVisible();
  await openForm(page, 'New bookmark');
  const form = await section(page, 'New bookmark');
  await fillItemForm(form, { title, body: 'worth reading', tags: 'e2e' });
  await form.getByLabel('URL').fill(`https://example.com/${token}`);
  await form.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(page.getByText(new RegExp(`Bookmark “${title}” saved`))).toBeVisible();
  await backToList(page);
  await expect(page.getByText('example.com', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(title) }).first()).toBeVisible();
});

test('F12 documents upload shows checksum and reloads', async ({ authed, page }) => {
  const title = uniq('Uploaded note');
  const token = uniqToken('document');
  await page.goto('/library/documents');
  await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
  await page.getByLabel('File').setInputFiles({
    name: 'e2e-file.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(`synthetic ${token}\n`),
  });
  await page.getByLabel('Title (optional)').fill(title);
  await page.getByRole('button', { name: 'Upload document' }).click();
  await expect(page.getByText(new RegExp(`Uploaded “${title}”`))).toBeVisible({ timeout: 30_000 });
  const detail = await section(page, 'Document details');
  await expect(detail.getByText('e2e-file.txt')).toBeVisible();
  await expect(detail.getByText(/Checksum:/)).toBeVisible();
  await expect(detail.locator('dd').last()).toContainText(/^[0-9a-f]{64}$/);
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(title) }).first()).toBeVisible();
});

test('F13 decisions record alternatives rationale and outcome', async ({ authed, page }) => {
  const title = uniq('Choose region');
  const token = uniqToken('decision');
  await page.goto('/decisions');
  await expect(page.getByRole('heading', { name: 'Decisions' })).toBeVisible();
  await openForm(page, 'New decision');
  const form = await section(page, 'New decision');
  await fillItemForm(form, { title, body: `context ${token}` });
  await form.getByLabel(/Alternatives considered/).fill('Singapore\nFrankfurt');
  await form.getByLabel('Rationale').fill(`closest to users ${token}`);
  await form.getByLabel('Outcome').fill('Singapore');
  await form.getByRole('button', { name: 'Record decision' }).click();
  await expect(page.getByText(new RegExp(`Decision “${title}” recorded`))).toBeVisible();
  const detail = await section(page, 'Decision details');
  await expect(detail.locator('dd', { hasText: token }).first()).toBeVisible();
  await expect(detail.getByText('Singapore').first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: new RegExp(title) }).first()).toBeVisible();
});

test('F14 activity lists a created task after reload', async ({ authed, page }) => {
  const title = uniq('Activity task');
  await createTask(page, title);
  await page.goto('/activity');
  await expect(page.getByRole('heading', { name: 'Activity' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open' }).first()).toBeVisible();
  await expect(page.locator('section, li', { hasText: title }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(title).first()).toBeVisible();
});

test('F15 offline settings opt-in and task persistence', async ({ authed, page }) => {
  await page.goto('/settings/offline');
  await expect(page.getByRole('heading', { name: 'Offline', exact: true })).toBeVisible();
  await page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`)).click();
  await expect(page.getByLabel(new RegExp(`Enable offline caching for ${authed.wsName}`))).toBeChecked();
  await expect(page.getByText(/Offline enabled for this workspace/)).toBeVisible();
  const title = uniq('Offline capable task');
  await createTask(page, title);
  await page.reload();
  await expect(page.getByText(title)).toBeVisible();
});

test('F16 habits log today done and streak survives reload', async ({ authed, page }) => {
  const title = uniq('Morning walk habit');
  const today = todayInTz();
  await page.goto('/habits');
  await expect(page.getByRole('heading', { name: 'Habits' })).toBeVisible();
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

test('F17 goals milestone completes progress after reload', async ({ authed, page }) => {
  const goalTitle = uniq('Run 10k goal');
  const msTitle = uniq('Run 5k milestone');
  await page.goto('/goals');
  await expect(page.getByRole('heading', { name: 'Goals' })).toBeVisible();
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
  await detail.getByLabel(new RegExp(`Complete milestone ${msTitle}`)).click();
  await expect(detail.getByText(/1 of 1 milestones done/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: goalTitle }).click();
  const detail2 = await section(page, 'Goal details');
  await expect(detail2.getByLabel(new RegExp(`Reopen milestone ${msTitle}`))).toBeChecked();
});

test('F18 expenses save exact amount and export CSV', async ({ authed, page }) => {
  const title = uniq('Groceries');
  await page.goto('/expenses');
  await expect(page.getByRole('heading', { name: 'Expenses' })).toBeVisible();
  await openForm(page, 'New entry');
  const form = await section(page, 'New expense or income');
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByLabel('Category').fill('Food');
  await form.getByLabel('Amount').fill('12.50');
  await form.getByRole('button', { name: 'Save entry' }).click();
  await expect(page.getByText(new RegExp(`Saved expense “${title}”`))).toBeVisible();
  await expect(page.getByText(title).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText(title).first()).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('expenses.csv');
  const path = await download.path();
  const { readFileSync } = await import('node:fs');
  const csv = readFileSync(path!, 'utf8');
  expect(csv).toContain(title);
  expect(csv).toContain('1250');
});

test('F19 learning session totals survive reload', async ({ authed, page }) => {
  const title = uniq('TypeScript course');
  const sessionTitle = uniq('Generics session');
  await page.goto('/learning');
  await expect(page.getByRole('heading', { name: 'Learning' })).toBeVisible();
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
  await expect((await section(page, 'Learning details')).getByText(sessionTitle)).toBeVisible();
});

test('F20 analytics reflects created and completed task', async ({ authed, page }) => {
  const title = uniq('Analytics task');
  await createTask(page, title, { dueDate: todayInTz() });
  await backToList(page);
  await page.getByLabel(new RegExp(`Complete ${title}`)).click();
  await expect(page.getByLabel(new RegExp(`Reopen ${title}`))).toBeChecked();
  await createJournalEntry(page, uniq('Analytics journal'), 'a day');
  await page.goto('/analytics');
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  const stats = page.locator('section[aria-label="Summary statistics"]');
  await expect(stats.getByText('Tasks created')).toBeVisible();
  await expect(stats.getByText('1', { exact: true }).first()).toBeVisible();
  await expect(stats.getByText('100%')).toBeVisible();
  await expect(stats.getByText('Journal days')).toBeVisible();
  await page.reload();
  await expect(page.locator('section[aria-label="Summary statistics"]')).toBeVisible();
});
