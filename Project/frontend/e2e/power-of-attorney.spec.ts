import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

async function settle(target: Locator): Promise<void> {
  await target.evaluate(async (el) => {
    const animations = el.getAnimations({ subtree: true });
    await Promise.all(animations.map((animation) => animation.finished));
  });
}

test.afterAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function createClient(page: Page, name: string, idNumber: string): Promise<void> {
  await page.getByRole('button', { name: 'לקוח חדש' }).click();
  const dialog = page.getByRole('dialog', { name: 'לקוח חדש' });
  await settle(dialog);
  await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
  await expect(dialog.getByRole('switch', { name: 'ייפוי כוח' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'הסבר על ייפוי כוח' })).toBeVisible();
  await dialog.getByRole('button', { name: 'סגירה', exact: true }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'לקוח חדש' }).click();
  const form = page.getByRole('dialog', { name: 'לקוח חדש' });
  await form.locator('#fullName').fill(name);
  await form.locator('#idNumber').fill(idNumber);
  await form.getByRole('button', { name: 'הוספת לקוח' }).click();
  await expect(form).toBeHidden();
}

test('a client row opens the card, and ייפוי כוח stays in the product accordion', async ({ page }, info) => {
  test.setTimeout(180_000);
  await runDatabaseScript('db/e2eReset.ts');
  const phone = info.project.name === 'iphone';
  const stamp = Date.now().toString().slice(-7);
  const name = phone ? `בדיקת שורה נ ${stamp}` : info.project.name === 'laptop' ? `בדיקת שורה ל ${stamp}` : `בדיקת שורה מ ${stamp}`;
  const idNumber = phone ? `81${stamp}` : info.project.name === 'laptop' ? `83${stamp}` : `82${stamp}`;
  await page.goto('/clients');
  await createClient(page, name, idNumber);
  await page.locator('#client-search').fill(name);
  const row = page.locator('tr', { hasText: name });
  await expect(row).toBeVisible();

  await row.getByRole('button', { name: 'עוד פעולות', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'מחיקת לקוח' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'כרטיס לקוח' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await row.locator('td[data-label="סטטוס"]').click();
  const card = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'סגירה', exact: true }).click();
  await expect(card).toBeHidden();

  await row.focus();
  await page.keyboard.press('Enter');
  await expect(card).toBeVisible();
  await settle(card);

  const addProduct = card.getByRole('button', { name: '+ הוסף מוצר' });
  await addProduct.evaluate((el) => {
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    if (el instanceof HTMLElement) el.click();
  });
  const added = card.locator('article.product-row').last();
  await expect(added.getByRole('switch', { name: 'ייפוי כוח' })).toBeVisible();
  await added.getByLabel('חברה').selectOption({ label: 'הפניקס' });
  await added.getByLabel('סוג מוצר').selectOption({ label: 'חיסכון' });
  await added.getByLabel('מספר פוליסה/חשבון').fill(phone ? 'POA-M' : 'POA-D');
  await added.getByLabel('יתרה צבורה').fill('80000');
  await added.getByRole('switch', { name: 'ייפוי כוח' }).click();
  await expect(added.getByTestId('power-of-attorney-badge')).toBeVisible();
  await expect(added.getByTestId('power-of-attorney-badge')).toHaveText('ייפוי כוח');
  await expect(added.getByTestId('power-of-attorney-hint')).toHaveText('ייפוי כוח בחברת ביטוח — נכלל בנפרעים החודשיים (ללא עמלת היקף)');

  await added.getByRole('button', { name: 'סגירת מוצר 1' }).click();
  await expect(added.getByLabel('יתרה צבורה')).toBeHidden();
  await expect(added.getByTestId('power-of-attorney-badge')).toBeVisible();
  await added.getByRole('button', { name: 'פתיחת מוצר 1' }).click();
  await expect(added.getByLabel('יתרה צבורה')).toBeVisible();

  await card.getByRole('button', { name: 'שמירה', exact: true }).click();
  await expect(card).toBeHidden();

  await page.reload();
  await page.locator('#client-search').fill(name);
  await expect(row).toBeVisible();
  await row.locator('td[data-label="גיל"]').click();
  await expect(card).toBeVisible();
  await settle(card);
  const saved = card.locator('article.product-row').filter({ has: page.getByTestId('power-of-attorney-badge') });
  await expect(saved.getByTestId('power-of-attorney-badge')).toBeVisible();
  await expect(saved.getByLabel('יתרה צבורה')).toBeHidden();
  await saved.getByRole('button', { name: /פתיחת מוצר/ }).click();
  await expect(saved.getByLabel('יתרה צבורה')).toBeVisible();
  await saved.getByRole('button', { name: /סגירת מוצר/ }).click();
  await expect(saved.getByLabel('יתרה צבורה')).toBeHidden();
  await saved.getByRole('button', { name: /פתיחת מוצר/ }).click();
  await expect(saved.getByLabel('יתרה צבורה')).toBeVisible();
  await expect(saved.getByRole('switch', { name: 'ייפוי כוח' })).toBeChecked();
});
