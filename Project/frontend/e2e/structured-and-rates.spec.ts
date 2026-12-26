import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';
import { viewportFor } from './layout';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function rates(page: Page): Promise<Array<{ productName: string; kind: string; rateValue: string | null }>> {
  return page.evaluate(async () => {
    const versions = await fetch('/api/settings/versions', { credentials: 'include' }).then((response) => response.json());
    const open = (versions.versions as Array<{ id: string; validTo: string | null }>).find((version) => version.validTo == null);
    if (!open) throw new Error('אין גרסה פתוחה');
    const detail = await fetch(`/api/settings/versions/${open.id}`, { credentials: 'include' }).then((response) => response.json());
    return (detail.rates as Array<{ productName: string; kind: string; rateValue: string | null }>).map((rate) => ({
      productName: rate.productName,
      kind: rate.kind,
      rateValue: rate.rateValue,
    }));
  });
}

test('structured product form and rate units', async ({ page }, info) => {
  const phone = info.project.name === 'iphone';
  await page.setViewportSize(viewportFor(info.project.name));
  await runDatabaseScript('db/e2eReset.ts');

  await page.goto('/deals');
  const form = page.locator('form.card');
  await fillDateById(page, 'dealDate', '2026-12-18');
  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await form.locator('#productId').selectOption({ label: 'מוצר מובנה' });
  await expect(form.locator('#manufacturerId')).toHaveValue(/.+/);
  await expect(form.getByRole('button', { name: 'הפקדה חודשית' })).toBeDisabled();
  await expect(form.locator('#policyNumber')).toHaveCount(0);
  await expect(form.locator('#issuanceFee')).toBeVisible();
  await form.locator('#expectedAmount').fill('1000000');
  await form.locator('#issuanceFee').fill('2.99');
  await expect(form.getByTestId('issuance-fee-error')).toHaveText('עמלת הנפקה מינימלית למוצר מובנה היא 3%');
  await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeDisabled();
  await form.locator('#issuanceFee').fill('4.25');
  await expect(form.getByText('8,103.81').first()).toBeVisible();
  await expect(form.getByText('שכר בסיס (נפרעים): 0 ₪')).toBeVisible();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  const card = page.locator('article.card', { hasText: '18/12/2026' });
  await expect(card.getByText('8,103.81').first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText('מוצר מנוהל');

  await page.goto('/settings#rates');
  await page.getByRole('button', { name: 'תעריפים' }).click();
  await expect(page.locator('body')).not.toContainText('מוצר מנוהל');
  const before = await rates(page);
  const portfolio = before.filter((rate) => rate.productName === 'ניהול תיקים' && rate.kind === 'trailing').map((rate) => rate.rateValue);
  expect(portfolio.length).toBeGreaterThan(0);
  const row = page.locator('tr', { hasText: 'ניהול תיקים' }).filter({ hasText: 'שכר בסיס' }).first();
  await row.getByRole('group', { name: 'תקופה' }).getByRole('button', { name: 'שנתי' }).click();
  await row.getByRole('group', { name: 'בסיס' }).getByRole('button', { name: 'ברוטו' }).click();
  const rateInput = row.locator('input').first();
  await expect(rateInput).toHaveValue('0.35');
  await expect(row.getByTestId('rate-save-preview')).toHaveText('יישמר: 0.35% שנתי ברוטו (= 0.0111% חודשי נטו)');
  await expect(row.getByText('0.35% שנתי ברוטו, לפני מטה, חלק שותף ומע״מ')).toBeVisible();
  await tap(row.getByRole('button', { name: 'שמירה' }));
  await expect(page.getByRole('dialog', { name: 'התעריף שהוזן גבוה מהרגיל — ודא שבחרת חודשי/שנתי נכון' })).toHaveCount(0);
  await expect(row.getByRole('status')).toContainText('נשמר: 0.35% שנתי ברוטו');
  await expect(row.getByRole('status')).toContainText('חודשי נטו');
  await expect(row.getByRole('group', { name: 'תקופה' }).getByRole('button', { name: 'שנתי' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rateInput).toHaveValue('0.35');
  const after = await rates(page);
  expect(after.filter((rate) => rate.productName === 'ניהול תיקים' && rate.kind === 'trailing').map((rate) => rate.rateValue)).toEqual(portfolio);
});
