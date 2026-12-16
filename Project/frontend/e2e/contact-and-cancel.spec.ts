import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.click();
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

async function openCount(page: Page): Promise<number> {
  const link = page.getByRole('link', { name: /עסקאות פתוחות/ });
  const text = await link.locator('strong').innerText();
  return Number(text.replace(/[^\d]/g, ''));
}

test('client details save the next contact and a logged contact updates the list', async ({ page }) => {
  const stamp = Date.now().toString().slice(-7);
  const clientName = `בדיקת קשר ${stamp}`;
  const nextText = `לחזור ${stamp.slice(-4)}`;

  await page.goto('/clients');
  await tap(page.getByRole('button', { name: 'לקוח חדש' }));
  const created = page.getByRole('dialog', { name: 'לקוח חדש' });
  await created.locator('#fullName').fill(clientName);
  await created.locator('#idNumber').fill(stamp);
  await tap(created.getByRole('button', { name: 'הוספת לקוח' }));
  await expect(created).toBeHidden();

  await page.locator('#client-search').fill(clientName);
  const row = page.locator('tr', { hasText: clientName });
  await expect(row).toBeVisible();
  await tap(row.getByRole('button', { name: 'פרטים' }));
  const card = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(card.locator('#edit-last')).toHaveCount(0);
  await expect(card.locator('#edit-next')).toHaveCount(0);
  await card.locator('#edit-next-action').fill(nextText);
  await fillDate(card.locator('#edit-next-action-date').locator('xpath=ancestor::*[contains(@class,"date-field")]'), '2027-01-15');
  await tap(card.getByRole('button', { name: 'שמירה', exact: true }));
  await expect(page.getByText('הלקוח נשמר')).toBeVisible();
  await expect(card).toBeHidden();

  await page.reload();
  await page.locator('#client-search').fill(clientName);
  await expect(row.getByRole('textbox', { name: 'פעולה הבאה', exact: true })).toHaveValue(nextText);
  await expect(row.getByLabel('תאריך לפעולה הבאה', { exact: true })).toHaveValue('2027-01-15');

  await tap(row.getByRole('button', { name: 'פרטים' }));
  await expect(card.locator('#edit-next-action')).toHaveValue(nextText);
  const nextDate = card.locator('#edit-next-action-date').locator('xpath=ancestor::*[contains(@class,"date-field")]');
  await expect(nextDate.getByRole('textbox', { name: 'יום' })).toHaveValue('15');
  await expect(nextDate.getByRole('textbox', { name: 'שנה' })).toHaveValue('2027');

  await tap(card.getByRole('button', { name: 'רשום קשר' }));
  await fillDate(card.locator('#contact-date').locator('xpath=ancestor::*[contains(@class,"date-field")]'), '2020-03-04');
  await card.locator('#contact-note').fill('שיחה');
  await tap(card.getByRole('button', { name: 'שמירת הקשר' }));
  await expect(page.getByText('הקשר נרשם')).toBeVisible();
  await expect(card.getByTestId('timeline-last-contact')).toContainText('04/03/2020');
  await expect(card.getByText('נרשם קשר: שיחה')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect(row.locator('td[data-label="קשר אחרון"]')).toContainText('04/03/2020');
  await page.reload();
  await page.locator('#client-search').fill(clientName);
  await expect(row.locator('td[data-label="קשר אחרון"]')).toContainText('04/03/2020');
  await expect(row.getByRole('textbox', { name: 'פעולה הבאה', exact: true })).toHaveValue(nextText);

  await row.getByRole('button', { name: 'עוד פעולות', exact: true }).click();
  await page.getByRole('menuitem', { name: 'מחיקת לקוח' }).click();
  await page.getByRole('dialog', { name: 'מחיקת לקוח' }).getByRole('button', { name: 'מחיקה', exact: true }).click();
  await expect(page.getByRole('button', { name: clientName, exact: true })).toHaveCount(0);
});

test('cancelling an expected deal leaves the pending list once', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'צינור עסקאות' })).toBeVisible();
  const before = await openCount(page);

  await page.goto('/expected?status=expected');
  await expect(page.getByRole('heading', { name: 'עסקאות בדרך' })).toBeVisible();
  await tap(page.getByRole('button', { name: 'הוסף עסקה צפויה' }));
  const form = page.getByRole('dialog', { name: 'הוסף עסקה צפויה' });
  await form.locator('#expected-client').selectOption({ label: 'לקוח בדיקה 1' });
  const tick = Date.now();
  const day = String((tick % 27) + 1).padStart(2, '0');
  const month = String((Math.floor(tick / 97) % 12) + 1).padStart(2, '0');
  const year = String(2031 + (Math.floor(tick / 1000) % 50));
  const shown = `${day}/${month}/${year}`;
  const mine = page.locator('tbody tr', { hasText: shown });
  await expect(mine).toHaveCount(0);
  await fillDate(form.locator('#expected-date').locator('xpath=ancestor::*[contains(@class,"date-field")]'), `${year}-${month}-${day}`);
  await form.locator('#expected-company').selectOption({ label: 'הכשרה' });
  await form.locator('#expected-product').selectOption({ label: 'חיסכון' });
  await form.getByRole('button', { name: 'הפקדה חד-פעמית (כולל ניוד)' }).click();
  await form.locator('#expected-amount').fill('1000000');
  await expect(form.getByText('3,050.85').first()).toBeVisible();
  await tap(form.getByRole('button', { name: 'שמירת עסקה צפויה' }));
  await expect(form).toBeHidden();
  await expect(mine).toHaveCount(1);

  const row = mine;
  const cancel = row.getByRole('button', { name: 'ביטול', exact: true });
  await cancel.scrollIntoViewIfNeeded();
  const hit = await cancel.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return el === top || el.contains(top);
  });
  expect(hit).toBe(true);
  await tap(cancel);
  const confirm = page.getByRole('dialog', { name: 'ביטול עסקה' });
  await expect(confirm).toBeVisible();
  const approve = confirm.getByRole('button', { name: 'אישור ביטול' });
  await approve.evaluate((el) => {
    if (!(el instanceof HTMLElement)) return;
    el.click();
    el.click();
  });
  await expect(page.getByText('העסקה בוטלה')).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(mine).toHaveCount(0);

  await page.getByRole('button', { name: 'בוטלה', exact: true }).click();
  await expect(page.locator('tbody tr', { hasText: shown }).filter({ hasText: 'בוטלה' }).first()).toBeVisible();

  await page.goto('/deals');
  await expect(page.getByTestId('pending-summary')).toBeVisible();
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'צינור עסקאות' })).toBeVisible();
  await expect.poll(async () => openCount(page)).toBe(before);
});
