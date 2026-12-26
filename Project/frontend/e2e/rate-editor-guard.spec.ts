import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues, viewportFor } from './layout';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
  await runDatabaseScript('db/e2eReset.ts');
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

test('trailing rate editor confirms units and blocks a 12× monthly mistake', async ({ page }, info) => {
  const phone = info.project.name === 'iphone';
  await page.setViewportSize(viewportFor(info.project.name));
  await runDatabaseScript('db/e2eReset.ts');

  await page.goto('/settings#rates');
  await page.getByRole('button', { name: 'תעריפים' }).click();
  const row = page.locator('tr', { hasText: 'ניהול תיקים' }).filter({ hasText: 'שכר בסיס' }).first();
  await expect(row).toBeVisible();

  const cluster = row.locator('.rate-value-cluster');
  const rateInput = cluster.locator('input').first();
  const period = cluster.getByRole('group', { name: 'תקופה' });
  const basis = cluster.getByRole('group', { name: 'בסיס' });
  await expect(rateInput).toBeVisible();
  await expect(period.getByRole('button', { name: 'חודשי' })).toBeVisible();
  await expect(period.getByRole('button', { name: 'שנתי' })).toBeVisible();
  await expect(basis.getByRole('button', { name: 'נטו' })).toBeVisible();
  await expect(basis.getByRole('button', { name: 'ברוטו' })).toBeVisible();
  await expect(cluster.getByText('תקופה')).toBeVisible();
  await expect(cluster.getByText('בסיס')).toBeVisible();

  const inputBox = await rateInput.boundingBox();
  const periodBox = await period.boundingBox();
  expect(inputBox).toBeTruthy();
  expect(periodBox).toBeTruthy();
  const gap = Math.max(0, (periodBox?.y ?? 0) - ((inputBox?.y ?? 0) + (inputBox?.height ?? 0)));
  expect(gap).toBeLessThan(80);

  const preview = row.getByTestId('rate-save-preview');
  await expect(preview).toContainText('יישמר:');
  await expect(preview).toContainText('שנתי ברוטו');
  await expect(preview).toContainText('חודשי נטו');

  const before = await rates(page);
  const portfolio = before.filter((rate) => rate.productName === 'ניהול תיקים' && rate.kind === 'trailing').map((rate) => rate.rateValue);

  await tap(period.getByRole('button', { name: 'חודשי' }));
  await tap(basis.getByRole('button', { name: 'ברוטו' }));
  await rateInput.fill('0.35');
  await expect(preview).toHaveText('יישמר: 4.2% שנתי ברוטו (= 0.2669% חודשי נטו)');

  await tap(row.getByRole('button', { name: 'שמירה' }));
  const dialog = page.getByRole('dialog', { name: 'התעריף שהוזן גבוה מהרגיל — ודא שבחרת חודשי/שנתי נכון' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('התעריף שהוזן גבוה מהרגיל — ודא שבחרת חודשי/שנתי נכון');
  await expect(dialog).toContainText('יישמר: 4.2% שנתי ברוטו (= 0.2669% חודשי נטו)');
  await expect(row.getByRole('status')).toHaveCount(0);

  const dialogIssues = await collectLayoutIssues(page, { tapTargets: phone });
  expect(dialogIssues, formatLayoutIssues(dialogIssues)).toEqual([]);

  await tap(dialog.getByRole('button', { name: 'ביטול' }));
  await expect(dialog).toHaveCount(0);
  const afterCancel = await rates(page);
  expect(afterCancel.filter((rate) => rate.productName === 'ניהול תיקים' && rate.kind === 'trailing').map((rate) => rate.rateValue)).toEqual(portfolio);

  await tap(row.getByRole('button', { name: 'שמירה' }));
  await expect(dialog).toBeVisible();
  await tap(dialog.getByRole('button', { name: 'שמירה בכל זאת' }));
  await expect(row.getByRole('status')).toContainText('נשמר:');
  const afterConfirm = await rates(page);
  expect(
    afterConfirm
      .filter((rate) => rate.productName === 'ניהול תיקים' && rate.kind === 'trailing')
      .map((rate) => Number(rate.rateValue)),
  ).toContain(0.042);

  await tap(period.getByRole('button', { name: 'שנתי' }));
  await tap(basis.getByRole('button', { name: 'ברוטו' }));
  await rateInput.fill('0.35');
  await tap(row.getByRole('button', { name: 'שמירה' }));
  await expect(page.getByRole('dialog', { name: 'התעריף שהוזן גבוה מהרגיל — ודא שבחרת חודשי/שנתי נכון' })).toHaveCount(0);
  await expect(row.getByRole('status')).toContainText('נשמר: 0.35% שנתי ברוטו');
  const restored = await rates(page);
  expect(restored.filter((rate) => rate.productName === 'ניהול תיקים' && rate.kind === 'trailing').map((rate) => rate.rateValue)).toEqual(portfolio);

  const issues = await collectLayoutIssues(page, { tapTargets: phone });
  expect(issues, formatLayoutIssues(issues)).toEqual([]);
});
