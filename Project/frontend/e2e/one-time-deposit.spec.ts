import { expect, test, type Locator } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

test('a fresh deal form can save a one-time deposit only', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  await page.goto('/deals');
  const form = page.locator('form.card');
  await expect(form.getByRole('button', { name: 'הפקדה חודשית' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'הפקדה חד-פעמית (כולל ניוד)' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'שתיהן' })).toBeVisible();
  await tap(form.getByRole('button', { name: 'הפקדה חד-פעמית (כולל ניוד)' }));
  await expect(form.locator('#expectedAmount')).toBeVisible();
  await expect(form.locator('#monthlyDeposit')).toHaveCount(0);
  await fillDateById(page, 'dealDate', '2026-12-02');
  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await form.locator('#expectedAmount').fill('1000000');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  const card = page.locator('article.card', { hasText: '02/12/2026' });
  await expect(card.getByText('הפקדה חד-פעמית').first()).toBeVisible();
  await expect(card.getByText('3,813.56').first()).toBeVisible();
  await expect(card.locator('.meta').getByText('לחודש')).toHaveCount(0);
});
