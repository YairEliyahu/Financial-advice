import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('dashboard html is server rendered and logout sends the next visit to login', async ({ page }) => {
  const seed = JSON.parse(await readFile(path.join(process.cwd(), 'e2e/.auth/seed.json'), 'utf8')) as {
    phone: string;
    password: string;
  };
  await page.goto('/');
  await page.locator('#phone').fill(seed.phone);
  await page.locator('#password').fill(seed.password);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL('**/dashboard');
  const response = await page.goto('/dashboard');
  expect(response?.ok()).toBeTruthy();
  const html = await response?.text();
  expect(html ?? '').toContain('שכר בסיס (נפרעים) חודשי');
  await page.getByRole('button', { name: 'יציאה' }).first().click();
  await page.waitForURL((url) => url.pathname === '/');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'כניסה' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'שכר בסיס (נפרעים) חודשי' })).toHaveCount(0);
});
