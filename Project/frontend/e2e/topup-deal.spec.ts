import { expect, test } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test('new deal offers a top-up into an existing product', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eTopupHolding.ts');
  await page.goto('/deals');
  await page.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  const target = page.getByTestId('deal-target');
  await expect(target).toBeVisible();
  await target.getByRole('button', { name: 'הפקדה למוצר קיים' }).click();
  await page.locator('#existingAssetId').selectOption({ index: 1 });
  await expect(page.locator('#manufacturerId option:checked')).toHaveText('הפניקס');
  await expect(page.locator('#productId option:checked')).toHaveText('חיסכון');
  await expect(page.locator('#manufacturerId')).toBeDisabled();
  await expect(page.locator('#productId')).toBeDisabled();
  await expect(page.locator('#existingAssetId option:checked')).toContainText('הפניקס · חיסכון ·');
  const help = target.locator('xpath=ancestor::div[contains(@class,"deposit-kind")]').getByRole('button', { name: 'איך זה מחושב' });
  await help.click();
  await expect(page.getByRole('dialog', { name: 'איך זה מחושב' })).toContainText(
    'עמלת ההיקף מחושבת רק על סכום ההפקדה',
  );
  await help.click();
  await page.locator('#expectedAmount').fill('50000');
  await expect(page.getByRole('button', { name: 'שמירת עסקה' })).toBeEnabled();
  const shot = info.project.name === 'iphone' ? 'topup-390.png' : 'topup-1440.png';
  await page.screenshot({ path: `e2e/screenshots/${shot}`, fullPage: true });
});
