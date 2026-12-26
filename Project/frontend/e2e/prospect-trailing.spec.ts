import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues, viewportFor } from './layout';
import { assertNoLegacyProductName } from './textGuard';

function money(text: string): number {
  return Number(text.replace(/[^\d.,]/g, '').replace(/,/g, ''));
}

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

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

test('prospect follow-up closes into clients and trailing breakdown opens', async ({ page }, info) => {
  const viewport = viewportFor(info.project.name);
  await page.setViewportSize(viewport);
  const prospect = `מתעניין ${info.project.name}`;

  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'פולואפים' })).toBeVisible();
  await expect(page.getByLabel('שם המתעניין')).toBeVisible();
  await page.locator('#follow-prospect').fill(prospect);
  await fillDateById(page, 'follow-meeting', '2026-12-12');
  await tap(page.getByRole('button', { name: 'הוסף פולואפ' }));
  const row = page.locator('tr', { hasText: prospect }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText('בהמתנה');
  await tap(row.getByRole('button', { name: 'נסגר' }));
  await expect(page.getByText('נוסף לרשימת הלקוחות')).toBeVisible();
  const todayIssues = await collectLayoutIssues(page, { tapTargets: info.project.name === 'iphone' });
  expect(todayIssues, formatLayoutIssues(todayIssues)).toEqual([]);

  await page.goto('/clients');
  await page.locator('#client-search').fill(prospect);
  await expect(page.getByText(prospect).first()).toBeVisible();

  await runDatabaseScript('db/e2eForecastBook.ts');
  await page.goto('/dashboard');
  const card = page.locator('article', { has: page.getByRole('heading', { name: 'הכנסה חודשית מנפרעים', exact: true }) });
  await expect(card).toBeVisible();
  const cardAmount = money(await card.locator('.metric-value').innerText());
  expect(cardAmount).toBeGreaterThan(0);
  await tap(card.getByRole('button', { name: 'פירוט חישוב' }));
  const dialog = page.getByRole('dialog', { name: 'הכנסה חודשית מנפרעים' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('סך הנפרעים החודשיים הצפויים מכל המוצרים הפעילים, נטו אחרי מטה ומע״מ. בניהול תיקים יורד גם חלק השותף.');
  await expect(dialog.locator('td[data-label="סוג מוצר"]').first()).toBeVisible();
  await expect(dialog.locator('td[data-label="מספר קופות"]').first()).toBeVisible();
  await expect(dialog.locator('td[data-label="יתרה בניהול"]').first()).toBeVisible();
  await expect(dialog.locator('td[data-label="שיעור חודשי אפקטיבי"]').first()).toBeVisible();
  await expect(dialog.locator('td[data-label="נפרעים לחודש (₪)"]').first()).toBeVisible();
  if (info.project.name !== 'iphone') {
    await expect(dialog.getByRole('columnheader', { name: 'סוג מוצר' })).toBeVisible();
    await expect(dialog.getByRole('columnheader', { name: 'נפרעים לחודש (₪)' })).toBeVisible();
  }
  await expect(dialog.locator('tfoot')).toContainText('סה״כ');
  const breakdownTotal = money(await dialog.locator('.breakdown-total').innerText());
  expect(Math.abs(breakdownTotal - cardAmount)).toBeLessThan(1);

  await assertNoLegacyProductName(page);
  const issues = await collectLayoutIssues(page, { tapTargets: info.project.name === 'iphone' });
  expect(issues, formatLayoutIssues(issues)).toEqual([]);
});
