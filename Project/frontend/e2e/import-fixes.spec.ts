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
  sheet.addRow(['סינתטי תיקון', '01/12/2027', 'פניקס', '₪ 1,200']);
  const dir = await mkdtemp(path.join(tmpdir(), 'import-fixes-'));
  const file = path.join(dir, 'synthetic-fixes.xlsx');
  await writeFile(file, Buffer.from(await workbook.xlsx.writeBuffer()));
  return file;
}

async function openImport(page: Page, project: string): Promise<void> {
  await page.goto('/dashboard');
  if (project === 'iphone') await page.getByRole('button', { name: 'עוד' }).click();
  await page.getByRole('link', { name: 'ייבוא לקוחות' }).click();
  await expect(page.getByRole('heading', { name: 'ייבוא לקוחות' })).toBeVisible();
}

test('advisor fixes a future date, a near company, and a text amount in the preview', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
  await openImport(page, info.project.name);
  await page.locator('#workbook').setInputFiles(await syntheticFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();

  await expect(page.getByTestId('import-fixes')).toContainText('בעיות לתיקון');
  await expect(page.getByText('התאריך 01/12/2027 עתידי. כנראה התכוונת ל-2026?').first()).toBeVisible();
  await expect(page.getByText('פניקס').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeDisabled();
  await page.screenshot({ path: path.join('test-results', `import-fixes-before-${info.project.name}.png`), fullPage: true });

  await page.getByRole('button', { name: 'אשר את כל ההצעות' }).click();
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeEnabled();
  await expect(page.getByText('התאריך 01/12/2027 עתידי')).toHaveCount(0);
  await page.screenshot({ path: path.join('test-results', `import-fixes-after-${info.project.name}.png`), fullPage: true });

  await page.getByRole('button', { name: 'אשר ייבוא' }).click();
  await expect(page.getByRole('heading', { name: 'הייבוא הושלם' })).toBeVisible();
  await page.screenshot({ path: path.join('test-results', `import-fixes-done-${info.project.name}.png`), fullPage: true });
});
