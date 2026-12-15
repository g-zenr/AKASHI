import { expect, test, apiRequest, listItems, todayInTz, uniq } from './helpers';

async function taskByTitle(wsId: string, title: string) {
  const items = await listItems(wsId, 'tasks');
  return items.find((t) => t.title === title);
}

test('task board: drag a card to another column with the mouse', async ({ authed, page }) => {
  test.skip((page.viewportSize()?.width ?? 9999) < 768, 'phones show one board column at a time; cross-column drag is covered on desktop');
  const dragTitle = uniq('Drag card');
  const targetTitle = uniq('Review target');
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: dragTitle, status: 'todo', position: 1024 });
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: targetTitle, status: 'in_review', position: 1024 });
  await page.goto('/tasks');
  await expect(page.getByLabel(new RegExp(`^${dragTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\. To do\\.`))).toBeVisible();
  const handle = page.getByRole('button', { name: `Drag ${dragTitle} to move` });
  const target = page.getByLabel(new RegExp(`^${targetTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\. In review\\.`));
  await expect(target).toBeVisible();
  const hBox = await handle.boundingBox();
  const tBox = await target.boundingBox();
  if (!hBox || !tBox) throw new Error('missing drag geometry');
  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await taskByTitle(authed.wsId, dragTitle))?.status, { timeout: 15_000 }).toBe('in_review');
});

test('task board: keyboard move changes column and persists after reload', async ({ authed, page }) => {
  const aTitle = uniq('Order A');
  const bTitle = uniq('Order B');
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: aTitle, status: 'todo', position: 1024 });
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: bTitle, status: 'todo', position: 2048 });
  await page.goto('/tasks');
  const cardA = page.getByLabel(new RegExp(`^${aTitle}\\. To do\\.`));
  await expect(cardA).toBeVisible();
  await cardA.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(async () => {
    const a = await taskByTitle(authed.wsId, aTitle);
    const b = await taskByTitle(authed.wsId, bTitle);
    return Number(a?.position ?? 0) > Number(b?.position ?? 0);
  }, { timeout: 15_000 }).toBe(true);
  await page.reload();
  const todoList = page.getByRole('list', { name: 'To do tasks' });
  await expect(todoList.getByText(bTitle)).toBeVisible();
  const html = await todoList.innerHTML();
  expect(html.indexOf(bTitle)).toBeLessThan(html.indexOf(aTitle));
  // Alt+Right moves across columns.
  await page.getByLabel(new RegExp(`^${aTitle}\\. To do\\.`)).focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => (await taskByTitle(authed.wsId, aTitle))?.status, { timeout: 15_000 }).toBe('in_progress');
});

test('task board: completing a blocked task asks first', async ({ authed, page }) => {
  const blockerTitle = uniq('Blocker');
  const blockedTitle = uniq('Blocked task');
  const blocker = (await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: blockerTitle, status: 'todo' })).body;
  const blocked = (await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: blockedTitle, status: 'in_progress' })).body;
  const link = await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/links`, {
    sourceId: blocked.id, targetId: blocker.id, relation: 'depends_on',
  });
  expect([200, 201], JSON.stringify(link.body)).toContain(link.status);
  await page.goto('/tasks');
  if ((page.viewportSize()?.width ?? 9999) < 768) {
    await page.getByLabel('Column', { exact: true }).selectOption('in_progress');
  }
  await expect(page.getByText('Blocked', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: `More actions for ${blockedTitle}` }).click();
  await page.getByRole('menuitemradio', { name: `Move ${blockedTitle} to Done` }).click();
  await expect(page.getByRole('dialog', { name: 'Complete a blocked task?' })).toBeVisible();
  expect((await taskByTitle(authed.wsId, blockedTitle))?.status).toBe('in_progress');
  await page.getByRole('button', { name: 'Move to done anyway' }).click();
  await expect.poll(async () => (await taskByTitle(authed.wsId, blockedTitle))?.status, { timeout: 15_000 }).toBe('done');
});

test('task board: every column is at least 220px wide at desktop widths', async ({ authed, page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'desktop widths only');
  const projectTitle = uniq('Board width project');
  const project = (await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/projects`, { title: projectTitle, status: 'active' })).body;
  for (const status of ['backlog', 'todo', 'in_progress', 'in_review', 'done']) {
    await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, {
      title: uniq(`Board width ${status}`), status, projectId: project.id, tags: ['shots'],
    });
  }
  const columns = page.locator('section[aria-label$=" column"]');
  const scrollRegion = page.getByRole('region', { name: 'Task board columns, scrollable' });
  const columnWidths = () => columns.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  for (const width of [1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/tasks');
    await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
    const boardButton = page.getByRole('button', { name: 'Board', exact: true });
    if ((await boardButton.getAttribute('aria-pressed')) !== 'true') await boardButton.click();
    await expect(columns).toHaveCount(5);
    const taskWidths = await columnWidths();
    expect(taskWidths, `Tasks board column widths at ${width}px: ${taskWidths.join(', ')}`).toHaveLength(5);
    for (const w of taskWidths) expect(w, `Tasks board column width at ${width}px`).toBeGreaterThanOrEqual(220);
    await expect(scrollRegion).toHaveAttribute('tabindex', '0');

    await page.goto(`/projects?open=${project.id}`);
    await expect(page.getByRole('heading', { name: projectTitle, exact: true }).first()).toBeVisible();
    await expect(columns).toHaveCount(5);
    const projectWidths = await columnWidths();
    expect(projectWidths, `Project board column widths at ${width}px: ${projectWidths.join(', ')}`).toHaveLength(5);
    for (const w of projectWidths) expect(w, `Project board column width at ${width}px`).toBeGreaterThanOrEqual(220);
    await expect(scrollRegion).toHaveAttribute('tabindex', '0');
  }
});

test('calendar month: busy day caps events and +N more opens the day panel', async ({ authed, page }) => {
  const today = todayInTz();
  const prefix = uniq('Busy day');
  for (let i = 0; i < 6; i++) {
    await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/tasks`, { title: `${prefix} ${i + 1}`, status: 'todo', dueDate: today });
  }
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  const moreLink = page.locator(`[data-date="${today}"] .fc-more-link`);
  await expect(moreLink).toBeVisible();
  await expect(moreLink).toHaveText(/^\+\d+ more$/);
  await moreLink.click();
  const panel = page.locator(`section[aria-label="Day details for ${today}"]`);
  await expect(panel).toBeVisible();
  await expect(panel.getByText(`${prefix} 6`)).toBeVisible();
  await expect(page.locator('.fc-popover')).toHaveCount(0);
});

test('calendar on phone: type filters collapse behind the Types button', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 9999) >= 768, 'phone layout only');
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  const typesButton = page.getByRole('button', { name: 'Types', exact: true });
  await expect(typesButton).toBeVisible();
  await expect(typesButton).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Show Journal')).toBeHidden();
  await expect(page.locator('.akashi-calendar')).toBeVisible();
  await typesButton.click();
  await expect(typesButton).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Show Journal')).toBeVisible();
});

test('calendar: dated types appear and holidays can be switched off', async ({ authed, page }) => {
  const today = todayInTz();
  const day = today; // same day so the iPhone day view range includes it too
  const journalTitle = uniq('Cal journal');
  const sessionTitle = uniq('Cal session');
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/journal`, { title: journalTitle, status: 'draft', startDate: day });
  const learning = (await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/learning`, { title: uniq('Cal learning'), status: 'planned' })).body;
  await apiRequest('POST', `/api/v1/workspaces/${authed.wsId}/sessions`, {
    title: sessionTitle, status: 'planned', parentId: learning.id, startDate: day, data: { minutes: 20 },
  });
  await page.goto('/calendar');
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
  const typesButton = page.getByRole('button', { name: 'Types', exact: true });
  if (await typesButton.isVisible().catch(() => false)) await typesButton.click();
  await expect(page.getByRole('button', { name: new RegExp(journalTitle) })).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(sessionTitle) })).toBeVisible();
  await expect(page.getByText(/Proclamation No\./).first()).toBeVisible();
  // Month view + step forward until a shipped holiday is in the agenda.
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  const holidayNames = ["New Year's Day", 'Christmas Day', 'Labor Day', 'Independence Day', 'Bonifacio Day', 'Rizal Day'];
  let found: string | null = null;
  for (let i = 0; i < 13 && !found; i++) {
    for (const name of holidayNames) {
      if (await page.getByRole('button', { name: new RegExp(name) }).first().isVisible().catch(() => false)) {
        found = name;
        break;
      }
    }
    if (!found) await page.locator('.fc-next-button').click();
  }
  expect(found, 'a shipped Philippine holiday should appear in month view').toBeTruthy();
  await page.getByLabel('Show Holiday').click();
  await expect(page.getByRole('button', { name: new RegExp(found as string) }).first()).toBeHidden();
});
