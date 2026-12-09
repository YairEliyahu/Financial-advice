import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues } from './layout';

const shots = path.join(process.cwd(), 'e2e/artifacts');

async function layout(page: Page, tapTargets: boolean): Promise<void> {
  const issues = await collectLayoutIssues(page, { tapTargets });
  expect(issues, formatLayoutIssues(issues)).toEqual([]);
}

test('agreement and rates fit on desktop and iPhone', async ({ page }, info) => {
  const iphone = info.project.name === 'iphone';
  await page.setViewportSize({ width: iphone ? 390 : 1440, height: iphone ? 844 : 900 });
  await page.goto('/agreement');
  await expect(page.getByRole('heading', { name: 'גרסת הסכם' })).toBeVisible();
  await expect(page.getByText('מנורה · פוליסת חיסכון')).toBeVisible();
  await expect(page.getByLabel('תקופה')).toBeVisible();
  await expect(page.getByLabel('בסיס')).toBeVisible();
  await expect(page.getByText('0.018% חודשי נטו על ₪1,000,000 = ₪180 בחודש לכיסך')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('0.5000');
  await expect(page.locator('body')).not.toContainText('0.004');
  await page.screenshot({ path: path.join(shots, `agreement-${iphone ? 'iphone' : 'desktop'}.png`), fullPage: true });
  await expect(page.getByLabel('מע״מ')).toBeVisible();
  await expect(page.getByLabel('הוצאות מטה')).toBeVisible();
  await expect(page.getByLabel('חלק היועץ')).toBeVisible();
  await expect(page.getByLabel('זיכוי רכב')).toBeVisible();
  await expect(page.getByText('הזנה ידנית')).toHaveCount(0);
  await layout(page, iphone);

  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'החלטות' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'החלטות שנסגרו' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('0.5000');
  await expect(page.locator('body')).not.toContainText('0.004');
  await page.screenshot({ path: path.join(shots, `settings-decisions-${iphone ? 'iphone' : 'desktop'}.png`), fullPage: true });
  const ratesTab = page.getByRole('button', { name: 'תעריפים' });
  await ratesTab.scrollIntoViewIfNeeded();
  await ratesTab.dispatchEvent('click');
  await expect(page.getByLabel('תקופה').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'תעריפים' })).toBeVisible();
  await expect(page.getByText('₪ למיליון').first()).toBeVisible();
  await layout(page, iphone);
});

test('cancel and restore a product from the client card', async ({ page }, info) => {
  await runDatabaseScript('db/e2eDashboardHoldings.ts');
  const iphone = info.project.name === 'iphone';
  await page.setViewportSize({ width: iphone ? 390 : 1440, height: iphone ? 844 : 900 });
  await page.goto('/clients');
  const row = page.locator('tr', { hasText: 'לקוח בדיקה 1' });
  await row.getByRole('button', { name: 'פרטים' }).dispatchEvent('click');
  const dialog = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  const cancel = dialog.getByRole('button', { name: 'ביטול מוצר' }).first();
  await cancel.scrollIntoViewIfNeeded();
  if (iphone) await cancel.dispatchEvent('click');
  else await cancel.click();
  await expect(dialog.getByText(/קלאוובק צפוי/)).toBeVisible();
  await dialog.screenshot({ path: path.join(shots, `cancel-product-${iphone ? 'iphone' : 'desktop'}.png`) });
  const confirm = dialog.getByRole('button', { name: 'אישור ביטול' });
  if (iphone) await confirm.dispatchEvent('click');
  else await confirm.click();
  await expect(dialog.getByRole('button', { name: 'שחזור מוצר' }).first()).toBeVisible();
  await layout(page, iphone);
  const restore = dialog.getByRole('button', { name: 'שחזור מוצר' }).first();
  if (iphone) await restore.dispatchEvent('click');
  else await restore.click();
  await expect(dialog.getByRole('button', { name: 'ביטול מוצר' }).first()).toBeVisible();
  await page.goto('/deals');
  await expect(page.getByText('שכר בסיס (נפרעים) כולל מע״מ').first()).toBeVisible();
  await expect(page.getByText('שכר בסיס (נפרעים) נטו').first()).toBeVisible();
  await page.screenshot({ path: path.join(shots, `deals-${iphone ? 'iphone' : 'desktop'}.png`), fullPage: true });
});
