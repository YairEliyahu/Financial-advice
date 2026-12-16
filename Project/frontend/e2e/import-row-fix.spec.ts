import { mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

const require = createRequire(path.join(process.cwd(), '../backend/package.json'));
const ExcelJS = require('exceljs') as typeof import('exceljs');

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test.afterAll(async () => {
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
});

async function syntheticFile(): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('תיק לקוחות', { views: [{ rightToLeft: true }] });
  const headers = ['שם לקוח', 'תאריך חתימה', 'קופת גמל – יצרן', 'קופת גמל – סכום'];
  sheet.addRow(['תיק לקוחות – קובץ סינתטי']);
  sheet.addRow([]);
  sheet.addRow(['סה"כ (לפי סינון)', null, null, null]);
  sheet.addRow(headers);
  sheet.addRow(['סינתטי תקין', '01/06/2026', 'הפניקס', '100000']);
  sheet.addRow(['סינתטי שגוי', '01/06/2026', 'הפניקס', 'לא-מספר']);
  const dir = await mkdtemp(path.join(tmpdir(), 'import-row-fix-'));
  const file = path.join(dir, 'synthetic-row-fix.xlsx');
  await writeFile(file, Buffer.from(await workbook.xlsx.writeBuffer()));
  return file;
}

async function openImport(page: Page, project: string): Promise<void> {
  await page.goto('/dashboard');
  if (project === 'iphone') await page.getByRole('button', { name: 'עוד' }).click();
  await page.getByRole('link', { name: 'ייבוא לקוחות' }).click();
  await expect(page.getByRole('heading', { name: 'ייבוא לקוחות' })).toBeVisible();
}

test('a bad import row can be edited and the rest of the file committed', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
  const width = info.project.name === 'iphone' ? '390' : '1440';
  await openImport(page, info.project.name);
  await page.locator('#workbook').setInputFiles(await syntheticFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();

  const card = page.locator('[data-testid^="import-error-product"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('הסכום לא ברור');
  await expect(page.getByText('שגויה').first()).toBeVisible();
  await expect(page.getByText('בעיות לתיקון').first()).toBeVisible();
  await expect(card.getByRole('button', { name: 'ערוך שורה' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'דלג על שורה' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'דלג על כל השורות השגויות' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeDisabled();

  await card.getByRole('button', { name: 'ערוך שורה' }).click();
  await card.getByLabel(/סכום שורה/).fill('80000');
  await page.screenshot({ path: `e2e/screenshots/import-errors-${width}.png`, fullPage: true });
  await card.getByRole('button', { name: 'בדוק שוב' }).click();

  await expect(card).toHaveCount(0);
  await expect(page.getByTestId('import-plan')).toContainText('ייובאו');
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeEnabled();
  await page.getByRole('button', { name: 'אשר ייבוא' }).click();
  await expect(page.getByRole('heading', { name: 'סיכום ייבוא' })).toBeVisible();
  await page.screenshot({ path: `e2e/screenshots/import-fixed-${width}.png`, fullPage: true });
});

test('an unknown company is a problem row until that row is skipped', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('תיק לקוחות', { views: [{ rightToLeft: true }] });
  sheet.addRow(['תיק לקוחות – קובץ סינתטי']);
  sheet.addRow([]);
  sheet.addRow(['סה"כ (לפי סינון)', null, null, null]);
  sheet.addRow(['שם לקוח', 'תאריך חתימה', 'קופת גמל – יצרן', 'קופת גמל – סכום']);
  sheet.addRow(['סינתטי תקין', '01/06/2026', 'הפניקס', '100000']);
  sheet.addRow(['סינתטי דילוג', '01/06/2026', 'בית שלא קיים', '50000']);
  const dir = await mkdtemp(path.join(tmpdir(), 'import-unknown-'));
  const file = path.join(dir, 'synthetic-unknown.xlsx');
  await writeFile(file, Buffer.from(await workbook.xlsx.writeBuffer()));

  await openImport(page, info.project.name);
  await page.locator('#workbook').setInputFiles(file);
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();

  const card = page.locator('[data-testid^="import-error-product"]');
  await expect(card).toContainText('בית שלא קיים');
  await expect(page.getByText('שגויה').first()).toBeVisible();
  await expect(page.getByTestId('company-type-required')).toContainText('בית שלא קיים');
  await expect(page.getByTestId('company-type-required')).toContainText('שורה');
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeDisabled();

  await card.getByRole('button', { name: 'דלג על שורה' }).click();
  await expect(page.getByTestId('company-type-required')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeEnabled();
});
