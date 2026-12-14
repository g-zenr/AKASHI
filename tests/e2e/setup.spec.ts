import { expect, test, ownerEmail, ownerPassword, BASE_URL } from './helpers';

test('sign in once and save session state', async ({ page }, testInfo) => {
  await page.goto(`${BASE_URL}/login`);
  await page.getByLabel('Email').fill(ownerEmail);
  await page.getByLabel('Password').fill(ownerPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/today', { timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  const browserName = testInfo.project.name.replace(/-setup$/, '');
  await page.context().storageState({ path: `auth-${browserName}.json` });
});
