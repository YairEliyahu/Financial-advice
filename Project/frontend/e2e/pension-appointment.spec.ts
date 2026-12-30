import path from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

const shots = path.join(process.cwd(), 'e2e/artifacts');

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

const viewports = [
  { name: 'desktop', width: 1440, height: 900, date: '2026-12-22' },
  { name: 'iphone', width: 390, height: 844, date: '2026-12-23' },
] as const;

for (const viewport of viewports) {
  test(`pension appointment with a monthly contribution shows zero commission (${viewport.name} ${viewport.width})`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== viewport.name, 'each required viewport runs in its own project');
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await runDatabaseScript('db/e2eReset.ts');

    await page.goto('/deals');
    const form = page.locator('form.card');
    await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
    await fillDateById(page, 'dealDate', viewport.date);
    await form.locator('#manufacturerId').selectOption({ label: 'אלטשולר שחם' });
    await form.locator('#productId').selectOption({ label: 'פנסיה' });
    await form.locator('#variantId').selectOption({ label: 'קרן פנסיה מקיפה' });
    await tap(form.getByRole('button', { name: 'הפקדה חודשית' }));
    await form.locator('#monthlyDeposit').fill('5645');

    const preview = form.locator('.quote-preview');
    await expect(preview.getByText('2,009.24').first()).toBeVisible();

    await form.locator('#dealKind').selectOption({ label: 'מינוי סוכן' });
    await expect(form.getByText('מינוי סוכן על פנסיה: אין עמלה').first()).toBeVisible();
    await expect(preview.getByText('מינוי סוכן על פנסיה: אין עמלה').first()).toBeVisible();
    await expect(form).not.toContainText('שכר בסיס (נפרעים) משולם');
    await expect(preview).not.toContainText('2,009.24');
    await expect(preview).not.toContainText('4,741.80');
    await expect(preview).not.toContainText('הפרשה שוטפת לפנסיה');
    await expect(preview).not.toContainText(/אין כלל|לא הוגדר|ממתין להחלטת היועץ/);
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(shots, `pension-appointment-preview-${viewport.width}.png`),
      fullPage: true,
    });

    const save = form.getByRole('button', { name: 'שמירת עסקה' });
    await expect(save).toBeEnabled();
  });
}
