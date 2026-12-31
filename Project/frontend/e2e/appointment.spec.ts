import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function trailingShekels(page: Page): Promise<number> {
  const row = page.locator('.quote-preview .deal-card-amounts p', { hasText: 'עמלת נפרעים לחודש (נטו)' }).first();
  await expect(row).toBeVisible();
  const text = await row.innerText();
  const match = text.match(/([\d,]+(?:\.\d+)?)\s*₪/);
  if (!match?.[1]) throw new Error('missing trailing amount');
  return Number(match[1].replaceAll(',', ''));
}

test('appointment kinds quote trailing and save', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  const width = page.viewportSize()?.width ?? 0;
  expect([1440, 1280, 390]).toContain(width);

  await page.goto('/deals');
  const form = page.locator('form.card');
  const kind = form.locator('#dealKind');
  await expect(kind.locator('option', { hasText: /^מינוי סוכן$/ })).toHaveCount(1);
  await expect(kind.locator('option', { hasText: /^מינוי סוכן \(ארבע עונות\)$/ })).toHaveCount(1);
  await expect(kind).not.toContainText('ללא העברה');

  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await fillDateById(page, 'dealDate', '2026-06-01');
  await kind.selectOption({ label: 'מינוי סוכן (ארבע עונות)' });
  const origin = form.getByTestId('inheritance-origin');
  await expect(origin.getByText('ירושה – ניוד')).toBeVisible();
  await expect(origin.getByText('ירושה – מינוי סוכן')).toBeVisible();
  await expect(origin.getByText('נפרעים גם בבתי השקעות וגם בחברות ביטוח')).toBeVisible();
  await expect(origin.getByText('נפרעים בחברות ביטוח בלבד')).toBeVisible();

  await form.locator('#manufacturerId').selectOption({ label: 'אלטשולר שחם' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await form.locator('#expectedAmount').fill('1000000');

  await origin.getByRole('radio', { name: /ירושה – ניוד/ }).check();
  await expect.poll(() => trailingShekels(page)).toBeGreaterThan(0);

  await origin.getByRole('radio', { name: /ירושה – מינוי סוכן/ }).check();
  await expect.poll(() => trailingShekels(page)).toBe(0);

  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await expect.poll(() => trailingShekels(page)).toBeGreaterThan(0);
  await origin.getByRole('radio', { name: /ירושה – ניוד/ }).check();
  await expect.poll(() => trailingShekels(page)).toBeGreaterThan(0);

  await page.screenshot({ path: `e2e/screenshots/appointment-${info.project.name}.png`, fullPage: true });
  await form.getByRole('button', { name: 'שמירת עסקה' }).click();
  const saved = page.locator('article.card', { hasText: 'מינוי סוכן (ארבע עונות)' }).first();
  await expect(saved).toBeVisible();
  await expect(saved).toContainText('ירושה – ניוד');
  await expect(page.getByText('מינוי סוכן ללא העברה')).toHaveCount(0);
});
