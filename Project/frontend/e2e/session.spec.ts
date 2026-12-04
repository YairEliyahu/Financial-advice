import { expect, test } from '@playwright/test';

test('dashboard html is server rendered and logout sends the next visit to login', async ({ page }) => {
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
