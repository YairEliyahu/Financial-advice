import path from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { openDealCard } from './openDeal';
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
  { name: 'desktop', width: 1440, height: 900, date: '2026-12-20' },
  { name: 'iphone', width: 390, height: 844, date: '2026-12-21' },
] as const;

for (const viewport of viewports) {
  test(`both deposits count monthly commission once as scope (${viewport.name} ${viewport.width})`, async ({ page }, info) => {
    test.skip(info.project.name !== viewport.name, 'each required viewport runs in its own project');
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await runDatabaseScript('db/e2eReset.ts');

    await page.goto('/deals');
    const form = page.locator('form.card');
    await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
    await fillDateById(page, 'dealDate', viewport.date);
    await form.locator('#manufacturerId').selectOption({ label: 'אלטשולר שחם' });
    await form.locator('#productId').selectOption({ label: 'גמל להשקעה' });
    await tap(form.getByRole('button', { name: 'שתיהן' }));
    await form.locator('#expectedAmount').fill('136000');
    await form.locator('#monthlyDeposit').fill('5000');

    const preview = form.locator('.quote-preview');
    await preview.scrollIntoViewIfNeeded();
    await expect(preview.getByText('1,507.12').first()).toBeVisible();
    await tap(preview.locator('.quote-breakdown-toggle'));
    await expect(preview.getByText('3,952.00').first()).toBeVisible();
    await expect(form.getByText('היקף על הפקדה חד-פעמית / ניוד').first()).toBeVisible();
    await expect(form.getByText('היקף על הפקדה חודשית').first()).toBeVisible();
    await expect(form.getByText('סה״כ היקף נטו').first()).toBeVisible();
    await expect(preview).not.toContainText('עמלת הפקדות');

    await page.screenshot({
      path: path.join(shots, `monthly-scope-both-preview-${viewport.width}.png`),
      fullPage: true,
    });

    await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeEnabled();
    await tap(form.getByRole('button', { name: 'שמירת עסקה' }));

    const card = page.locator('article.card', { hasText: 'גמל להשקעה' }).filter({ hasText: '1,507.12' }).first();
    await expect(card).toBeVisible();
    await expect(card.getByText('הפקדה חודשית והפקדה חד-פעמית').first()).toBeVisible();
    await expect(card).not.toContainText('עמלת הפקדות');
    await openDealCard(card);

    await tap(card.locator('.quote-breakdown-toggle'));
    await expect(card.getByText('היקף על הפקדה חד-פעמית / ניוד').first()).toBeVisible();
    await expect(card.getByText('היקף על הפקדה חודשית').first()).toBeVisible();
    await expect(card.getByText('סה״כ היקף נטו').first()).toBeVisible();

    await page.screenshot({
      path: path.join(shots, `monthly-scope-both-card-${viewport.width}.png`),
      fullPage: true,
    });
  });

  test(`an appointment with both deposits shows no scope and still saves (${viewport.name} ${viewport.width})`, async ({ page }, info) => {
    test.skip(info.project.name !== viewport.name, 'each required viewport runs in its own project');
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await runDatabaseScript('db/e2eReset.ts');

    await page.goto('/deals');
    const form = page.locator('form.card');
    await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
    await fillDateById(page, 'dealDate', viewport.date);
    await form.locator('#manufacturerId').selectOption({ label: 'אלטשולר שחם' });
    await form.locator('#productId').selectOption({ label: 'גמל להשקעה' });
    await tap(form.getByRole('button', { name: 'שתיהן' }));
    await form.locator('#expectedAmount').fill('136000');
    await form.locator('#monthlyDeposit').fill('5000');
    const preview = form.locator('.quote-preview');
    await expect(preview.getByText('1,507.12').first()).toBeVisible();

    await form.locator('#dealKind').selectOption({ label: 'מינוי סוכן' });
    await expect(preview.getByText('מינוי סוכן בבית השקעות: אין עמלת היקף, אין גיוס ואין שכר בסיס').first()).toBeVisible();
    await expect(preview).not.toContainText('1,507.12');
    await expect(preview).not.toContainText('1,144.07');
    await expect(preview).not.toContainText('היקף על הפקדה חודשית');
    await expect(preview).not.toContainText(/אין כלל|לא הוגדר/);
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(shots, `appointment-both-preview-${viewport.width}.png`), fullPage: true });

    const save = form.getByRole('button', { name: 'שמירת עסקה' });
    await expect(save).toBeEnabled();
    await tap(save);
    const card = page.locator('article.card', { hasText: 'מינוי סוכן' }).filter({ hasText: 'גמל להשקעה' }).first();
    await expect(card).toBeVisible();
    await expect(card).not.toContainText('1,144.07');
    await expect(card).not.toContainText('היקף על הפקדה חודשית');
    await page.screenshot({ path: path.join(shots, `appointment-both-card-${viewport.width}.png`), fullPage: true });
  });
}
