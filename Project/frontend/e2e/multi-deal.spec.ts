import { expect, test, type Locator } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

async function tap(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  try {
    await target.click({ timeout: 3000 });
  } catch {
    await target.dispatchEvent('click');
  }
}

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test('one form saves two products for the same client', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  const phone = info.project.name === 'iphone';
  const width = phone ? '390' : '1440';
  await page.goto('/deals');
  const form = page.locator('form.card');
  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await fillDateById(page, 'dealDate', '2026-12-02');
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await form.locator('#expectedAmount').fill('1000000');
  await expect(form.getByText('3,813.56').first()).toBeVisible();

  await tap(form.getByRole('button', { name: '+ הוסף מוצר נוסף' }));
  const second = form.getByTestId('product-block-2');
  await expect(second.getByRole('button', { name: 'הסר מוצר' })).toBeVisible();
  await second.locator('#manufacturerId-2').selectOption({ label: 'הפניקס' });
  await second.locator('#productId-2').selectOption({ label: 'קופת גמל' });
  const variant = second.locator('#variantId-2');
  if (await variant.count()) {
    const options = variant.locator('option');
    const count = await options.count();
    if (count > 1) await variant.selectOption({ index: 1 });
  }
  await second.locator('#expectedAmount-2').fill('500000');
  await second.locator('#policyNumber-2').fill('44002');

  const summary = form.getByTestId('deal-batch-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText('סך גיוס');
  await expect(summary).toContainText('סה״כ עמלת היקף נטו');
  await expect(summary).toContainText('סה״כ נפרעים חודשי נטו');
  await tap(summary.getByRole('button', { name: 'איך זה מחושב' }));
  await expect(page.getByRole('dialog', { name: 'איך זה מחושב' })).toContainText('כל מוצר נשמר כעסקה נפרדת לאותו לקוח');
  await page.keyboard.press('Escape');
  await expect(form.getByRole('button', { name: 'שמירת העסקאות' })).toBeEnabled();
  await page.screenshot({ path: `e2e/screenshots/multi-deal-form-${width}.png`, fullPage: true });

  await tap(form.getByRole('button', { name: 'שמירת העסקאות' }));
  await expect(page.locator('article.card', { hasText: 'חיסכון' }).first()).toBeVisible();
  await expect(page.locator('article.card', { hasText: 'קופת גמל' }).first()).toBeVisible();
  await expect(page.locator('article.card', { hasText: '3,813.56' }).first()).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/multi-deal-${width}.png`, fullPage: true });
});
