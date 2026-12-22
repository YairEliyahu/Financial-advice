import { expect, test, type Locator, type Page } from '@playwright/test';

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
  await target.scrollIntoViewIfNeeded();
  try {
    await target.click({ timeout: 3000 });
  } catch {
    await target.dispatchEvent('click');
  }
}

async function shot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
  });
  await page.screenshot({ path: `e2e/artifacts/${name}.png`, fullPage: true, animations: 'disabled' });
}

test('product-group targets, follow-ups, and the dashboard', async ({ page }, info) => {
  const phone = info.project.name === 'iphone';
  const suffix = phone ? 'iphone' : 'desktop';

  await page.goto('/targets');
  await expect(page.getByRole('heading', { name: 'יעדים חודשיים' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'שם גמל להשקעה – הוראת קבע' })).toBeVisible();
  await expect(page.getByText('סה״כ')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('גמל להשקעה שוטף');
  await shot(page, `targets-${suffix}`);

  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'פולואפים' })).toBeVisible();
  await page.locator('#follow-client').click();
  await page.locator('#follow-client').fill('לקוח בדיקה 1');
  await page.getByRole('option', { name: 'לקוח בדיקה 1' }).click();
  await fillDateById(page, 'follow-meeting', '2026-12-08');
  await page.locator('#follow-potential').fill('250000');
  await page.locator('#follow-note').fill('לחזור עם מסמכים');
  await tap(page.getByRole('button', { name: 'שמירת פולואפ' }));
  const row = page.locator('tr', { hasText: 'לקוח בדיקה 1' }).first();
  await expect(row).toBeVisible();
  await tap(row.getByRole('link', { name: 'סגר' }));
  await expect(page).toHaveURL(/followUp=/);
  await expect(page.locator('#clientId')).not.toHaveValue('');
  await expect(page.locator('#expectedAmount')).toHaveValue('250000');
  await page.goto('/today');
  await tap(row.getByRole('button', { name: 'לא סגר' }));
  await expect(row).toHaveClass(/follow-up-lost/);
  await tap(page.getByRole('button', { name: 'לא סגר', exact: true }));
  await expect(row).toBeVisible();
  await expect(row).toHaveClass(/follow-up-lost/);
  await shot(page, `today-${suffix}`);

  await page.goto('/dashboard');
  await expect(page.locator('article.targets-card')).toContainText('הוראת קבע');
  await expect(page.getByRole('link', { name: /פולואפים/ })).toBeVisible();
  await shot(page, `dashboard-${suffix}`);
});
