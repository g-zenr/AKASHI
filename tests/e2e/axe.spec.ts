import { expect, test, expectNoAxeViolations, expectNoHorizontalOverflow } from './helpers';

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

test('axe: login page has no violations', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expectNoAxeViolations(page, '/login');
    await expectNoHorizontalOverflow(page, '/login');
  } finally {
    await context.close();
  }
});

test('axe: every authenticated route has no violations', async ({ authed, page }) => {
  const failures: string[] = [];
  for (const route of ROUTES) {
    await page.goto(route.path);
    await expect(page.getByRole('heading', { name: route.heading, exact: true }).first()).toBeVisible({ timeout: 20_000 });
    // Let queries settle past loading skeletons before auditing.
    await page.waitForTimeout(900);
    try {
      await expectNoAxeViolations(page, route.path);
      await expectNoHorizontalOverflow(page, route.path);
    } catch (e) {
      failures.push(`${route.path}: ${String(e).slice(0, 600)}`);
    }
  }
  expect(failures, failures.join('\n')).toEqual([]);
});
