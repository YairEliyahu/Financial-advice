import { expect, test, type Locator } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

function parseIls(text: string): number {
  const match = text.replace(/\s/g, '').match(/-?[\d,]+(?:\.\d+)?/);
  if (!match) throw new Error(`missing amount in ${text}`);
  return Number(match[0].replaceAll(',', ''));
}

test('deal form shows ניוד and the dashboard raise card includes it', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  const width = page.viewportSize()?.width ?? 0;
  expect([1440, 1280, 390]).toContain(width);

  await page.goto('/deals');
  const form = page.locator('form.card');
  const kind = form.locator('#dealKind');
  await expect(kind.locator('option', { hasText: /^ניוד$/ })).toHaveCount(1);
  await expect(page.locator('body')).not.toContainText('פנימי');
  await expect(kind).not.toContainText('פנימי');

  await page.goto('/dashboard?month=2026-12');
  const raiseCard = page.locator('article.kpi', { has: page.getByRole('heading', { name: 'גיוס נטו החודש' }) });
  await expect(raiseCard).toBeVisible();
  const before = parseIls(await raiseCard.locator('.kpi-value').innerText());

  await page.goto('/deals');
  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await fillDateById(page, 'dealDate', '2026-12-09');
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await kind.selectOption({ label: 'ניוד' });
  await form.locator('#expectedAmount').fill('1000000');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('פנימי');
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  const card = page.locator('article.card', { hasText: '09/12/2026' });
  await expect(card.getByText('ניוד').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('פנימי');

  await page.goto('/dashboard?month=2026-12');
  await expect(raiseCard).toBeVisible();
  const after = parseIls(await raiseCard.locator('.kpi-value').innerText());
  expect(after).toBe(before + 1_000_000);
  await expect(page.locator('body')).not.toContainText('פנימי');
  await page.screenshot({ path: `e2e/screenshots/niyud-raise-${info.project.name}.png`, fullPage: true });
});
