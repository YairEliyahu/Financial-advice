import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues, viewportFor } from './layout';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function fillDateById(page: Page, id: string, iso: string): Promise<void> {
  const [year, month, day] = iso.split('-');
  const root = page.locator(`[id="${id}"]`).locator('xpath=ancestor::*[contains(@class,"date-field")]');
  const fields: Array<[string, string]> = [
    ['יום', day ?? ''],
    ['חודש', month ?? ''],
    ['שנה', year ?? ''],
  ];
  for (const [name, value] of fields) {
    await root.getByRole('textbox', { name }).evaluate((el, next) => {
      if (!(el instanceof HTMLInputElement)) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  }
}

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function openClient(page: Page): Promise<Locator> {
  await page.goto('/clients');
  const row = page.locator('tr', { hasText: 'לקוח בדיקה 1' });
  await tap(row.getByRole('button', { name: 'פרטים' }));
  const dialog = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('client card tops up a holding and deletes a mistaken holding', async ({ page }, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize(viewportFor(info.project.name));
  await runDatabaseScript('db/e2eReset.ts');
  const dialog = await openClient(page);

  await tap(dialog.locator('.asset-head').getByRole('button', { name: 'הוספת נכס', exact: true }));
  const form = dialog.locator('#new-asset-form');
  await expect(form).toBeVisible();
  await form.locator('#product-new').selectOption({ label: 'גמל להשקעה' });
  await form.locator('#company-new').selectOption({ label: 'הפניקס' });
  await fillDateById(page, 'opened-new', '2026-01-10');
  await fillDateById(page, 'asset-asof', '2026-01-10');
  await form.locator('#asset-balance').fill('200000');
  await tap(form.getByRole('button', { name: 'הוספת נכס' }));

  const holding = dialog.locator('.asset-card', { hasText: '200,000.00' }).first();
  await expect(holding.getByRole('button', { name: 'הפקדה נוספת' })).toBeVisible();
  await tap(holding.getByRole('button', { name: 'הפקדה נוספת' }));
  const topUp = page.getByRole('dialog', { name: 'הפקדה נוספת' });
  await expect(topUp).toBeVisible();
  await expect(topUp.getByText('גמל להשקעה')).toBeVisible();
  await expect(topUp.getByText('הפניקס')).toBeVisible();
  await topUp.getByLabel('סכום הפקדה (₪)').fill('50000');
  await tap(topUp.getByRole('button', { name: 'שמירת ההפקדה' }));
  await expect(topUp.getByRole('status')).toHaveText('ההפקדה נוספה למוצר');
  await tap(topUp.getByRole('button', { name: 'סגירה', exact: true }));
  await expect(dialog.locator('.asset-card', { hasText: '250,000.00' }).first()).toBeVisible();

  await tap(dialog.locator('.asset-head').getByRole('button', { name: 'הוספת נכס', exact: true }));
  const mistakeForm = dialog.locator('#new-asset-form');
  await mistakeForm.locator('#product-new').selectOption({ label: 'חיסכון' });
  await mistakeForm.locator('#company-new').selectOption({ label: 'הפניקס' });
  await fillDateById(page, 'opened-new', '2026-02-01');
  await fillDateById(page, 'asset-asof', '2026-02-01');
  await mistakeForm.locator('#asset-balance').fill('80000');
  await tap(mistakeForm.getByRole('button', { name: 'הוספת נכס' }));
  const mistaken = dialog.locator('.asset-card', { hasText: '80,000.00' }).first();
  await expect(mistaken.getByRole('button', { name: 'מחיקה (הוזן בטעות)' })).toBeVisible();
  await tap(mistaken.getByRole('button', { name: 'מחיקה (הוזן בטעות)' }));
  await expect(dialog.getByText('למחוק את המוצר שהוזן בטעות? הוא ייעלם מהכרטיס ולא ייחשב כפדיון.')).toBeVisible();
  await tap(dialog.getByRole('button', { name: 'מחיקה', exact: true }));
  await expect(dialog.locator('.asset-card', { hasText: '80,000.00' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'שחזור מוצר' })).toHaveCount(0);

  const issues = await collectLayoutIssues(page, { tapTargets: info.project.name === 'iphone' });
  expect(issues, formatLayoutIssues(issues)).toEqual([]);
});
