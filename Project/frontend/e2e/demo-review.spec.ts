import { expect, test } from '@playwright/test';
import { runDatabaseScript } from './db';

test.use({ storageState: { cookies: [], origins: [] } });

test.afterEach(async () => {
  await runDatabaseScript('db/seedDemo.ts', ['--wipe']);
});

test('synthetic demo tenant dashboard', async ({ page }, info) => {
  test.setTimeout(120_000);
  await runDatabaseScript('db/seedDemo.ts');
  await page.goto('/');
  await page.locator('#phone').fill('0502222222');
  await page.locator('#password').fill('Demo-local-1');
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL('**/dashboard');
  await expect(page.getByRole('heading', { name: 'נכסים בניהול' })).toBeVisible();
  await expect(page.getByText('לא נרשם קשר').first()).toBeVisible();
  await expect(page.getByText(/לפני \d+ ימים/).first()).toBeVisible();
  const shot = info.project.name === 'iphone'
    ? 'e2e/artifacts/dashboard-review-iphone.png'
    : 'e2e/artifacts/dashboard-review-desktop.png';
  if (info.project.name === 'desktop' || info.project.name === 'iphone') {
    await page.screenshot({ path: shot, fullPage: true, animations: 'disabled', caret: 'hide' });
  }
});
