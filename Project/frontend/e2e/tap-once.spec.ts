import { expect, test, type Locator } from '@playwright/test';
import { fillDate, fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function doubleClick(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.evaluate((el) => {
    if (!(el instanceof HTMLElement)) return;
    el.click();
    el.click();
  });
}

test('one tap adds a second product block', async ({ page }) => {
  await page.goto('/deals');
  await expect(page.getByTestId('product-block')).toBeVisible();
  await page.getByRole('button', { name: '+ הוסף מוצר נוסף' }).click();
  await expect(page.getByTestId('product-block-2')).toBeVisible();
  await expect(page.getByTestId('product-block')).toHaveCount(1);
});

test('a double tap creates one client, one deal, and one note', async ({ page }) => {
  const stamp = Date.now().toString().slice(-7);
  const clientName = `בדיקת מגע ${stamp}`;
  const note = `הערת מגע ${stamp}`;
  const n = Number(stamp);
  const day = String((n % 27) + 1).padStart(2, '0');
  const iso = `2026-08-${day}`;
  const shown = `${day}/08/2026`;

  await page.goto('/clients');
  await page.getByRole('button', { name: 'לקוח חדש' }).click();
  const dialog = page.getByRole('dialog', { name: 'לקוח חדש' });
  await dialog.locator('#fullName').fill(clientName);
  await dialog.locator('#idNumber').fill(stamp);
  await doubleClick(dialog.getByRole('button', { name: 'הוספת לקוח' }));
  await expect(dialog).toBeHidden();
  await page.locator('#client-search').fill(clientName);
  await expect(page.getByRole('button', { name: clientName, exact: true })).toHaveCount(1);

  const row = page.locator('tr', { hasText: clientName });
  await row.getByRole('button', { name: 'פרטים' }).click();
  const clientCard = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await clientCard.locator('#edit-next-action').fill('לחזור');
  await fillDate(clientCard.locator('#edit-next-action-date').locator('xpath=ancestor::*[contains(@class,"date-field")]'), '2020-01-02');
  await clientCard.getByRole('button', { name: 'שמירה', exact: true }).click();
  await expect(page.getByText('הלקוח נשמר')).toBeVisible();
  await expect(clientCard).toBeHidden();
  await expect(row.locator('.overdue-date')).toBeVisible();
  await page.getByRole('button', { name: 'פעולה הבאה עברה' }).click();
  await expect(page.getByRole('button', { name: clientName, exact: true })).toBeVisible();
  await page.locator('#client-sort').selectOption('nextAction');
  await expect(page.getByRole('button', { name: clientName, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'הסבר על קשר אחרון' }).click();
  await expect(page.getByRole('dialog', { name: 'הסבר על קשר אחרון' })).toContainText('ציר הפעילות');
  await page.keyboard.press('Escape');

  await row.getByRole('button', { name: 'עוד פעולות', exact: true }).click();
  await page.getByRole('menuitem', { name: 'מחיקת לקוח' }).click();
  const confirm = page.getByRole('dialog', { name: 'מחיקת לקוח' });
  await confirm.getByRole('button', { name: 'מחיקה', exact: true }).click();
  await expect(page.getByRole('button', { name: clientName, exact: true })).toHaveCount(0);

  await page.goto('/deals');
  await page.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await page.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await page.locator('#productId').selectOption({ label: 'חיסכון' });
  await page.locator('#expectedAmount').fill('250000');
  await fillDateById(page, 'dealDate', iso);
  await expect(page.locator('#dealDate')).toHaveValue(day);
  await expect(page.locator('#dealDate').locator('xpath=ancestor::*[contains(@class,"date-field")]').getByRole('textbox', { name: 'חודש' })).toHaveValue('08');
  await expect(page.locator('#dealDate').locator('xpath=ancestor::*[contains(@class,"date-field")]').getByRole('textbox', { name: 'שנה' })).toHaveValue('2026');
  const form = page.locator('form.card');
  const saveDeal = form.getByRole('button', { name: 'שמירת עסקה' });
  await expect(saveDeal).toBeEnabled();
  await doubleClick(saveDeal);
  const card = page.locator('article.card', { hasText: shown }).filter({ hasText: 'לקוח בדיקה 1' });
  await expect(card).toHaveCount(1);
  await card.locator('.deal-card-accordion').click();
  await card.getByRole('button', { name: 'נקלט', exact: true }).click();
  await expect(card.locator('.chip.ok')).toHaveText('נקלט');

  await page.getByRole('button', { name: 'הערה' }).click();
  const feedback = page.getByRole('dialog', { name: 'הערה' });
  await feedback.getByLabel('מה חסר או לא עובד?').fill(note);
  await doubleClick(feedback.getByRole('button', { name: 'שלח' }));
  await expect(page.getByText('תודה, ההערה נשלחה')).toBeVisible();
  await page.goto('/settings');
  await page.getByRole('button', { name: 'הערות ושיפורים' }).click();
  await expect(page.getByText(note)).toHaveCount(1);
});

test('import and the quote answer a single tap', async ({ page }) => {
  await page.goto('/import');
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();
  await expect(page.getByText('צריך לבחור קובץ אקסל').first()).toBeVisible();

  await page.goto('/settings');
  await page.getByRole('button', { name: 'חישוב' }).click();
  await page.getByRole('button', { name: 'איך חושב?' }).click();
  await expect(page.locator('.preview p, p.error').first()).toBeVisible();
});
