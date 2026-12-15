import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, apiRequest, accessToken, BASE_URL, todayInTz, addDaysISO, expectNoHorizontalOverflow } from './helpers';

const here = dirname(fileURLToPath(import.meta.url));
const shotsDir = join(here, '..', '..', 'docs', 'screenshots');

const ROUTES: { path: string; heading: string }[] = [
  { path: '/today', heading: 'Today' },
  { path: '/inbox', heading: 'Inbox' },
  { path: '/tasks', heading: 'Tasks' },
  { path: '/notes', heading: 'Notes' },
  { path: '/projects', heading: 'Projects' },
  { path: '/search', heading: 'Search' },
  { path: '/graph', heading: 'Graph' },
  { path: '/calendar', heading: 'Calendar' },
  { path: '/journal', heading: 'Journal' },
  { path: '/library/bookmarks', heading: 'Bookmarks' },
  { path: '/library/documents', heading: 'Documents' },
  { path: '/decisions', heading: 'Decisions' },
  { path: '/activity', heading: 'Activity' },
  { path: '/habits', heading: 'Habits' },
  { path: '/goals', heading: 'Goals' },
  { path: '/expenses', heading: 'Expenses' },
  { path: '/learning', heading: 'Learning' },
  { path: '/analytics', heading: 'Analytics' },
  { path: '/settings', heading: 'Settings' },
  { path: '/settings/offline', heading: 'Offline' },
  { path: '/trash', heading: 'Trash' },
];

function slug(path: string): string {
  return path.replace(/^\//, '').replace(/\//g, '-') || 'root';
}

test('seed screenshots workspace and capture every main screen', async ({ authed, page }) => {
  test.setTimeout(600_000);
  const ws = authed.wsId;
  const today = todayInTz();
  const seed = async (collection: string, body: Record<string, unknown>) => {
    const res = await apiRequest('POST', `/api/v1/workspaces/${ws}/${collection}`, body);
    expect([200, 201], `${collection} seed: ${JSON.stringify(res.body)?.slice(0, 200)}`).toContain(res.status);
    return res.body;
  };
  const project = await seed('projects', { title: 'Screenshot project', body: 'A synthetic project for screenshots.', status: 'active', startDate: addDaysISO(today, -2), dueDate: addDaysISO(today, 14) });
  await seed('tasks', { title: 'Screenshot task due today', body: 'Synthetic task body.', status: 'todo', dueDate: today, projectId: project.id, tags: ['shots'] });
  await seed('tasks', { title: 'Screenshot overdue task with a very long title that wraps across the board card instead of being cut off', status: 'todo', dueDate: addDaysISO(today, -1), projectId: project.id, tags: ['shots'] });
  // One task in every board column so board/project captures show them all.
  const columnTasks: Record<string, { id: string }> = {};
  for (const status of ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled']) {
    columnTasks[status] = await seed('tasks', {
      title: `Screenshot ${status.replace('_', ' ')} task`,
      status,
      dueDate: today,
      projectId: project.id,
      tags: ['shots'],
    });
  }
  await seed('notes', { title: 'Screenshot pinned note', body: 'Ideas from the synthetic chapter on archives and durable notes.', status: 'active', pinned: true, projectId: project.id, tags: ['research'] });
  await seed('inbox', { title: 'Screenshot inbox idea', body: 'Classify later.', status: 'captured' });
  await seed('journal', { title: `Journal — ${today}`, body: 'A synthetic journal entry for screenshots.', status: 'draft', startDate: today });
  await seed('bookmarks', { title: 'Screenshot bookmark', body: 'Synthetic reference.', status: 'saved', projectId: project.id, data: { url: 'https://example.com/screenshot-article' } });
  await seed('decisions', { title: 'Screenshot decision', body: 'Context for the choice.', status: 'accepted', data: { alternatives: ['Alpha', 'Beta'], rationale: 'Synthetic rationale.', outcome: 'Alpha', reviewDate: today } });
  await seed('habits', { title: 'Screenshot habit', body: 'Daily synthetic habit.', status: 'active', data: { frequency: 'daily' } });
  const goal = await seed('goals', { title: 'Screenshot goal', body: 'A synthetic goal.', status: 'active', dueDate: today, data: { progress: 40 } });
  await seed('milestones', { title: 'Screenshot milestone', status: 'pending', parentId: goal.id, dueDate: today });
  await seed('expenses', { title: 'Screenshot groceries', status: 'recorded', startDate: today, amountMinor: 125050, currency: 'PHP', data: { kind: 'expense', category: 'Food' } });
  const learning = await seed('learning', { title: 'Screenshot course', body: 'Synthetic learning item.', status: 'in_progress', data: { kind: 'course', progress: 60 } });
  await seed('sessions', { title: 'Screenshot session', status: 'completed', parentId: learning.id, startDate: today, data: { minutes: 30 } });
  await seed('events', { title: 'Screenshot event', status: 'scheduled', startAt: `${today}T01:00:00.000Z`, endAt: `${today}T02:00:00.000Z` });
  const docForm = new FormData();
  docForm.append('file', new Blob(['synthetic screenshot document\n'], { type: 'text/plain' }), 'screenshot-doc.txt');
  docForm.append('title', 'Screenshot document');
  const docRes = await fetch(`${BASE_URL}/api/v1/workspaces/${ws}/documents`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Idempotency-Key': crypto.randomUUID() },
    body: docForm,
  });
  expect(docRes.status, 'document seed upload').toBe(201);
  // A link so the graph has an edge to show.
  const notes = await apiRequest('GET', `/api/v1/workspaces/${ws}/notes?limit=10`);
  const note = (notes.body?.items ?? [])[0];
  if (note) {
    await apiRequest('POST', `/api/v1/workspaces/${ws}/links`, { sourceId: note.id, targetId: project.id, relation: 'related' });
  }

  mkdirSync(shotsDir, { recursive: true });
  const profile = test.info().project.name;
  const captureSpecial = async (suffix: string) => {
    // Month calendar (the default view).
    await page.goto('/calendar');
    await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible({ timeout: 20_000 });
    const monthButton = page.getByRole('button', { name: 'Month', exact: true });
    if (await monthButton.getAttribute('aria-pressed') !== 'true') await monthButton.click();
    await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(shotsDir, `calendar-month${suffix}-${profile}.png`) });
    // Project detail page (opened from the projects list).
    await page.goto(`/projects?open=${project.id}`);
    await expect(page.getByRole('heading', { name: 'Screenshot project', exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Progress:/).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(shotsDir, `project-detail${suffix}-${profile}.png`) });
    // Task drawer over the board.
    await page.evaluate(() => localStorage.removeItem('akashi-tasks-view'));
    await page.goto(`/tasks?open=${columnTasks.todo.id}`);
    await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(shotsDir, `task-drawer${suffix}-${profile}.png`) });
  };
  // Viewport captures (not full-page) so each file shows exactly the size in
  // DESIGN.md's "Done means" list.
  for (const route of ROUTES) {
    await page.goto(route.path);
    await expect(page.getByRole('heading', { name: route.heading, exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: join(shotsDir, `${slug(route.path)}-${profile}.png`) });
  }
  await captureSpecial('');
  // Light-theme screenshot of every screen (both profiles).
  await page.evaluate(() => localStorage.setItem('akashi-theme', 'light'));
  for (const route of ROUTES) {
    await page.goto(route.path);
    await expect(page.getByRole('heading', { name: route.heading, exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: join(shotsDir, `${slug(route.path)}-light-${profile}.png`) });
  }
  await captureSpecial('-light');
  await page.evaluate(() => localStorage.setItem('akashi-theme', 'dark'));

  if (profile === 'desktop') {
    const extra = ROUTES.filter((r) => ['/today', '/tasks', '/expenses'].includes(r.path));
    await page.setViewportSize({ width: 1024, height: 768 });
    for (const route of extra) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { name: route.heading, exact: true }).first()).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(shotsDir, `${slug(route.path)}-1024.png`) });
    }
    await page.goto(`/projects?open=${project.id}`);
    await expect(page.getByRole('heading', { name: 'Screenshot project', exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(shotsDir, 'project-detail-1024.png') });
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.evaluate(() => localStorage.setItem('akashi-theme', 'light'));
    for (const route of extra) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { name: route.heading, exact: true }).first()).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(800);
      await page.screenshot({ path: join(shotsDir, `${slug(route.path)}-light-desktop.png`) });
    }
    await page.evaluate(() => localStorage.setItem('akashi-theme', 'dark'));
  }
  await page.goto('/login').catch(() => undefined);
});

test('320px narrow width has no horizontal overflow on key screens', async ({ authed, page }) => {
  const today = todayInTz();
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: 'Narrow task due today', status: 'todo', dueDate: today });
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/notes`, { title: 'Narrow note', body: 'Synthetic note for narrow widths.', status: 'active', pinned: true });
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/expenses`, { title: 'Narrow groceries', status: 'recorded', startDate: today, amountMinor: 4200, currency: 'PHP', data: { kind: 'expense', category: 'Food' } });
  await page.setViewportSize({ width: 320, height: 700 });
  for (const route of ['/today', '/tasks', '/notes', '/calendar', '/expenses']) {
    await page.goto(route);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(800);
    await expectNoHorizontalOverflow(page, `${route} @320px`);
    const profile = test.info().project.name;
    await page.screenshot({ path: join(shotsDir, `${slug(route)}-320-${profile}.png`) });
  }
});
