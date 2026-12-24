import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function fillDate(scope: Locator, iso: string): Promise<void> {
  const [year, month, day] = iso.split('-');
  const fields: Array<[string, string]> = [
    ['יום', day ?? ''],
    ['חודש', month ?? ''],
    ['שנה', year ?? ''],
  ];
  for (const [name, value] of fields) {
    await scope.getByRole('textbox', { name }).evaluate((el, next) => {
      if (!(el instanceof HTMLInputElement)) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  }
}

async function fillDateById(page: Page, id: string, iso: string): Promise<void> {
  const root = page.locator(`[id="${id}"]`).locator('xpath=ancestor::*[contains(@class,"date-field")]');
  await fillDate(root, iso);
}

test('adding a holding raises base salary without a reload', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  await page.goto('/dashboard');
  const card = page.locator('article', { has: page.getByRole('heading', { name: 'הכנסה חודשית מנפרעים', exact: true }) });
  await expect(card).toBeVisible();
  const before = await card.getByRole('link').innerText();

  await page.goto('/clients');
  const row = page.locator('tr', { hasText: 'לקוח בדיקה 1' });
  await tap(row.getByRole('button', { name: 'פרטים' }));
  const dialog = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await tap(dialog.getByRole('button', { name: 'הוספת נכס', exact: true }));
  const form = dialog.locator('#new-asset-form');
  await form.locator('#product-new').selectOption({ label: 'חיסכון' });
  await form.locator('#company-new').selectOption({ label: 'הפניקס' });
  await fillDateById(page, 'opened-new', '2026-01-10');
  await fillDateById(page, 'asset-asof', '2026-01-10');
  await form.locator('#asset-balance').fill('100000');
  await tap(form.getByRole('button', { name: 'הוספת נכס' }));
  await expect(dialog.getByText('100,000.00').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'סגירה', exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('link', { name: 'דאשבורד' }).locator('visible=true').click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(card.getByRole('link')).not.toHaveText(before);
});
