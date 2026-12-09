import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';

const require = createRequire(import.meta.url);
const JSZip = require('jszip') as {
  loadAsync(data: Buffer): Promise<ZipFile>;
};

interface ZipFile {
  files: Record<string, unknown>;
  file(name: string): { async(type: 'string'): Promise<string> } | null;
  file(name: string, data: string): void;
  generateAsync(options: { type: 'nodebuffer' }): Promise<Buffer>;
}

// Synthetic copy of the advisor's "תיק לקוחות" layout. Every name and amount here is invented.

export const WIDE_PRODUCT_LABELS = [
  'קופת גמל',
  'גמל להשקעה',
  'קרן פנסיה',
  'קרן השתלמות',
  'מוצר מנוהל',
  'פוליסת חיסכון',
  'ניהול תיקים',
] as const;

export type WideProductLabel = (typeof WIDE_PRODUCT_LABELS)[number];

const WITH_DEPOSIT = new Set<WideProductLabel>(['גמל להשקעה', 'פוליסת חיסכון']);
const COMPUTED = ["מס' מוצרים", 'סה"כ נכסים בניהול', 'המוצרים שבניהול', 'ימים מאז מפגש אחרון'];

export interface WideHolding {
  company?: string;
  amount?: number | string;
  deposit?: string;
  monthly?: number | string;
}

export interface WideClient {
  name: string;
  idNumber?: string;
  signedOn?: Date | string;
  lastMeeting?: Date | string;
  gathering?: string;
  products?: Partial<Record<WideProductLabel, WideHolding>>;
}

export interface WideBookOptions {
  sheetName?: string;
  withIdColumn?: boolean;
  /** Writes the product pairs in reverse order, to prove headers are read by name. */
  reversePairs?: boolean;
  withGatheringColumn?: boolean;
  /** Products that get a "<product> – הפקדה חודשית" column after their pair. */
  monthlyFor?: readonly WideProductLabel[];
}

export function wideHeaders(options: WideBookOptions = {}): string[] {
  const labels = options.reversePairs ? [...WIDE_PRODUCT_LABELS].reverse() : [...WIDE_PRODUCT_LABELS];
  const pairs = labels.flatMap((label) => [
    `${label} – יצרן`,
    `${label} – סכום`,
    ...(WITH_DEPOSIT.has(label) ? [`${label} – סוג הפקדה`] : []),
    ...(options.monthlyFor?.includes(label) ? [`${label} – הפקדה חודשית`] : []),
  ]);
  return [
    'שם לקוח',
    ...(options.withIdColumn ? ['ת"ז'] : []),
    'תאריך חתימה',
    'תאריך מפגש אחרון',
    ...(options.withGatheringColumn ? ['גיוס חדש'] : []),
    ...pairs,
    ...COMPUTED,
  ];
}

function cellFor(header: string, client: WideClient): ExcelJS.CellValue {
  if (header === 'שם לקוח') return client.name;
  if (header === 'ת"ז') return client.idNumber ?? null;
  if (header === 'תאריך חתימה') return client.signedOn ?? null;
  if (header === 'תאריך מפגש אחרון') return client.lastMeeting ?? null;
  if (header === 'גיוס חדש') return client.gathering ?? null;
  const match = /^(.+) – (יצרן|סכום|סוג הפקדה|הפקדה חודשית)$/.exec(header);
  if (match) {
    const holding = client.products?.[match[1] as WideProductLabel];
    if (!holding) return null;
    if (match[2] === 'יצרן') return holding.company ?? null;
    if (match[2] === 'סכום') return holding.amount ?? null;
    if (match[2] === 'הפקדה חודשית') return holding.monthly ?? null;
    return holding.deposit ?? null;
  }
  const holdings = Object.values(client.products ?? {});
  if (header === "מס' מוצרים") return { formula: 'COUNTA(E5:F5)', result: holdings.length };
  if (header === 'סה"כ נכסים בניהול') {
    const total = holdings.reduce((sum, holding) => sum + Number(holding.amount ?? 0), 0);
    return { formula: 'SUM(E5:F5)', result: total };
  }
  if (header === 'המוצרים שבניהול') return Object.keys(client.products ?? {}).join(', ');
  if (header === 'ימים מאז מפגש אחרון') return { formula: 'TODAY()-C5', result: 30 };
  return null;
}

export async function wideBook(clients: readonly WideClient[], options: WideBookOptions = {}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(options.sheetName ?? 'תיק לקוחות', { views: [{ rightToLeft: true }] });
  const headers = wideHeaders(options);
  sheet.addRow(['תיק לקוחות – קובץ סינתטי']);
  sheet.addRow([]);
  const totals: ExcelJS.CellValue[] = headers.map(() => null);
  totals[0] = 'סה"כ (לפי סינון)';
  totals[headers.indexOf('סה"כ נכסים בניהול')] = { formula: 'SUBTOTAL(9,X5:X99)', result: 0 };
  sheet.addRow(totals);
  sheet.addRow(headers);
  for (const client of clients) sheet.addRow(headers.map((header) => cellFor(header, client)));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const EN_DASH = '\u2013';

/** Same column order as the advisor's wide book: 25 columns, A–Y, gathering last. */
export function realisticWideHeaders(): string[] {
  const pair = (label: string, extra: string[] = []) => [`${label} ${EN_DASH} יצרן`, `${label} ${EN_DASH} סכום`, ...extra];
  return [
    'שם לקוח',
    'תאריך חתימה',
    'תאריך מפגש אחרון',
    ...pair('קופת גמל'),
    ...pair('גמל להשקעה', [`גמל להשקעה ${EN_DASH} סוג הפקדה`]),
    ...pair('קרן פנסיה', [`קרן פנסיה ${EN_DASH} הפקדה חודשית`]),
    ...pair('קרן השתלמות'),
    ...pair('מוצר מנוהל'),
    ...pair('פוליסת חיסכון', [`פוליסת חיסכון ${EN_DASH} סוג הפקדה`]),
    ...pair('ניהול תיקים'),
    "מס' מוצרים",
    'סה"כ נכסים בניהול',
    'המוצרים שבניהול',
    'ימים מאז מפגש אחרון',
    'גיוס חדש',
  ];
}

function columnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function jerusalemToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function israeliToday(): string {
  const [year, month, day] = jerusalemToday().split('-');
  return `${day}/${month}/${year}`;
}

interface RealisticRow {
  name: string;
  signedOn: string;
  gathering: 'כן' | 'לא';
  companyHeader: string;
  company: string;
  amountHeader: string;
  amount: number;
  monthlyHeader?: string;
}

/**
 * Synthetic stand-in for the advisor's wide workbook.
 * One sheet "תיק לקוחות", headers on row 4 (rich text, U+2013), totals with SUBTOTAL(109),
 * formula columns through row 130, autofilter A4:X130 so column Y sits outside it,
 * plus calcChain.xml and metadata.xml (XLDAPR). Every name and amount is invented.
 */
export async function realisticWideBook(): Promise<Buffer> {
  const headers = realisticWideHeaders();
  if (headers.length !== 25 || headers[24] !== 'גיוס חדש') {
    throw new Error('REALISTIC_LAYOUT');
  }
  const amountIndexes = headers.map((header, index) => (header.endsWith(`${EN_DASH} סכום`) ? index : -1)).filter((index) => index >= 0);
  const countFormula = amountIndexes.map((index) => `(${columnLetter(index)}{row}>0)`).join('+');
  const sumFormula = `SUM(${amountIndexes.map((index) => `${columnLetter(index)}{row}`).join(',')})`;
  const textJoin = `_xlfn.TEXTJOIN(", ",TRUE,${amountIndexes
    .map((index) => `IF(${columnLetter(index)}{row}<>"",${columnLetter(index)}$4,"")`)
    .join(',')})`;
  const daysFormula = 'IF(C{row}="","",TODAY()-C{row})';
  const at = (formula: string, rowNumber: number) => formula.replaceAll('{row}', String(rowNumber));
  const rows: RealisticRow[] = [
    {
      name: 'סינתטי פניקס',
      signedOn: israeliToday(),
      gathering: 'כן',
      companyHeader: `פוליסת חיסכון ${EN_DASH} יצרן`,
      company: 'הפניקס',
      amountHeader: `פוליסת חיסכון ${EN_DASH} סכום`,
      amount: 1_000_000,
    },
    {
      name: 'סינתטי הכשרה',
      signedOn: israeliToday(),
      gathering: 'כן',
      companyHeader: `פוליסת חיסכון ${EN_DASH} יצרן`,
      company: 'הכשרה',
      amountHeader: `פוליסת חיסכון ${EN_DASH} סכום`,
      amount: 1_000_000,
    },
    {
      name: 'סינתטי אפס',
      signedOn: '',
      gathering: 'לא',
      companyHeader: `קרן פנסיה ${EN_DASH} יצרן`,
      company: 'כלל',
      amountHeader: `קרן פנסיה ${EN_DASH} סכום`,
      amount: 50_000,
      monthlyHeader: `קרן פנסיה ${EN_DASH} הפקדה חודשית`,
    },
  ];

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('תיק לקוחות', { views: [{ rightToLeft: true }] });
  sheet.getCell('A1').value = { richText: [{ font: { bold: true }, text: 'תיק לקוחות – קובץ סינתטי' }] };
  sheet.getCell('A2').value = 'סינון: הכל';
  sheet.getCell('A3').value = 'סה"כ (לפי סינון)';
  for (const index of amountIndexes) {
    const letter = columnLetter(index);
    sheet.getCell(`${letter}3`).value = { formula: `SUBTOTAL(109,${letter}5:${letter}130)`, result: rows.reduce((sum, row) => sum + (headers[index] === row.amountHeader ? row.amount : 0), 0) };
  }
  headers.forEach((header, index) => {
    sheet.getCell(4, index + 1).value = { richText: [{ font: { bold: true }, text: header }] };
  });

  const countCol = headers.indexOf("מס' מוצרים");
  const sumCol = headers.indexOf('סה"כ נכסים בניהול');
  const textCol = headers.indexOf('המוצרים שבניהול');
  const daysCol = headers.indexOf('ימים מאז מפגש אחרון');
  const nameCol = headers.indexOf('שם לקוח');
  const signedCol = headers.indexOf('תאריך חתימה');
  const gatheringCol = headers.indexOf('גיוס חדש');

  for (let rowNumber = 5; rowNumber <= 130; rowNumber += 1) {
    const client = rows[rowNumber - 5];
    const row = sheet.getRow(rowNumber);
    if (client) {
      row.getCell(nameCol + 1).value = { formula: `TRIM("${client.name}")`, result: client.name };
      if (client.signedOn) row.getCell(signedCol + 1).value = client.signedOn;
      row.getCell(gatheringCol + 1).value = client.gathering;
      row.getCell(headers.indexOf(client.companyHeader) + 1).value = { formula: `TRIM("${client.company}")`, result: client.company };
      row.getCell(headers.indexOf(client.amountHeader) + 1).value = { formula: `${client.amount}+0`, result: client.amount };
      if (client.monthlyHeader) row.getCell(headers.indexOf(client.monthlyHeader) + 1).value = { formula: 'IF(TRUE,0,1)', result: 0 };
    }
    const filled = client ? 1 : 0;
    const total = client?.amount ?? 0;
    row.getCell(countCol + 1).value = { formula: at(countFormula, rowNumber), result: filled };
    row.getCell(sumCol + 1).value = { formula: at(sumFormula, rowNumber), result: total };
    const arrayFormula: ExcelJS.CellFormulaValue & { shareType: 'array'; ref: string } = {
      formula: at(textJoin, rowNumber),
      result: client ? client.amountHeader.replace(` ${EN_DASH} סכום`, '') : '',
      shareType: 'array',
      ref: `${columnLetter(textCol)}${rowNumber}`,
    };
    row.getCell(textCol + 1).value = arrayFormula;
    row.getCell(daysCol + 1).value = { formula: at(daysFormula, rowNumber), result: 0 };
  }
  sheet.autoFilter = 'A4:X130';

  const raw = Buffer.from(await workbook.xlsx.writeBuffer());
  const zip = await JSZip.loadAsync(raw);
  zip.file(
    'xl/metadata.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray">
  <metadataTypes count="1">
    <metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/>
  </metadataTypes>
  <futureMetadata name="XLDAPR" count="1">
    <bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk>
  </futureMetadata>
  <cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata>
</metadata>`,
  );
  zip.file(
    'xl/calcChain.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="W5" i="1" l="1"/><c r="U5" i="1"/><c r="V5" i="1"/><c r="X5" i="1"/></calcChain>`,
  );
  const types = await zip.file('[Content_Types].xml')?.async('string');
  if (types && !types.includes('metadata.xml')) {
    zip.file(
      '[Content_Types].xml',
      types.replace(
        '</Types>',
        '<Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>',
      ),
    );
  }
  const rels = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  if (rels && !rels.includes('metadata.xml')) {
    zip.file(
      'xl/_rels/workbook.xml.rels',
      rels.replace(
        '</Relationships>',
        '<Relationship Id="rIdMeta" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="metadata.xml"/><Relationship Id="rIdCalc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>',
      ),
    );
  }
  const sheetPath = Object.keys(zip.files).find((name) => /xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (sheetPath) {
    const xml = await zip.file(sheetPath)?.async('string');
    if (xml) zip.file(sheetPath, xml.replace(/<c r="W(\d+)"(?![^>]*\bcm=)/g, '<c r="W$1" cm="1"'));
  }
  return Buffer.from(await zip.generateAsync({ type: 'nodebuffer' }));
}
