import { expect, test, type Locator } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { openDealCard } from './openDeal';
import { assertNoLegacyProductName } from './textGuard';

async function tap(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  try {
    await target.click({ timeout: 3000 });
  } catch {
    await target.dispatchEvent('click');
  }
}

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test('a pending deal shows estimated scope and trailing, then נקלט clears it', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  const width = info.project.name === 'iphone' ? '390' : '1440';
  await page.goto('/deals');
  const form = page.locator('form.card');
  const toggle = form.getByTestId('intake-toggle');
  await expect(toggle.getByRole('button', { name: 'ממתין לביצוע' })).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle.getByRole('button', { name: 'כבר נקלט' })).toHaveAttribute('aria-pressed', 'false');

  const summary = page.getByTestId('pending-summary');
  await expect(summary).toBeVisible();
  const beforeCount = Number(await summary.getAttribute('data-count'));
  const beforeScope = Number(await summary.getAttribute('data-scope'));
  const beforeTrailing = Number(await summary.getAttribute('data-trailing'));

  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await fillDateById(page, 'dealDate', '2026-12-02');
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await form.locator('#expectedAmount').fill('1000000');
  await form.locator('#dealNote').fill('ניוד לבדיקה');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeEnabled();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));

  const card = page.locator('article.card', { hasText: 'ניוד לבדיקה' });
  await expect(card).toBeVisible();
  await openDealCard(card);
  await expect(card.locator('.chip.review')).toHaveText('ממתין לביצוע');
  await expect(card.getByText('היקף צפוי')).toBeVisible();
  await expect(card.getByText('נפרעים צפוי')).toBeVisible();
  await expect(card.getByText('היקף צפוי').locator('..')).toContainText('3,813.56');
  await expect(summary).toHaveAttribute('data-count', String(beforeCount + 1));
  const pendingScope = Number(await summary.getAttribute('data-scope'));
  const pendingTrailing = Number(await summary.getAttribute('data-trailing'));
  expect(pendingScope).toBeGreaterThan(beforeScope);
  expect(pendingTrailing).toBeGreaterThan(beforeTrailing);
  await expect(summary).toContainText('סכום גיוס ממתין');
  await expect(summary).toContainText('היקף צפוי נטו');
  await expect(summary).toContainText('נפרעים חודשי צפוי נטו');
  await tap(summary.getByRole('button', { name: 'איך זה מחושב' }));
  await expect(page.getByRole('dialog', { name: 'איך זה מחושב' })).toContainText('הכסף עדיין בדרך');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: `e2e/screenshots/pending-deal-${width}.png`, fullPage: true });

  await tap(card.getByRole('button', { name: 'נקלט', exact: true }));
  await expect(card.locator('.chip.ok')).toHaveText('נקלט');
  await expect(card.getByRole('button', { name: 'נקלט', exact: true })).toHaveCount(0);
  await expect(summary).toHaveAttribute('data-count', String(beforeCount));
  expect(Number(await summary.getAttribute('data-scope'))).toBeCloseTo(beforeScope, 2);
  await page.screenshot({ path: `e2e/screenshots/absorbed-deal-${width}.png`, fullPage: true });
});
