import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { wideBook, type WideClient } from '../../test/wideBook.js';
import {
  CLIENT_SHEET,
  PRODUCT_SHEET,
  assessWorkbook,
  buildCorrectedWorkbook,
  clientHeaders,
  mapWideProducts,
  parseWorkbook,
  pendingId,
  productHeaders,
  type CatalogName,
  type CellError,
} from './bookImport.js';
import { parseLooseDate, reviewAmount, reviewDate, reviewIsraeliId, suggestCompanyName, whitespaceOnlyChange } from './bookImport.fixes.js';

const today = '2026-12-09';
const institutions: CatalogName[] = [
  { id: 'inst-phoenix', nameHe: 'הפניקס' },
  { id: 'inst-harel', nameHe: 'הראל' },
  { id: 'inst-meitav', nameHe: 'מיטב' },
];
const catalog: CatalogName[] = [
  { id: 'prod-gemel', nameHe: 'קופת גמל', active: true },
  { id: 'prod-study', nameHe: 'קרן השתלמות', active: true },
  { id: 'prod-combined', nameHe: 'גמל והשתלמות', active: true },
  { id: 'prod-pension', nameHe: 'פנסיה', active: true },
  { id: 'prod-structured', nameHe: 'מוצר מובנה', active: true },
];

async function assessWide(
  clients: readonly WideClient[],
  extraInstitutions: CatalogName[] = [],
  cells?: Map<string, string>,
  ignored?: Set<string>,
  bookOptions: { withGatheringColumn?: boolean } = {},
  acceptedInstitutions?: ReadonlySet<string>,
) {
  const parsed = await parseWorkbook(await wideBook(clients, bookOptions));
  const labels = parsed.products.map((row) => row.values.get('סוג מוצר') ?? '');
  const { byLabel } = mapWideProducts(labels, catalog);
  return assessWorkbook({
    format: 'wide',
    clients: parsed.clients,
    products: parsed.products,
    sources: [],
    institutions: [...institutions, ...extraInstitutions],
    catalogProducts: catalog,
    productMap: byLabel,
    knownByDigits: new Map(),
    knownByName: new Map(),
    knownAssets: [],
    activeNames: [],
    today,
    ...(cells ? { cells } : {}),
    ...(ignored ? { ignored } : {}),
    ...(acceptedInstitutions ? { acceptedInstitutions } : {}),
  });
}

function suggestionsOf(lines: { issues?: { suggestion?: string; key: string }[] }[]): Map<string, string> {
  const cells = new Map<string, string>();
  for (const line of lines) {
    for (const issue of line.issues ?? []) {
      if (issue.suggestion) cells.set(issue.key, issue.suggestion);
    }
  }
  return cells;
}

describe('suggestion rules', () => {
  it('suggests the previous year for a future date, and only when that day is not still ahead', () => {
    const future = reviewDate('01/12/2027', today, 'תאריך חתימה');
    expect(future.iso).toBeNull();
    expect(future.message).toBe('התאריך 01/12/2027 עתידי. כנראה התכוונת ל-2026?');
    expect(future.suggestion).toBe('01/12/2026');

    const stillAhead = reviewDate('01/01/2028', today, 'תאריך חתימה');
    expect(stillAhead.suggestion).toBeUndefined();
    expect(stillAhead.message).toBe('התאריך 01/01/2028 עתידי. כתבו תאריך שכבר עבר.');
  });

  it('does not suggest a previous year that is not a real day', () => {
    const leap = reviewDate('29/02/2028', today, 'תאריך חתימה');
    expect(parseLooseDate('29/02/2028', today)).toBe('2028-02-29');
    expect(leap.suggestion).toBeUndefined();
    expect(leap.message).toContain('עתידי');
  });

  it('suggests a parsed date when the cell is written as text', () => {
    expect(reviewDate('01.12.26', today, 'תאריך חתימה')).toMatchObject({ suggestion: '01/12/2026', iso: null });
    expect(reviewDate('1/12/2026', today, 'תאריך חתימה')).toMatchObject({ suggestion: '01/12/2026', iso: null });
    expect(reviewDate('01/12/2026', today, 'תאריך חתימה').iso).toBe('2026-12-01');
    expect(reviewDate('2026-12-01', today, 'תאריך חתימה').message).toBeNull();
  });

  it('suggests a catalog company for a missing ה, extra spaces, or a one-letter typo', () => {
    expect(suggestCompanyName('פניקס', institutions.map((item) => item.nameHe))).toBe('הפניקס');
    expect(suggestCompanyName('ה פניקס', institutions.map((item) => item.nameHe))).toBe('הפניקס');
    expect(suggestCompanyName('הפניקם', institutions.map((item) => item.nameHe))).toBe('הפניקס');
    expect(suggestCompanyName('הפניקס', institutions.map((item) => item.nameHe))).toBeNull();
    expect(suggestCompanyName('פניקם', ['הפניקס', 'הפניקן'])).toBeNull();
  });

  it('suggests the plain number when an amount contains ₪, commas, or spaces', () => {
    expect(reviewAmount('₪ 1,200')).toMatchObject({ agorot: null, suggestion: '1200' });
    expect(reviewAmount('45,000.50')).toMatchObject({ suggestion: '45000.50' });
    expect(reviewAmount('1200').agorot).toBe(120_000);
  });

  it('rejects a negative amount with no suggestion', () => {
    const negative = reviewAmount('₪ -50');
    expect(negative.agorot).toBeNull();
    expect(negative.suggestion).toBeUndefined();
    expect(negative.message).toContain('שלילי');
  });

  it('suggests a zero-padded id, and asks him to check a wrong check digit', () => {
    expect(reviewIsraeliId('18')).toMatchObject({ digits: null, suggestion: '000000018' });
    const checksum = reviewIsraeliId('000000019');
    expect(checksum.digits).toBeNull();
    expect(checksum.suggestion).toBeUndefined();
    expect(checksum.message).toBe('ספרת הביקורת בת"ז לא תואמת. בדקו את המספר מול תעודת הזהות.');
    expect(reviewIsraeliId('000000018').digits).toBe('000000018');
  });

  it('treats extra spaces in a name as a whitespace-only change', () => {
    expect(whitespaceOnlyChange('  בדוי   אלמוני  ')).toBe(true);
    expect(whitespaceOnlyChange('בדוי אלמוני')).toBe(false);
    expect(whitespaceOnlyChange('בדוי-אלמוני')).toBe(false);
  });
});

describe('preview fixes', () => {
  const broken: WideClient = {
    name: 'בדוי תיקון',
    signedOn: '01/12/2027',
    products: { 'קופת גמל': { company: 'פניקס', amount: '₪ 1,200' } },
  };

  it('keeps a far company on the new-company flow and does not guess', async () => {
    const pending = { id: pendingId('institution', 'איילון'), nameHe: 'איילון' };
    const blocked = await assessWide([{ name: 'בדוי רחוק', signedOn: '01/03/2024', products: { 'קופת גמל': { company: 'איילון', amount: 10 } } }], [pending]);
    expect(blocked.lines.some((line) => line.status === 'error')).toBe(true);
    expect(blocked.lines.flatMap((line) => line.issues ?? []).some((issue) => issue.suggestion)).toBe(false);
    expect(blocked.products).toEqual([]);
    const assessment = await assessWide(
      [{ name: 'בדוי רחוק', signedOn: '01/03/2024', products: { 'קופת גמל': { company: 'איילון', amount: 10 } } }],
      [pending],
      undefined,
      undefined,
      {},
      new Set(['איילון']),
    );
    expect(assessment.lines.every((line) => line.status === 'new')).toBe(true);
    expect(assessment.lines.flatMap((line) => line.issues ?? []).some((issue) => issue.suggestion)).toBe(false);
    expect(assessment.products[0]?.institutionId).toBe(pending.id);
    expect(assessment.products[0]?.productName).toBe('קופת גמל');
  });

  it('does not guess a pension monthly deposit or a missing gathering date', async () => {
    const pension = await assessWide(
      [{ name: 'בדוי פנסיה', signedOn: '01/03/2024', gathering: 'כן', products: { 'קרן פנסיה': { company: 'הראל', amount: 80 } } }],
      [],
      undefined,
      undefined,
      { withGatheringColumn: true },
    );
    const monthly = pension.lines.flatMap((line) => line.issues ?? []).find((issue) => issue.message.includes('הפקדה חודשית'));
    expect(monthly?.suggestion).toBeUndefined();
    expect(monthly?.message).toContain('אין לגזור');
    expect(pension.lines.find((line) => line.gathering)?.gathering?.monthlyRequired).toBe(true);

    const missingDate = await assessWide(
      [{ name: 'בדוי בלי תאריך', gathering: 'כן', products: { 'קופת גמל': { company: 'הראל', amount: 10 } } }],
      [],
      undefined,
      undefined,
      { withGatheringColumn: true },
    );
    const dateIssue = missingDate.lines.flatMap((line) => line.issues ?? []).find((issue) => issue.message.includes('תאריך חתימה'));
    expect(dateIssue?.suggestion).toBeUndefined();
    expect(dateIssue?.message).toContain('מלאו את תאריך העסקה');
  });

  it('approves one suggestion, edits another, and ignores a close company', async () => {
    const first = await assessWide([broken]);
    expect(first.lines.some((line) => line.status === 'error')).toBe(true);
    expect(first.products).toEqual([]);
    const date = first.lines.flatMap((line) => line.issues ?? []).find((issue) => issue.suggestion === '01/12/2026');
    const amount = first.lines.flatMap((line) => line.issues ?? []).find((issue) => issue.suggestion === '1200');
    const company = first.lines.flatMap((line) => line.issues ?? []).find((issue) => issue.suggestion === 'הפניקס');
    expect(date && amount && company).toBeTruthy();

    const approved = await assessWide([broken], [], new Map([[date!.key, date!.suggestion!]]));
    expect(approved.lines.flatMap((line) => line.issues ?? []).some((issue) => issue.key === date!.key)).toBe(false);

    const editedCells = suggestionsOf(first.lines);
    editedCells.set(amount!.key, '500');
    editedCells.set(company!.key, 'הראל');
    const edited = await assessWide([broken], [], editedCells);
    expect(edited.lines.every((line) => line.status !== 'error')).toBe(true);
    expect(edited.aumAgorot).toBe(50_000n);

    const pending = { id: pendingId('institution', 'פניקס'), nameHe: 'פניקס' };
    const near = [{ name: 'בדוי חברה', signedOn: '01/03/2024', products: { 'קופת גמל': { company: 'פניקס', amount: 10 } } }] as const;
    const fresh = await assessWide(near, [pending]);
    const companyKey = fresh.lines.flatMap((line) => line.issues ?? []).find((issue) => issue.suggestion === 'הפניקס')?.key;
    expect(companyKey).toBeTruthy();
    expect(fresh.products).toEqual([]);
    const afterIgnore = await assessWide(near, [pending], undefined, new Set([companyKey!]));
    expect(afterIgnore.lines.some((line) => line.status === 'error')).toBe(true);
    expect(afterIgnore.products).toEqual([]);
    expect(afterIgnore.lines.flatMap((line) => line.issues ?? []).some((issue) => issue.suggestion)).toBe(false);
    const accepted = await assessWide(near, [pending], undefined, new Set([companyKey!]), {}, new Set(['פניקס']));
    expect(accepted.lines.every((line) => line.status === 'new')).toBe(true);
    expect(accepted.products[0]?.institutionId).toBe(pending.id);
    expect(accepted.lines.flatMap((line) => line.issues ?? []).some((issue) => issue.suggestion)).toBe(false);
  });

  it('re-validates the row and the total after an edit', async () => {
    const client: WideClient = { name: 'בדוי סכום', signedOn: '01/03/2024', products: { 'קופת גמל': { company: 'הראל', amount: '₪ 1,200' } } };
    const before = await assessWide([client]);
    expect(before.aumAgorot).toBe(0n);
    const amount = before.lines.flatMap((line) => line.issues ?? []).find((issue) => issue.header.includes('סכום'));
    const after = await assessWide([client], [], new Map([[amount!.key, '80']]));
    expect(after.lines.every((line) => line.status === 'new')).toBe(true);
    expect(after.aumAgorot).toBe(8_000n);
  });

  it('approves every suggestion and nothing else', async () => {
    const before = await assessWide([broken]);
    const cells = suggestionsOf(before.lines);
    expect(cells.size).toBeGreaterThan(0);
    expect([...cells.values()].every((value) => value === '01/12/2026' || value === 'הפניקס' || value === '1200')).toBe(true);
    const after = await assessWide([broken], [], cells);
    expect(after.lines.every((line) => line.status === 'new')).toBe(true);
    expect(after.products[0]).toMatchObject({ institutionName: 'הפניקס', balanceAgorot: 120_000 });
    expect(after.aumAgorot).toBe(120_000n);
    expect(after.clients[0]?.joinedOn).toBe('2026-12-01');
  });

  it('counts extra spaces in a name and writes them back without echoing the name into the issues', async () => {
    const assessment = await assessWide([{ name: 'בדוי   אלמוני', signedOn: '01/03/2024', products: { 'קופת גמל': { company: 'הראל', amount: 10 } } }]);
    expect(assessment.whitespaceNames).toBe(1);
    expect(assessment.lines.every((line) => line.status === 'new')).toBe(true);
    expect(JSON.stringify(assessment.lines)).not.toContain('בדוי   אלמוני');
  });

  it('writes approved fixes into the same workbook and a second read is clean', async () => {
    const buffer = await wideBook([broken]);
    const before = await assessWide([broken]);
    const corrected = await buildCorrectedWorkbook(buffer, suggestionsOf(before.lines));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(corrected as unknown as ExcelJS.Buffer);
    const highlighted = workbook.getWorksheet('תיק לקוחות')?.getRow(5).getCell(2);
    expect(highlighted?.value).toBe('01/12/2026');
    expect(highlighted?.fill).toMatchObject({ fgColor: { argb: 'FFFFF3BF' } });
    const parsed = await parseWorkbook(corrected);
    const assessment = assessWorkbook({
      format: 'wide',
      clients: parsed.clients,
      products: parsed.products,
      sources: [],
      institutions,
      catalogProducts: catalog,
      productMap: mapWideProducts(parsed.products.map((row) => row.values.get('סוג מוצר') ?? ''), catalog).byLabel,
      knownByDigits: new Map(),
      knownAssets: [],
      activeNames: [],
      today,
    });
    expect(assessment.lines.every((line) => line.status === 'new')).toBe(true);
    expect(assessment.lines.flatMap((line) => line.issues ?? [])).toEqual([]);
  });

  it('suggests a padded id on the template and does not accept it until the cell is edited', async () => {
    const workbook = new ExcelJS.Workbook();
    const clients = workbook.addWorksheet(CLIENT_SHEET);
    const products = workbook.addWorksheet(PRODUCT_SHEET);
    clients.addRow([...clientHeaders]);
    products.addRow([...productHeaders]);
    clients.addRow(clientHeaders.map((header) => (header === 'ת"ז' ? '18' : header === 'שם פרטי' ? 'בדוי' : header === 'שם משפחה' ? 'אל  מוני' : null)));
    products.addRow(productHeaders.map((header) => (header === 'ת"ז לקוח' ? '000000018' : header === 'חברה' ? 'הפניקס' : header === 'סוג מוצר' ? 'גמל והשתלמות' : header === 'יתרה צבורה (₪)' ? '100' : header === 'גיוס חדש' ? 'לא' : null)));
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed = await parseWorkbook(buffer);
    const input = {
      clients: parsed.clients,
      products: parsed.products,
      sources: [] as CatalogName[],
      institutions,
      catalogProducts: catalog,
      knownByDigits: new Map(),
      knownAssets: [],
      activeNames: [],
      today,
    };
    const before = assessWorkbook(input);
    const idIssue = before.lines.find((line) => line.sheet === CLIENT_SHEET)?.issues?.find((issue) => issue.header === 'ת"ז');
    expect(idIssue).toMatchObject({ suggestion: '000000018' });
    expect(before.whitespaceNames).toBe(1);
    expect(before.clients).toEqual([]);
    const after = assessWorkbook({ ...input, cells: new Map([[idIssue!.key, idIssue!.suggestion!]]) });
    expect(after.clients[0]?.digits).toBe('000000018');
    expect(after.lines.find((line) => line.sheet === CLIENT_SHEET)?.status).toBe('new');
    const errors: CellError[] = after.lines.flatMap((line) => line.errors);
    expect(errors).toEqual([]);
  });
});
