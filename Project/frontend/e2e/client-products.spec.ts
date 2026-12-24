import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { runDatabaseScript } from './db';

test.afterAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

function money(text: string): number {
  const normalized = text.replace(/[^\d.,]/g, '').replace(/,/g, '');
  return Number(normalized);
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

async function cardValue(page: Page, label: RegExp): Promise<number> {
  const link = page.getByRole('link', { name: label });
  await expect(link).toBeVisible();
  return money(await link.innerText());
}

async function createClient(page: Page, name: string, idNumber: string, fill?: (dialog: Locator) => Promise<void>): Promise<void> {
  await page.goto('/clients');
  await page.getByRole('button', { name: 'לקוח חדש' }).click();
  const dialog = page.getByRole('dialog', { name: 'לקוח חדש' });
  await dialog.locator('#fullName').fill(name);
  await dialog.locator('#idNumber').fill(idNumber);
  if (fill) await fill(dialog);
  await dialog.getByRole('button', { name: 'הוספת לקוח' }).click();
  await expect(dialog).toBeHidden();
}

test('client form saves products and the dashboard follows', async ({ page }, info) => {
  test.setTimeout(180_000);
  await runDatabaseScript('db/e2eReset.ts');
  await page.goto('/dashboard');
  const aumBefore = await cardValue(page, /נכסים בניהול/);
  const salaryBefore = await cardValue(page, /הכנסה חודשית מנפרעים/);

  const mark = info.project.name === 'iphone' ? 'נייד' : info.project.name === 'laptop' ? 'מחשב נייד' : 'מסך';
  const emptyName = `לקוח בלי מוצרים ${mark}`;
  const withProducts = `לקוח עם מוצרים ${mark}`;
  const emptyId = info.project.name === 'iphone' ? '910000011' : info.project.name === 'laptop' ? '910000021' : '910000001';
  const productsId = info.project.name === 'iphone' ? '910000012' : info.project.name === 'laptop' ? '910000022' : '910000002';
  await createClient(page, emptyName, emptyId);
  await page.locator('#client-search').fill(emptyName);
  await expect(page.locator('tr', { hasText: emptyName })).toBeVisible();

  await createClient(page, withProducts, productsId, async (dialog) => {
    await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
    await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
    const rows = dialog.locator('article.product-row');
    await expect(rows).toHaveCount(2);
    const existing = rows.nth(0);
    const gathering = rows.nth(1);
    await existing.getByLabel('חברה').selectOption({ label: 'הפניקס' });
    await existing.getByLabel('סוג מוצר').selectOption({ label: 'חיסכון' });
    await existing.getByLabel('מספר פוליסה/חשבון').fill('E-1');
    await existing.getByLabel('יתרה צבורה').fill('100000');
    await fillDate(existing.locator('.date-field'), '2024-01-15');
    await expect(existing.getByText('שכר בסיס (נפרעים) חודשי:')).toBeVisible();
    await expect(existing.getByText('חסר כלל נפרעים')).toHaveCount(0);
    await gathering.getByLabel('חברה').selectOption({ label: 'הפניקס' });
    await gathering.getByLabel('סוג מוצר').selectOption({ label: 'חיסכון' });
    await gathering.getByLabel('מספר פוליסה/חשבון').fill('N-1');
    await gathering.getByLabel('יתרה צבורה').fill('1000000');
    await gathering.getByLabel('הפקדה חד-פעמית (כולל ניוד)').fill('1000000');
    await fillDate(gathering.locator('.date-field'), '2024-06-01');
    await gathering.getByRole('switch', { name: 'גיוס חדש (מייצר עמלת היקף)' }).click();
    await expect(gathering.getByText('3,813.56')).toBeVisible();
    await expect(gathering.getByText('עמלת היקף:')).toBeVisible();
    const dir = path.join(process.cwd(), 'e2e/artifacts');
    await mkdir(dir, { recursive: true });
    await dialog.screenshot({ path: path.join(dir, `client-products-${info.project.name}.png`) });
  });

  await page.locator('#client-search').fill(withProducts);
  await page.locator('tr', { hasText: withProducts }).getByRole('button', { name: 'פרטים' }).click();
  const card = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  const existingRow = card.locator('article.product-row').filter({ has: page.locator('input[value="E-1"]') });
  await expect(existingRow).toBeVisible();
  await expect(existingRow.getByLabel('יתרה צבורה')).toBeHidden();
  await existingRow.getByRole('button', { name: 'הסרת מוצר' }).click();
  const removal = page.getByRole('dialog', { name: 'פדיון / סגירה' });
  await expect(removal.getByRole('button', { name: 'אישור פדיון' })).toBeVisible();
  await expect(removal.getByRole('button', { name: 'מחיקה (הוזן בטעות)' })).toBeVisible();
  await removal.getByRole('button', { name: 'סגירה', exact: true }).click();
  await expect(removal).toBeHidden();
  await existingRow.getByRole('button', { name: /פתיחת מוצר/ }).click();
  await existingRow.getByLabel('יתרה צבורה').fill('150000');
  await card.getByRole('button', { name: '+ הוסף מוצר' }).click();
  const added = card.locator('article.product-row').last();
  await added.getByLabel('חברה').selectOption({ label: 'הפניקס' });
  await added.getByLabel('סוג מוצר').selectOption({ label: 'חיסכון' });
  await added.getByLabel('מספר פוליסה/חשבון').fill('A-3');
  await added.getByLabel('יתרה צבורה').fill('50000');
  await card.getByRole('button', { name: 'שמירה', exact: true }).click();
  await expect(card).toBeHidden();

  await page.goto('/deals');
  const deal = page.locator('article', { hasText: withProducts });
  await expect(deal.getByText('3,813.56').first()).toBeVisible();
  await expect(page.locator('article', { hasText: emptyName })).toHaveCount(0);

  await page.goto('/dashboard');
  const aumAfter = await cardValue(page, /נכסים בניהול/);
  const salaryAfter = await cardValue(page, /הכנסה חודשית מנפרעים/);
  expect(aumAfter).toBeCloseTo(aumBefore + 1_200_000, 0);
  expect(salaryAfter).toBeGreaterThan(salaryBefore);
});
