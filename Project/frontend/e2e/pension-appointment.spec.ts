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

/** Exact option text — string labels are substring matches and would also hit ארבע עונות. */
async function selectExact(select: Locator, label: string): Promise<void> {
  const option = select.locator('option').filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
  await expect(option).toHaveCount(1);
  const value = await option.getAttribute('value');
  if (!value) throw new Error(`missing value for ${label}`);
  await select.selectOption(value);
  await expect(select).toHaveValue(value);
}

const viewports = [
  { name: 'desktop', width: 1440, height: 900, date: '2026-12-22', clientId: '920000101' },
  { name: 'iphone', width: 390, height: 844, date: '2026-12-23', clientId: '920000102' },
] as const;

const note = 'מינוי סוכן על פנסיה: אין עמלה';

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

    await selectExact(form.locator('#dealKind'), 'מינוי סוכן');
    await expect(form.getByText(note).first()).toBeVisible();
    await expect(preview.getByText(note).first()).toBeVisible();
    await expect(form).not.toContainText('שכר בסיס (נפרעים) משולם');
    await expect(form).not.toContainText('נפרעים גם');
    await expect(form).not.toContainText('נפרעים בחברות');
    await expect(preview).not.toContainText('2,009.24');
    await expect(preview).not.toContainText('4,741.80');
    await expect(preview).not.toContainText('הפרשה שוטפת לפנסיה');
    await expect(preview).not.toContainText(/אין כלל|לא הוגדר|ממתין להחלטת היועץ|חסר כלל נפרעים/);
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(shots, `pension-appointment-preview-${viewport.width}.png`),
      fullPage: true,
    });

    const save = form.getByRole('button', { name: 'שמירת עסקה' });
    await expect(save).toBeEnabled();
  });

  test(`pension four seasons help text never mentions trailing (${viewport.name} ${viewport.width})`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== viewport.name, 'each required viewport runs in its own project');
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await runDatabaseScript('db/e2eReset.ts');

    await page.goto('/deals');
    const form = page.locator('form.card');
    await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
    await fillDateById(page, 'dealDate', viewport.date);
    await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
    await form.locator('#productId').selectOption({ label: 'פנסיה' });
    await form.locator('#variantId').selectOption({ label: 'ניוד צבירה' });
    await tap(form.getByRole('button', { name: 'הפקדה חד-פעמית (כולל ניוד)' }));
    await form.locator('#expectedAmount').fill('1000000');
    await selectExact(form.locator('#dealKind'), 'מינוי סוכן (ארבע עונות)');

    const origin = form.getByTestId('inheritance-origin');
    await expect(origin).toBeVisible();
    await expect(origin.getByText(note)).toHaveCount(2);
    await expect(origin).not.toContainText('נפרעים גם');
    await expect(origin).not.toContainText('נפרעים בחברות');
    await expect(origin).not.toContainText('שכר בסיס');

    await origin.getByRole('radio', { name: /ירושה – ניוד/ }).check();
    const preview = form.locator('.quote-preview');
    await expect(preview.getByText(note).first()).toBeVisible();
    await expect(preview).toContainText('שכר בסיס (נפרעים) נטו');
    await expect(preview).toContainText('0.00 ₪');
    await expect(preview).not.toContainText(/משולם|חסר כלל נפרעים/);

    await origin.getByRole('radio', { name: /ירושה – מינוי סוכן/ }).check();
    await expect(preview.getByText(note).first()).toBeVisible();
    await expect(form).not.toContainText('שכר בסיס (נפרעים) משולם');
    await expect(origin).not.toContainText(/משולם|נפרעים גם|נפרעים בחברות/);
    await origin.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(shots, `pension-four-seasons-${viewport.width}.png`),
      fullPage: true,
    });
  });

  test(`client form pension appointment is a known zero (${viewport.name} ${viewport.width})`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== viewport.name, 'each required viewport runs in its own project');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await runDatabaseScript('db/e2eReset.ts');

    const clientName = `לקוח פנסיה מינוי ${viewport.name}`;
    await page.goto('/clients');
    await page.getByRole('button', { name: 'לקוח חדש' }).click();
    const dialog = page.getByRole('dialog', { name: 'לקוח חדש' });
    await dialog.locator('#fullName').fill(clientName);
    await dialog.locator('#idNumber').fill(viewport.clientId);
    await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
    const row = dialog.locator('article.product-row').first();
    await row.getByLabel('חברה').selectOption({ label: 'הפניקס' });
    await expect(row.getByLabel('חברה')).not.toHaveValue('');
    await row.getByLabel('סוג מוצר').selectOption({ label: 'פנסיה' });
    await expect(row.getByLabel('סוג מוצר')).not.toHaveValue('');
    const kind = row.getByLabel('סוג עסקה');
    await expect(kind.locator('option', { hasText: /^מינוי סוכן$/ })).toHaveCount(1);
    await selectExact(kind, 'מינוי סוכן');
    await expect(row.getByText(note).first()).toBeVisible();

    await row.getByLabel('יתרה צבורה').fill('1000000');
    await expect(row.getByLabel('יתרה צבורה')).toHaveValue('1000000');
    const preview = row.locator('.product-preview');
    await expect(preview.getByText(/שכר בסיס \(נפרעים\) חודשי:\s*₪0\.00/)).toBeVisible();
    await expect(row).not.toContainText('חסר כלל נפרעים');
    await expect(row).not.toContainText('שכר בסיס (נפרעים) משולם');
    await expect(preview).not.toContainText('שכר בסיס (נפרעים) משולם');

    await selectExact(kind, 'מינוי סוכן (ארבע עונות)');
    const origin = row.getByTestId('inheritance-origin');
    await expect(origin.getByText(note)).toHaveCount(2);
    await expect(origin).not.toContainText('נפרעים גם');
    await expect(origin).not.toContainText('נפרעים בחברות');
    await origin.getByRole('radio', { name: /ירושה – ניוד/ }).check();
    await expect(preview.getByText(/שכר בסיס \(נפרעים\) חודשי:\s*₪0\.00/)).toBeVisible();
    await expect(row).not.toContainText('חסר כלל נפרעים');
    await expect(row.getByText(note).first()).toBeVisible();

    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(shots, `pension-client-form-${viewport.width}.png`),
      fullPage: true,
    });
  });
}
