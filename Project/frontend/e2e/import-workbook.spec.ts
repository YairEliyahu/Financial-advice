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

async function syntheticFile(): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  const clients = workbook.addWorksheet('לקוחות');
  const products = workbook.addWorksheet('מוצרים');
  clients.addRow(['ת"ז', 'שם פרטי', 'שם משפחה', 'טלפון', 'מייל', 'תאריך לידה', 'מקור לקוח', 'תאריך קשר אחרון', 'הערות']);
  clients.addRow(['000000018', 'בדוי', 'אלמוני', '0501234567', 'synthetic@example.com', '02/02/1980', 'גויס עצמאית', '01/06/2024', 'לקוח סינתטי']);
  products.addRow([
    'ת"ז לקוח',
    'חברה',
    'סוג מוצר',
    'מסלול',
    'מספר פוליסה/חשבון',
    'יתרה צבורה (₪)',
    'הפקדה חודשית (₪)',
    'הפקדה חד-פעמית כולל ניוד (₪)',
    'תאריך הצטרפות',
    'גיוס חדש',
  ]);
  products.addRow(['000000018', 'הפניקס', 'חיסכון', 'כללי', 'POL-SYNTH', 10000, 200, 0, '01/06/2024', 'לא']);
  const dir = await mkdtemp(path.join(tmpdir(), 'import-'));
  const file = path.join(dir, 'synthetic.xlsx');
  await writeFile(file, Buffer.from(await workbook.xlsx.writeBuffer()));
  return file;
}

async function openImport(page: Page, project: string): Promise<void> {
  await page.goto('/dashboard');
  if (project === 'iphone') {
    await page.getByRole('button', { name: 'עוד' }).click();
  }
  await page.getByRole('link', { name: 'ייבוא לקוחות' }).click();
  await expect(page.getByRole('heading', { name: 'ייבוא לקוחות' })).toBeVisible();
}

test('advisor downloads a template, previews a synthetic file, and confirms the import', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteImportClient.ts');
  await openImport(page, info.project.name);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'הורד תבנית' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('xlsx');
  await download.saveAs(path.join('test-results', `import-template-${info.project.name}.xlsx`));

  await page.locator('#workbook').setInputFiles(await syntheticFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();
  await expect(page.getByText('חדש').first()).toBeVisible();
  await expect(page.getByText('בדוי אלמוני')).toBeVisible();
  await expect(page.getByText('10,000').first()).toBeVisible();
  await expect(page.getByText('שכר בסיס (נפרעים) חודשי נטו')).toBeVisible();
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeEnabled();
  await page.getByRole('button', { name: 'איך זה מחושב' }).first().click();
  await expect(page.getByRole('dialog', { name: 'איך זה מחושב' })).toContainText(
    'הכנסה חודשית פסיבית מיתרה שנצברה אצל כל לקוח. היא גדלה עם כל גיוס חדש.',
  );
  await expect(page.getByRole('dialog', { name: 'איך זה מחושב' })).toContainText(
    'בשכר בסיס (נפרעים) יורדות הוצאות מטה ואז מחלצים מע״מ. חלק השותף יורד רק בניהול תיקים.',
  );
  await page.keyboard.press('Escape');
  await page.screenshot({
    path: path.join('test-results', `import-preview-${info.project.name}.png`),
    fullPage: true,
  });

  await page.getByRole('button', { name: 'אשר ייבוא' }).click();
  await expect(page.getByRole('heading', { name: 'סיכום ייבוא' })).toBeVisible();

  await page.goto('/clients');
  await page.locator('#client-search').fill('אלמוני');
  const row = page.locator('tr', { hasText: 'בדוי אלמוני' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'פרטים' }).click();
  await expect(page.getByRole('dialog', { name: 'כרטיס לקוח' })).toBeVisible();
  await expect(page.getByText('יובא מקובץ')).toBeVisible();

  await page.goto('/dashboard');
  const aum = page.locator('article.kpi', { has: page.getByRole('heading', { name: 'נכסים בניהול' }) });
  await expect(aum).toContainText('10,000');
  await expect(page.getByRole('heading', { name: 'הכנסה חודשית מנפרעים' })).toBeVisible();
});
