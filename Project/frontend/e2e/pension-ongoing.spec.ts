import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertNoLegacyProductName } from './textGuard';
import { viewportFor } from './layout';

const shots = path.join(process.cwd(), 'e2e/artifacts');

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function openTip(page: Page, row: Locator, fileName: string): Promise<void> {
  const button = row.getByRole('button', { name: 'איך זה מחושב' });
  await tap(button);
  const dialog = page.getByRole('dialog', { name: 'איך זה מחושב' });
  await expect(dialog).toHaveText('עמלה חד-פעמית: הפקדה חודשית × 12 × אחוז ÷ 2 ÷ מע״מ');
  await page.screenshot({ path: path.join(shots, fileName) });
}

test('pension contribution help shows the annualized formula', async ({ page }, info) => {
  const iphone = info.project.name === 'iphone';
  const viewport = viewportFor(info.project.name);
  const width = viewport.width;
  await page.setViewportSize(viewport);

  await page.goto('/deals');
  const form = page.locator('form.card');
  await tap(form.getByRole('button', { name: 'הפקדה חודשית' }));
  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await form.locator('#manufacturerId').selectOption({ label: 'אלטשולר שחם' });
  await form.locator('#productId').selectOption({ label: 'פנסיה' });
  await form.locator('#variantId').selectOption({ label: 'קרן פנסיה מקיפה' });
  await form.locator('#monthlyDeposit').fill('5645');
  await expect(form.getByText('2,009.24').first()).toBeVisible();
  await expect(form.getByText('67,740.00').first()).toBeVisible();
  await expect(form.getByText('4,741.80').first()).toBeVisible();
  await expect(form.getByText('2,370.90').first()).toBeVisible();
  await expect(form).not.toContainText('ממתין להחלטת היועץ');
  const dealRow = form.locator('p', { hasText: 'הפרשה שוטפת לפנסיה' });
  await openTip(page, dealRow, `pension-helptip-deal-${width}.png`);

  await page.goto('/agreement');
  const agreementRow = page.locator('li', { hasText: 'קרן פנסיה מקיפה' }).first();
  await expect(agreementRow).toBeVisible();
  await openTip(page, agreementRow, `pension-helptip-agreement-${width}.png`);
});
