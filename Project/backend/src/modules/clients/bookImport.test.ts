import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../domain/errors.js';
import { EXAMPLE_ID_TOKEN } from './idNumber.js';
import {
  CLIENT_SHEET,
  GUIDE_SHEET,
  MAX_IMPORT_ROWS,
  PRODUCT_SHEET,
  assessWorkbook,
  buildImportTemplate,
  clientHeaders,
  parseWorkbook,
  productHeaders,
  type CatalogName,
} from './bookImport.js';

const today = '2026-12-07';
const validId = '000000018';
const sources: CatalogName[] = [{ id: 'source-1', nameHe: 'גויס עצמאית' }];
const institutions: CatalogName[] = [{ id: 'inst-1', nameHe: 'הפניקס' }];
const catalogProducts: CatalogName[] = [{ id: 'prod-1', nameHe: 'חיסכון', active: true }];

async function workbookBuffer(build: (workbook: ExcelJS.Workbook) => void): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  build(workbook);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addMappedRow(sheet: ExcelJS.Worksheet, headers: readonly string[], values: Record<string, string | number>): void {
  if (sheet.rowCount === 0) sheet.addRow([...headers].reverse());
  const headerRow = [...headers].reverse();
  sheet.addRow(headerRow.map((header) => values[header] ?? ''));
}

describe('client and product workbook', () => {
  it('builds a Hebrew template with live lists, instructions, and an ignored example row', async () => {
    const buffer = await buildImportTemplate({
      sources: ['גויס עצמאית'],
      institutions: ['הפניקס'],
      products: ['חיסכון'],
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    expect(workbook.getWorksheet(CLIENT_SHEET)?.getRow(1).getCell(1).text).toBe('ת"ז');
    expect(workbook.getWorksheet(CLIENT_SHEET)?.getRow(2).getCell(1).text).toBe(EXAMPLE_ID_TOKEN);
    expect(workbook.getWorksheet(PRODUCT_SHEET)?.getRow(2).getCell(1).text).toBe(EXAMPLE_ID_TOKEN);
    expect(workbook.getWorksheet(GUIDE_SHEET)?.getCell(1, 1).text).toContain('הוראות');
    const clientSheet = workbook.getWorksheet(CLIENT_SHEET) as ExcelJS.Worksheet & { dataValidations?: { model?: unknown } };
    const productSheet = workbook.getWorksheet(PRODUCT_SHEET) as ExcelJS.Worksheet & { dataValidations?: { model?: unknown } };
    expect(clientSheet.views[0]).toMatchObject({ rightToLeft: true, state: 'frozen', ySplit: 1 });
    expect(productSheet.views[0]).toMatchObject({ rightToLeft: true, state: 'frozen', ySplit: 1 });
    expect(workbook.getWorksheet(GUIDE_SHEET)?.views[0]).toMatchObject({ rightToLeft: true });
    expect(clientSheet.getColumn(1).numFmt).toBe('@');
    expect(clientSheet.getColumn(6).numFmt).toBe('dd/mm/yyyy');
    expect(clientSheet.getColumn(8).numFmt).toBe('dd/mm/yyyy');
    expect(productSheet.getColumn(1).numFmt).toBe('@');
    expect(productSheet.getColumn(5).numFmt).toBe('@');
    expect(productSheet.getColumn(6).numFmt).toBe('#,##0.00');
    expect(productSheet.getColumn(8).numFmt).toBe('#,##0.00');
    expect(productSheet.getColumn(9).numFmt).toBe('dd/mm/yyyy');
    expect(productSheet.getColumn(8).width ?? 0).toBeGreaterThanOrEqual(productHeaders[7]?.length ?? 0);
    const validations = JSON.stringify(productSheet.dataValidations?.model ?? {});
    const clientValidations = JSON.stringify(clientSheet.dataValidations?.model ?? {});
    expect(validations).toContain('רשימות');
    expect(validations).toContain('$D$2');
    expect(validations).toContain('date');
    expect(clientValidations).toContain('date');

    const parsed = await parseWorkbook(buffer);
    const assessed = assessWorkbook({
      ...parsed,
      sources,
      institutions,
      catalogProducts,
      knownByDigits: new Map(),
      knownAssets: [],
      activeNames: [],
      today,
    });
    expect(assessed.lines).toEqual([]);
    expect(assessed.clients).toEqual([]);
    expect(assessed.products).toEqual([]);
  });

  it('maps columns by header name and reports a cell error without rejecting the whole sheet shape', async () => {
    const buffer = await workbookBuffer((workbook) => {
      const clients = workbook.addWorksheet(CLIENT_SHEET);
      const products = workbook.addWorksheet(PRODUCT_SHEET);
      addMappedRow(clients, clientHeaders, {
        'ת"ז': validId,
        'שם פרטי': 'בדוי',
        'שם משפחה': 'אלמוני',
        טלפון: '0501234567',
        מייל: 'not-an-email',
        'תאריך לידה': '02/02/1980',
        'מקור לקוח': 'גויס עצמאית',
        'תאריך קשר אחרון': '01/06/2024',
        הערות: 'הערה סינתטית',
      });
      addMappedRow(clients, clientHeaders, {
        'ת"ז': '000000019',
        'שם פרטי': 'בדוי',
        'שם משפחה': 'שגוי',
      });
      addMappedRow(products, productHeaders, {
        'ת"ז לקוח': validId,
        חברה: 'חברה שלא קיימת',
        'סוג מוצר': 'חיסכון',
        'יתרה צבורה (₪)': 1500,
        'גיוס חדש': 'לא',
      });
      addMappedRow(products, productHeaders, {
        'ת"ז לקוח': '000000026',
        חברה: 'הפניקס',
        'סוג מוצר': 'חיסכון',
        'יתרה צבורה (₪)': 100,
        'גיוס חדש': 'לא',
      });
    });

    const parsed = await parseWorkbook(buffer);
    const assessed = assessWorkbook({
      ...parsed,
      sources,
      institutions,
      catalogProducts,
      knownByDigits: new Map(),
      knownAssets: [],
      activeNames: [],
      today,
    });
    const email = assessed.lines.find((line) => line.row === 2 && line.sheet === CLIENT_SHEET);
    const checksum = assessed.lines.find((line) => line.title === 'בדוי שגוי');
    const company = assessed.lines.find((line) => line.title.includes('חברה שלא קיימת'));
    const missing = assessed.lines.find((line) => line.idMask.endsWith('0026') || line.title === 'הפניקס · חיסכון');
    expect(email?.errors).toEqual([{ header: 'מייל', message: 'המייל לא נראה תקין. בדקו שהוא מלא, למשל name@example.com.' }]);
    expect(checksum?.errors).toContainEqual({ header: 'ת"ז', message: 'ספרת הביקורת בת"ז לא תואמת. בדקו את המספר מול תעודת הזהות.' });
    expect(checksum?.issues?.find((issue) => issue.header === 'ת"ז')?.suggestion).toBeUndefined();
    expect(company?.errors).toContainEqual({ header: 'חברה', message: 'החברה לא נמצאת ברשימת החברות' });
    expect(missing?.errors).toContainEqual({
      header: 'ת"ז לקוח',
      message: 'אין לקוח עם תעודת הזהות הזו בגיליון או במערכת',
    });
    expect(assessed.clients).toEqual([]);
    expect(assessed.products).toEqual([]);
  });

  it('accepts a valid synthetic row and rejects more than 5,000 data rows', async () => {
    const valid = await workbookBuffer((workbook) => {
      const clients = workbook.addWorksheet(CLIENT_SHEET);
      const products = workbook.addWorksheet(PRODUCT_SHEET);
      addMappedRow(clients, clientHeaders, {
        'ת"ז': '000000018',
        'שם פרטי': 'בדוי',
        'שם משפחה': 'אלמוני',
        'מקור לקוח': 'גויס עצמאית',
      });
      addMappedRow(products, productHeaders, {
        'ת"ז לקוח': '000000018',
        חברה: 'הפניקס',
        'סוג מוצר': 'חיסכון',
        מסלול: 'כללי',
        'מספר פוליסה/חשבון': 'POL-1',
        'יתרה צבורה (₪)': '10000.50',
        'הפקדה חודשית (₪)': 100,
        'הפקדה חד-פעמית כולל ניוד (₪)': 0,
        'תאריך הצטרפות': '2024-06-01',
        'גיוס חדש': '',
      });
    });
    const assessed = assessWorkbook({
      ...(await parseWorkbook(valid)),
      sources,
      institutions,
      catalogProducts,
      knownByDigits: new Map(),
      knownAssets: [],
      activeNames: [],
      today,
    });
    expect(assessed.lines.map((line) => line.status)).toEqual(['new', 'new']);
    expect(assessed.clients[0]?.digits).toBe('000000018');
    expect(assessed.clients[0]?.fullName).toBe('בדוי אלמוני');
    expect(assessed.products[0]?.clientKey).toBe('000000018');
    expect(assessed.products[0]?.balanceAgorot).toBe(1_000_050);
    expect(assessed.products[0]?.newRecruitment).toBe(false);
    expect(assessed.aumAgorot).toBe(1_000_050n);

    const huge = await workbookBuffer((workbook) => {
      const clients = workbook.addWorksheet(CLIENT_SHEET);
      const products = workbook.addWorksheet(PRODUCT_SHEET);
      clients.addRow([...clientHeaders]);
      products.addRow([...productHeaders]);
      for (let index = 0; index < MAX_IMPORT_ROWS + 1; index += 1) {
        clients.addRow(['1']);
      }
    });
    await expect(parseWorkbook(huge)).rejects.toMatchObject({ code: 'IMPORT_TOO_LARGE' });
    await expect(parseWorkbook(huge)).rejects.toBeInstanceOf(DomainError);
  });
});
