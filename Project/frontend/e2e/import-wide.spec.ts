import { mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

const require = createRequire(path.join(process.cwd(), '../backend/package.json'));
const ExcelJS = require('exceljs') as typeof import('exceljs');

// Same layout as the advisor's "תיק לקוחות" workbook. Every name and amount is invented.
const PRODUCTS = ['קופת גמל', 'גמל להשקעה', 'קרן פנסיה', 'קרן השתלמות', 'מוצר מנוהל', 'פוליסת חיסכון', 'ניהול תיקים'];
const WITH_DEPOSIT = new Set(['גמל להשקעה', 'פוליסת חיסכון']);
const WITH_MONTHLY = new Set(['קרן פנסיה']);
const HEADERS = [
  'שם לקוח',
  'תאריך חתימה',
  'תאריך מפגש אחרון',
  'גיוס חדש',
  ...PRODUCTS.flatMap((label) => [
    `${label} – יצרן`,
    `${label} – סכום`,
    ...(WITH_DEPOSIT.has(label) ? [`${label} – סוג הפקדה`] : []),
    ...(WITH_MONTHLY.has(label) ? [`${label} – הפקדה חודשית`] : []),
  ]),
  "מס' מוצרים",
  'סה"כ נכסים בניהול',
  'המוצרים שבניהול',
  'ימים מאז מפגש אחרון',
];

type Row = Record<string, string | number | Date>;

const ROWS: Row[] = [
  {
    'שם לקוח': 'סינתטי אחד',
    'תאריך חתימה': new Date(Date.UTC(2026, 2, 1)),
    'תאריך מפגש אחרון': new Date(Date.UTC(2026, 9, 1)),
    'גיוס חדש': 'כן',
    'קופת גמל – יצרן': 'הפניקס',
    'קופת גמל – סכום': 120000,
    'קרן השתלמות – יצרן': 'הפניקס',
    'קרן השתלמות – סכום': 60000,
    'גמל להשקעה – יצרן': 'אלטשולר שחם',
    'גמל להשקעה – סכום': 45000,
    'גמל להשקעה – סוג הפקדה': 'כסף חדש',
    'מוצר מנוהל – יצרן': 'איילון',
    'מוצר מנוהל – סכום': 30000,
  },
  {
    'שם לקוח': 'סינתטי שניים',
    'תאריך חתימה': new Date(Date.UTC(2026, 5, 1)),
    'גיוס חדש': 'לא',
    'קרן פנסיה – יצרן': 'כלל',
    'קרן פנסיה – סכום': 80000,
    'קרן פנסיה – הפקדה חודשית': 1500,
    'פוליסת חיסכון – יצרן': 'מור',
    'פוליסת חיסכון – סכום': 25000,
    'פוליסת חיסכון – סוג הפקדה': 'הוראת קבע+ניוד',
  },
  {
    'שם לקוח': 'סינתטי שלוש',
    'גיוס חדש': 'כן',
    'קופת גמל – יצרן': 'כלל',
    'קופת גמל – סכום': 10000,
    'מוצר מנוהל – סכום': 50000,
  },
];

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test.afterAll(async () => {
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
});

async function syntheticWideFile(): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('תיק לקוחות', { views: [{ rightToLeft: true }] });
  sheet.addRow(['תיק לקוחות – קובץ סינתטי']);
  sheet.addRow([]);
  const totals: (string | null)[] = HEADERS.map(() => null);
  totals[0] = 'סה"כ (לפי סינון)';
  sheet.addRow(totals);
  sheet.addRow(HEADERS);
  for (const row of ROWS) {
    sheet.addRow(
      HEADERS.map((header) => {
        if (header === "מס' מוצרים") return { formula: 'COUNTA(D5:E5)', result: 2 };
        if (header === 'סה"כ נכסים בניהול') return { formula: 'SUM(E5:F5)', result: 0 };
        if (header === 'ימים מאז מפגש אחרון') return { formula: 'TODAY()-C5', result: 30 };
        return row[header] ?? null;
      }),
    );
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'import-wide-'));
  const file = path.join(dir, 'synthetic-book.xlsx');
  await writeFile(file, Buffer.from(await workbook.xlsx.writeBuffer()));
  return file;
}

async function realisticWideFile(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'import-realistic-'));
  const file = path.join(dir, 'synthetic-realistic.xlsx');
  await runDatabaseScript('src/test/writeRealisticWideBook.cli.ts', [file]);
  return file;
}

async function openImport(page: Page, project: string): Promise<void> {
  await page.goto('/dashboard');
  await expect(page.locator('h1').first()).toBeVisible();
  if (project === 'iphone') {
    const more = page.getByRole('button', { name: 'עוד', exact: true });
    await expect(more).toBeVisible();
    await expect(async () => {
      if (!(await page.locator('#more-nav').isVisible())) {
        await more.click();
      }
      await expect(page.locator('#more-nav')).toBeVisible();
    }).toPass();
    await page.locator('#more-nav').getByRole('link', { name: 'ייבוא לקוחות' }).click();
  } else {
    await page.getByRole('link', { name: 'ייבוא לקוחות' }).click();
  }
  await expect(page.getByRole('heading', { name: 'ייבוא לקוחות' })).toBeVisible();
}

test('advisor imports the wide client book with new gatherings, monthly deposits, and a bank-managed product', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
  await openImport(page, info.project.name);

  await page.locator('#workbook').setInputFiles(await syntheticWideFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();

  const companies = page.getByRole('region', { name: 'חברות שלא קיימות במערכת' });
  await expect(companies).toBeVisible();
  const companyType = companies.getByRole('combobox', { name: 'סוג החברה: איילון' });
  await expect(companyType).toHaveValue('');
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeDisabled();

  const mapping = page.getByRole('region', { name: 'סוגי מוצר' });
  await expect(mapping).toContainText('קופת גמל');
  await expect(mapping).toContainText('קרן השתלמות');
  await expect(mapping).not.toContainText('גמל והשתלמות');
  await expect(mapping).toContainText('מוצר מנוהל ← מוצר מובנה');
  await expect(mapping).not.toContainText('יתווסף לקטלוג');

  await expect(page.getByText('הפניקס · קופת גמל')).toBeVisible();
  await expect(page.getByText('הפניקס · קרן השתלמות')).toBeVisible();
  await expect(page.getByTestId('outside-total')).toContainText('נכסים מחוץ למערכת 50,000');
  await expect(page.getByText('מנוהל בבנק (מחוץ למערכת) · מוצר מובנה')).toBeVisible();

  // Client 1 says כן for every product; rows with no scope rule (a brand-new company, a one-time deposit
  // the agreement does not price) are blocked with the deal flow's own message.
  const gathering = (title: string) => page.getByRole('checkbox', { name: `גיוס חדש: ${title}` });
  await expect(gathering('הפניקס · קופת גמל')).toBeChecked();
  await expect(gathering('איילון · מוצר מובנה')).toBeChecked();
  await expect(page.getByLabel('תאריך עסקה: הפניקס · קופת גמל')).toHaveValue('2026-03-01');
  // Client 3 has no signing date.
  await expect(page.getByText('חסר תאריך חתימה לגיוס חדש').first()).toBeVisible();
  await expect(page.getByText('אין תעריף עמלת היקף לחברה ולסוג המוצר האלה, ולכן אי אפשר לסמן גיוס חדש').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeDisabled();
  await page.screenshot({ path: path.join('test-results', `import-wide-errors-${info.project.name}.png`), fullPage: true });

  await gathering('איילון · מוצר מובנה').click();
  await expect(gathering('איילון · מוצר מובנה')).not.toBeChecked();
  await gathering('אלטשולר שחם · גמל להשקעה').click();
  await expect(gathering('אלטשולר שחם · גמל להשקעה')).not.toBeChecked();
  await page.getByLabel('תאריך עסקה: כלל · קופת גמל').fill('2026-11-01');
  await expect(page.getByText('חסר תאריך חתימה לגיוס חדש')).toHaveCount(0);

  // Client 2 says לא; the advisor turns the pension on and the monthly deposit comes from its column.
  await expect(gathering('כלל · פנסיה')).not.toBeChecked();
  await gathering('כלל · פנסיה').click();
  await expect(page.getByLabel('הפקדה חודשית (₪): כלל · פנסיה')).toHaveValue('1500');
  await expect(page.getByText('762.71').first()).toBeVisible();

  await expect(page.getByTestId('gathering-total')).toContainText('עמלות היקף מגיוס חדש');
  await expect(page.getByTestId('gathering-total')).toContainText('4 גיוס חדש');
  await expect(page.getByText('שגיאה')).toHaveCount(0);
  await expect(page.getByTestId('company-type-required')).toContainText('איילון');
  await companyType.selectOption('insurance');
  await expect(page.getByText('3 לקוחות · 8 מוצרים · יתרה צבורה 370,000')).toBeVisible();
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeEnabled();
  await page.screenshot({ path: path.join('test-results', `import-wide-preview-${info.project.name}.png`), fullPage: true });

  await page.getByRole('button', { name: 'אשר ייבוא' }).click();
  await expect(page.getByRole('heading', { name: 'סיכום ייבוא' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'סיכום ייבוא' })).toContainText('עמלות היקף מגיוס חדש');
  await page.screenshot({ path: path.join('test-results', `import-wide-done-${info.project.name}.png`), fullPage: true });

  await page.goto('/clients');
  await page.locator('#client-search').fill('סינתטי שלוש');
  const row = page.locator('tr', { hasText: 'סינתטי שלוש' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'פרטים' }).click();
  const card = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(card).toBeVisible();
  await expect(card.getByTestId('outside-total')).toContainText('נכסים מחוץ למערכת');
  await expect(card.getByTestId('outside-total')).toContainText('50,000');
  await expect(card).toContainText('מחוץ למערכת');
  await card.getByTestId('outside-total').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join('test-results', `import-wide-card-${info.project.name}.png`) });

  await openImport(page, info.project.name);
  await page.locator('#workbook').setInputFiles(await syntheticWideFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();
  await expect(page.getByText('עדכון').first()).toBeVisible();
  await expect(page.getByText('חדש', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByTestId('gathering-total')).not.toContainText(' · ');
  await expect(page.getByRole('region', { name: 'חברות שלא קיימות במערכת' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeEnabled();
});

test('advisor workbook with formula columns and a sheet name that contains לקוחות previews both scope oracles', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
  await openImport(page, info.project.name);
  await page.locator('#workbook').setInputFiles(await realisticWideFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();
  await expect(page.getByText('בקובץ חסרה עמודה בשם «שם לקוח»')).toHaveCount(0);
  await expect(page.getByText("לא נמצאה שורת כותרות עם 'שם לקוח'")).toHaveCount(0);
  await expect(page.getByText('3,050.85').first()).toBeVisible();
  await expect(page.getByText('3,813.56').first()).toBeVisible();
  await expect(page.getByTestId('import-format')).toHaveText('זוהה: קובץ תיק לקוחות');
  await expect(page.getByText('3 לקוחות · 3 מוצרים')).toBeVisible();
  await page.screenshot({ path: path.join('test-results', `import-realistic-${info.project.name}.png`), fullPage: true });
});
