import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { realisticWideBook, wideBook, type WideClient } from '../../test/wideBook.js';
import { readClientNameColumn } from './workbook.js';
import { importClientWorkbook } from './clients.service.js';
import {
  assessWorkbook,
  mapWideProducts,
  parseDepositKind,
  parseWorkbook,
  pendingId,
  unknownInstitutionNames,
  type CatalogName,
  type NamedClient,
} from './bookImport.js';

const today = '2026-12-07';
const sources: CatalogName[] = [];
const institutions: CatalogName[] = [
  { id: 'inst-meitav', nameHe: 'מיטב' },
  { id: 'inst-harel', nameHe: 'הראל' },
  { id: 'inst-altshuler', nameHe: 'אלטשולר שחם' },
];
const defaultCatalog: CatalogName[] = [
  { id: 'prod-gemel-study', nameHe: 'גמל והשתלמות', active: true },
  { id: 'prod-investment', nameHe: 'גמל להשקעה', active: true },
  { id: 'prod-savings', nameHe: 'חיסכון', active: true },
  { id: 'prod-pension', nameHe: 'פנסיה', active: true },
  { id: 'prod-portfolio', nameHe: 'ניהול תיקים', active: true },
  { id: 'prod-structured', nameHe: 'מוצר מובנה', active: true },
];

const first: WideClient = {
  name: '  בדוי   אלמוני  ',
  signedOn: '01/03/2024',
  lastMeeting: new Date(Date.UTC(2026, 5, 1)),
  products: {
    'קופת גמל': { company: 'מיטב', amount: 120000 },
    'פוליסת חיסכון': { company: 'הראל', amount: '45000.50', deposit: 'הוראת קבע + ניוד' },
    'מוצר מנוהל': { company: 'אלטשולר שחם', amount: 30000 },
  },
};
const second: WideClient = {
  name: 'דמה',
  products: { 'קרן פנסיה': { company: 'הראל', amount: 0 } },
};

async function assess(
  clients: readonly WideClient[],
  options: { catalog?: CatalogName[]; knownByName?: Map<string, NamedClient[]>; acceptedInstitutions?: ReadonlySet<string> } = {},
) {
  const parsed = await parseWorkbook(await wideBook(clients));
  const catalog = options.catalog ?? defaultCatalog;
  const labels = parsed.products.map((row) => row.values.get('סוג מוצר') ?? '');
  const { byLabel, mapping } = mapWideProducts(labels, catalog);
  const unknown = unknownInstitutionNames(parsed.products, institutions);
  const assessment = assessWorkbook({
    format: parsed.format,
    clients: parsed.clients,
    products: parsed.products,
    sources,
    institutions: [...institutions, ...unknown.map((name) => ({ id: pendingId('institution', name), nameHe: name }))],
    catalogProducts: catalog,
    productMap: byLabel,
    knownByDigits: new Map(),
    knownByName: options.knownByName ?? new Map(),
    knownAssets: [],
    activeNames: [...(options.knownByName?.values() ?? [])].flat().filter((item) => !item.archived),
    today,
    ...(options.acceptedInstitutions ? { acceptedInstitutions: options.acceptedInstitutions } : {}),
  });
  return { parsed, assessment, mapping, unknown };
}

describe('wide client book import', () => {
  it('detects the wide sheet below a title and totals row and reads headers by name', async () => {
    for (const reversePairs of [false, true]) {
      const parsed = await parseWorkbook(await wideBook([first, second], { reversePairs }));
      expect(parsed.format).toBe('wide');
      expect(parsed.clients.map((row) => row.row)).toEqual([5, 6]);
      expect(parsed.products).toHaveLength(4);
      const savings = parsed.products.find((row) => row.values.get('סוג מוצר') === 'פוליסת חיסכון');
      expect(savings?.values.get('חברה')).toBe('הראל');
      expect(savings?.values.get('יתרה צבורה (₪)')).toBe('45000.50');
      expect(savings?.values.get('סוג הפקדה')).toBe('הוראת קבע + ניוד');
    }
  });

  it('finds the header on any of the first ten rows, in a sheet with another name', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('גיליון1');
    for (let index = 0; index < 6; index += 1) sheet.addRow([index === 0 ? 'כותרת' : null]);
    sheet.addRow(['תאריך חתימה', 'שם לקוח', 'קרן השתלמות - יצרן', 'קרן השתלמות - סכום']);
    sheet.addRow([null, 'בדוי שני', 'מיטב', 5000]);
    sheet.addRow(['סה"כ', null, null, 5000]);
    const parsed = await parseWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
    expect(parsed.format).toBe('wide');
    expect(parsed.clients).toHaveLength(1);
    expect(parsed.products[0]?.values.get('סוג מוצר')).toBe('קרן השתלמות');
  });

  it('keeps a name column with no product pairs on the names-only path', async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('רשימה');
    sheet.addRow(['כותרת']);
    sheet.addRow(['שם לקוח', 'טלפון']);
    sheet.addRow(['נועה ברק', '0501234567']);
    const parsed = await parseWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
    expect(parsed.format).toBe('names');
    expect(parsed.products).toEqual([]);
  });

  it('does not treat a product pair as a names-only file, even without a client name', async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('גיליון1').addRow(['קופת גמל – סכום', 'הערה']);
    await expect(parseWorkbook(Buffer.from(await book.xlsx.writeBuffer()))).rejects.toThrow(/שם לקוח/);
  });

  it('refuses the wide book on the old names-only importer before any client is written', async () => {
    await expect(importClientWorkbook('11111111-1111-4111-8111-111111111111', await realisticWideBook(), 'book.xlsx')).rejects.toMatchObject({
      code: 'IMPORT_HAS_PRODUCTS',
    });
  });

  it('rejects a workbook that is neither the template nor the client book', async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('משהו').addRow(['שם', 'טלפון']);
    await expect(parseWorkbook(Buffer.from(await book.xlsx.writeBuffer()))).rejects.toThrow(
      "בגיליון 'משהו' לא נמצאה שורת כותרות עם 'שם לקוח' ב-10 השורות הראשונות",
    );
  });

  it('does not treat template sheet names as the wide book unless their headers are the template headers', async () => {
    const book = new ExcelJS.Workbook();
    const clients = book.addWorksheet('לקוחות');
    const products = book.addWorksheet('מוצרים');
    clients.getCell('A1').value = 'כותרת';
    clients.getCell('A4').value = 'שם לקוח';
    clients.getCell('B4').value = 'תאריך חתימה';
    clients.getCell('C4').value = 'קופת גמל – יצרן';
    clients.getCell('D4').value = 'קופת גמל – סכום';
    clients.getCell('A5').value = 'בדוי תבנית';
    clients.getCell('C5').value = 'הפניקס';
    clients.getCell('D5').value = 10;
    products.getCell('A1').value = 'לא כותרות של התבנית';
    const parsed = await parseWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
    expect(parsed.format).toBe('wide');
    expect(parsed.clients).toHaveLength(1);
    expect(parsed.products[0]?.values.get('יתרה צבורה (₪)')).toBe('10');
  });

  it('reads the advisor workbook: sheet name contains לקוחות, rich-text headers on row 4, and formula caches', async () => {
    const buffer = await realisticWideBook();
    const parsed = await parseWorkbook(buffer);
    expect(parsed.format).toBe('wide');
    expect(parsed.clients.map((row) => row.row)).toEqual([5, 6, 7]);
    expect(parsed.clients.map((row) => [row.values.get('שם פרטי'), row.values.get('שם משפחה')])).toEqual([
      ['סינתטי', 'פניקס'],
      ['סינתטי', 'הכשרה'],
      ['סינתטי', 'אפס'],
    ]);
    const savings = parsed.products.filter((row) => row.values.get('סוג מוצר') === 'פוליסת חיסכון');
    expect(savings.map((row) => row.values.get('יתרה צבורה (₪)'))).toEqual(['1000000', '1000000']);
    const pension = parsed.products.find((row) => row.values.get('סוג מוצר') === 'קרן פנסיה');
    expect(pension?.values.get('יתרה צבורה (₪)')).toBe('50000');
    expect(pension?.values.get('הפקדה חודשית (₪)')).toBe('0');
    expect(pension?.values.get('חברה')).toBe('כלל');
    const names = await readClientNameColumn(buffer);
    expect(names.filter((row) => row.rawName).map((row) => row.rawName)).toEqual(['סינתטי פניקס', 'סינתטי הכשרה', 'סינתטי אפס']);
  });

  it('turns each filled pair into one existing product with balance and deposit kind', async () => {
    const { assessment, mapping, unknown } = await assess([first, second]);
    expect(assessment.lines.filter((line) => line.status === 'error')).toEqual([]);
    expect(unknown).toEqual([]);
    expect(assessment.clients.map((client) => [client.fullName, client.key, client.digits])).toEqual([
      ['בדוי אלמוני', 'name:בדוי אלמוני', null],
      ['דמה', 'name:דמה', null],
    ]);
    expect(assessment.clients[0]?.joinedOn).toBe('2024-03-01');
    expect(assessment.clients[0]?.lastContactOn).toBe('2026-06-01');
    expect(assessment.clients[1]?.joinedOn).toBeNull();
    expect(
      assessment.products.map((product) => [product.clientKey, product.institutionName, product.productName, product.balanceAgorot, product.depositKind]),
    ).toEqual([
      ['name:בדוי אלמוני', 'מיטב', 'גמל והשתלמות', 12_000_000, null],
      ['name:בדוי אלמוני', 'אלטשולר שחם', 'מוצר מובנה', 3_000_000, null],
      ['name:בדוי אלמוני', 'הראל', 'חיסכון', 4_500_050, 'standing_transfer'],
      ['name:דמה', 'הראל', 'פנסיה', 0, null],
    ]);
    expect(assessment.products.every((product) => product.newRecruitment === false && product.policyNumber === null)).toBe(true);
    expect(assessment.products[0]?.openedOn).toBe('2024-03-01');
    expect(assessment.products[3]?.openedOn).toBe(today);
    expect(assessment.products.find((product) => product.productName === 'מוצר מובנה')?.productId).toBe('prod-structured');
    expect(assessment.aumAgorot).toBe(19_500_050n);
    expect(mapping).toEqual([
      { label: 'קופת גמל', catalogName: 'גמל והשתלמות', added: false },
      { label: 'מוצר מנוהל', catalogName: 'מוצר מובנה', added: false },
      { label: 'פוליסת חיסכון', catalogName: 'חיסכון', added: false },
      { label: 'קרן פנסיה', catalogName: 'פנסיה', added: false },
    ]);
  });

  it('reports an amount without a company, and a company without an amount, on the exact cell', async () => {
    const { assessment } = await assess([
      { name: 'בדוי חסר', products: { 'קופת גמל': { amount: 1000 }, 'קרן פנסיה': { company: 'הראל' }, 'גמל להשקעה': { deposit: 'כסף חדש' } } },
    ]);
    const errors = assessment.lines.flatMap((line) => line.errors);
    expect(errors).toContainEqual({ header: 'קופת גמל – יצרן', message: 'חסר יצרן לסכום הזה' });
    expect(errors).toContainEqual({ header: 'קרן פנסיה – סכום', message: 'חסר סכום ליצרן הזה' });
    expect(errors).toContainEqual({ header: 'גמל להשקעה – יצרן', message: 'חסר יצרן לסכום הזה' });
    expect(assessment.products).toEqual([]);
    expect(assessment.lines.find((line) => line.sheet === 'לקוחות')?.status).toBe('new');
  });

  it('flags an unknown deposit kind and accepts the four known ones', async () => {
    expect(['כסף חדש', 'ניוד', 'הוראת קבע+כסף חדש', 'הוראת קבע + ניוד'].map(parseDepositKind)).toEqual([
      'new_money',
      'transfer',
      'standing_new_money',
      'standing_transfer',
    ]);
    const { assessment } = await assess([
      { name: 'בדוי הפקדה', products: { 'גמל להשקעה': { company: 'מיטב', amount: 100, deposit: 'משהו אחר' } } },
    ]);
    expect(assessment.lines.flatMap((line) => line.errors)).toContainEqual({ header: 'גמל להשקעה – סוג הפקדה', message: 'סוג הפקדה לא מוכר' });
  });

  it('marks an unknown company as a problem row until a type is chosen', async () => {
    const { assessment, unknown } = await assess([
      { name: 'בדוי א', products: { 'קופת גמל': { company: 'איילון', amount: 10 } } },
      { name: 'בדוי ב', products: { 'קרן פנסיה': { company: ' איילון ', amount: 20 } } },
    ]);
    expect(unknown).toEqual(['איילון']);
    const products = assessment.lines.filter((line) => line.sheet === 'מוצרים');
    expect(products.every((line) => line.status === 'error')).toBe(true);
    expect(products[0]?.errors[0]?.message).toContain('איילון');
    expect(products[0]?.errors[0]?.message).toContain('בחרו את הסוג');
    const accepted = await assess(
      [
        { name: 'בדוי א', products: { 'קופת גמל': { company: 'איילון', amount: 10 } } },
        { name: 'בדוי ב', products: { 'קרן פנסיה': { company: ' איילון ', amount: 20 } } },
      ],
      { acceptedInstitutions: new Set(['איילון']) },
    );
    expect(accepted.assessment.lines.every((line) => line.status === 'new')).toBe(true);
    expect(accepted.assessment.products.map((product) => product.institutionId)).toEqual([
      pendingId('institution', 'איילון'),
      pendingId('institution', 'איילון'),
    ]);
  });

  it('marks a non-numeric or empty amount as a problem row', async () => {
    const { assessment } = await assess([
      { name: 'יובא תקין דמה', signedOn: '01/12/2026', products: { 'קופת גמל': { company: 'הראל', amount: 120000 } } },
      { name: 'יובא שגוי דמה', signedOn: '01/12/2026', products: { 'קופת גמל': { company: 'הראל', amount: 'לא-מספר' } } },
      { name: 'יובא ריק דמה', signedOn: '01/12/2026', products: { 'קופת גמל': { company: 'הראל', amount: '' } } },
      { name: 'יובא דילוג דמה', signedOn: '01/12/2026', products: { 'קופת גמל': { company: 'בית שלא קיים', amount: 50000 } } },
    ]);
    const products = assessment.lines.filter((line) => line.sheet === 'מוצרים');
    expect(products.map((line) => line.status)).toEqual(['new', 'error', 'error', 'error']);
    expect(products[1]?.errors.map((error) => error.message).join(' ')).toContain('הסכום לא ברור');
    expect(products[2]?.errors.map((error) => error.message).join(' ')).toContain('חסר סכום');
    expect(products[3]?.errors.map((error) => error.message).join(' ')).toContain('בית שלא קיים');
    expect(products[1]?.skipKey).toBeTruthy();
    expect(products[3]?.cells?.some((cell) => cell.header.includes('יצרן'))).toBe(true);
  });

  it('prefers a dedicated catalog type and adds nothing when the catalog already has both added types', async () => {
    const split: CatalogName[] = [
      { id: 'prod-gemel', nameHe: 'גמל', active: true },
      { id: 'prod-study', nameHe: 'השתלמות', active: true },
      { id: 'prod-structured', nameHe: 'מוצר מובנה', active: true },
      ...defaultCatalog,
    ];
    const { mapping } = mapWideProducts(['קופת גמל', 'קרן השתלמות', 'מוצר מנוהל', 'ניהול תיקים'], split);
    expect(mapping).toEqual([
      { label: 'קופת גמל', catalogName: 'גמל', added: false },
      { label: 'קרן השתלמות', catalogName: 'השתלמות', added: false },
      { label: 'מוצר מנוהל', catalogName: 'מוצר מובנה', added: false },
      { label: 'ניהול תיקים', catalogName: 'ניהול תיקים', added: false },
    ]);
    const bare = mapWideProducts(['ניהול תיקים', 'קרן פנסיה'], [{ id: 'x', nameHe: 'חיסכון', active: true }]);
    expect(bare.mapping).toEqual([{ label: 'ניהול תיקים', catalogName: 'ניהול תיקים', added: true }]);
  });

  it('stops gemel and study fund at the same company when both map to one catalog type', async () => {
    const { assessment } = await assess([
      { name: 'בדוי כפול', products: { 'קופת גמל': { company: 'מיטב', amount: 10 }, 'קרן השתלמות': { company: 'מיטב', amount: 20 } } },
    ]);
    expect(assessment.lines.flatMap((line) => line.errors)).toContainEqual({
      header: 'קרן השתלמות – יצרן',
      message: 'כבר יש בשורה מוצר עם אותה חברה ואותו סוג מוצר בקטלוג',
    });
  });

  it('splits the name into first word and the rest, and errors on a repeated name without an ID', async () => {
    const parsed = await parseWorkbook(await wideBook([first]));
    expect(parsed.clients[0]?.values.get('שם פרטי')).toBe('בדוי');
    expect(parsed.clients[0]?.values.get('שם משפחה')).toBe('אלמוני');

    const { assessment } = await assess([
      { name: 'בדוי תאום', products: { 'קופת גמל': { company: 'מיטב', amount: 10 } } },
      { name: 'בדוי  תאום', products: { 'קרן פנסיה': { company: 'הראל', amount: 20 } } },
    ]);
    const clientLines = assessment.lines.filter((line) => line.sheet === 'לקוחות');
    expect(clientLines.map((line) => line.status)).toEqual(['error', 'error']);
    expect(clientLines[0]?.errors[0]).toEqual({
      header: 'שם לקוח',
      message: 'השם מופיע יותר מפעם אחת בקובץ בלי ת"ז. הוסיפו ת"ז כדי להבדיל ביניהם',
    });
    expect(assessment.lines.filter((line) => line.sheet === 'מוצרים').every((line) => line.status === 'error')).toBe(true);
    expect(assessment.clients).toEqual([]);
  });

  it('updates a client matched by name, and refuses a name that only an archived client has', async () => {
    const knownByName = new Map<string, NamedClient[]>([
      ['בדוי אלמוני', [{ id: 'client-1', normalizedName: 'בדוי אלמוני', archived: false, hasIdNumber: false }]],
      ['דמה', [{ id: 'client-2', normalizedName: 'דמה', archived: true, hasIdNumber: false }]],
    ]);
    const { assessment } = await assess([first, second], { knownByName });
    expect(assessment.clients.map((client) => [client.fullName, client.status, client.existingId])).toEqual([
      ['בדוי אלמוני', 'update', 'client-1'],
    ]);
    expect(assessment.lines.find((line) => line.title === 'דמה')?.errors).toEqual([
      { header: 'שם לקוח', message: 'לקוח עם השם הזה נמצא בארכיון' },
    ]);
  });
});
