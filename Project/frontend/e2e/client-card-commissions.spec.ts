import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { runDatabaseScript } from './db';

test.afterAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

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

async function createClientWithProducts(page: Page, name: string, idNumber: string): Promise<void> {
  await page.goto('/clients');
  await page.getByRole('button', { name: 'לקוח חדש' }).click();
  const dialog = page.getByRole('dialog', { name: 'לקוח חדש' });
  await dialog.locator('#fullName').fill(name);
  await dialog.locator('#idNumber').fill(idNumber);
  await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
  const row = dialog.locator('article.product-row').first();
  await row.getByLabel('חברה').selectOption({ label: 'הפניקס' });
  await row.getByLabel('סוג מוצר').selectOption({ label: 'חיסכון' });
  await row.getByLabel('מספר פוליסה/חשבון').fill('CARD-1');
  await row.getByLabel('יתרה צבורה').fill('100000');
  await fillDate(row.locator('.date-field'), '2024-01-15');
  await dialog.getByRole('button', { name: 'הוספת לקוח' }).click();
  await expect(dialog).toBeHidden();
}

test('client card shows commission tabs at desktop and phone and keeps product editing', async ({ page }, info) => {
  test.setTimeout(180_000);
  await runDatabaseScript('db/e2eReset.ts');
  const mark = info.project.name === 'iphone' ? 'נייד' : 'מסך';
  const name = `לקוח כרטיס עמלות ${mark}`;
  const idNumber = info.project.name === 'iphone' ? '920000012' : '920000002';
  await createClientWithProducts(page, name, idNumber);

  await page.locator('#client-search').fill(name);
  await page.locator('tr', { hasText: name }).getByRole('button', { name: 'פרטים' }).click();
  const card = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(card).toBeVisible();

  const mainTab = card.getByRole('tab', { name: 'כרטיס' });
  const detailsTab = card.getByRole('tab', { name: 'פירוט עמלות' });
  await expect(mainTab).toHaveAttribute('aria-selected', 'true');
  await expect(card.getByTestId('client-commission-summary')).toBeVisible();
  if (info.project.name === 'iphone') {
    await expect(card.locator('td[data-label="עמלת היקף חד-פעמית (נטו)"]').first()).toBeVisible();
    await expect(card.locator('td[data-label="עמלת נפרעים לחודש (נטו)"]').first()).toBeVisible();
  } else {
    await expect(card.getByRole('columnheader', { name: 'עמלת היקף חד-פעמית (נטו)' })).toBeVisible();
    await expect(card.getByRole('columnheader', { name: 'עמלת נפרעים לחודש (נטו)' })).toBeVisible();
  }
  await expect(card.getByText('שתי עמודות העמלה מוצגות נטו.')).toBeVisible();

  await mainTab.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(detailsTab).toHaveAttribute('aria-selected', 'true');
  await expect(card.getByTestId('client-card-commissions')).toBeVisible();
  await expect(card.getByTestId('client-commission-details')).toBeVisible();

  await detailsTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(mainTab).toHaveAttribute('aria-selected', 'true');

  await expect(card.locator('article.product-row').first()).toBeVisible();
  const productRow = card.locator('article.product-row').first();
  await productRow.getByRole('button', { name: /פתיחת מוצר/ }).click();
  await expect(productRow.getByLabel('יתרה צבורה')).toBeVisible();
  await productRow.getByLabel('יתרה צבורה').fill('120000');
  await card.getByRole('button', { name: 'שמירה' }).click();
  await expect(card).toBeHidden({ timeout: 30_000 });

  await page.locator('tr', { hasText: name }).getByRole('button', { name: 'פרטים' }).click();
  await expect(page.getByRole('dialog', { name: 'כרטיס לקוח' }).getByTestId('client-commission-summary')).toBeVisible();

  const dir = path.join(process.cwd(), 'e2e/artifacts');
  await mkdir(dir, { recursive: true });
  const dialog = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await dialog.screenshot({ path: path.join(dir, `client-card-commissions-main-${info.project.name}.png`) });
  await dialog.getByRole('tab', { name: 'פירוט עמלות' }).click();
  await expect(dialog.getByTestId('client-commission-details')).toBeVisible();
  await dialog.screenshot({ path: path.join(dir, `client-card-commissions-details-${info.project.name}.png`) });
});
