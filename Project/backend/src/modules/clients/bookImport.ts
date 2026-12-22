import ExcelJS from 'exceljs';
import { z } from 'zod';
import { productName } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import type { DepositKind } from '../assets/assets.rules.js';
import { shekelsToAgorot } from '../commission/money.js';
import { EXAMPLE_ID_TOKEN, canonicalIsraeliId, israeliIdProblem, maskIdNumber } from './idNumber.js';
import {
  cellKey,
  parseCellKey,
  reviewAmount,
  reviewDate,
  reviewIsraeliId,
  suggestCompanyName,
  whitespaceOnlyChange,
  type CellIssue,
  type PreviewCell,
} from './bookImport.fixes.js';
import { normalizeClientName } from './names.js';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

export const CLIENT_SHEET = 'לקוחות';
export const PRODUCT_SHEET = 'מוצרים';
export const GUIDE_SHEET = 'הוראות';
const LIST_SHEET = 'רשימות';

/** The advisor's own book: one row per client, a company/amount column pair per product type. */
export const WIDE_SHEET = 'תיק לקוחות';
const WIDE_NAME = 'שם לקוח';
const WIDE_COMPANY = 'יצרן';
const WIDE_AMOUNT = 'סכום';
const WIDE_DEPOSIT = 'סוג הפקדה';
const WIDE_MONTHLY = 'הפקדה חודשית';
const WIDE_GATHERING = 'גיוס חדש';
const WIDE_HEADER_SCAN_ROWS = 10;
/** In these columns an amount with no company is a product managed at the bank, outside the system. */
const OUTSIDE_SYSTEM_LABELS = new Set(['מוצר מנוהל', 'מוצר מובנה']);
const PENSION_PRODUCTS = new Set(['פנסיה', 'קרן פנסיה']);

export type ImportFormat = 'template' | 'wide' | 'names';

/** Catalog names tried in order for each product label of the wide book. */
const WIDE_PRODUCT_CATALOG: Record<string, readonly string[]> = {
  'קופת גמל': ['קופת גמל', 'גמל', 'גמל והשתלמות'],
  'גמל להשקעה': ['גמל להשקעה'],
  'קרן פנסיה': ['קרן פנסיה', 'פנסיה'],
  'קרן השתלמות': ['קרן השתלמות', 'השתלמות', 'גמל והשתלמות'],
  'מוצר מנוהל': ['מוצר מובנה'],
  'מוצר מובנה': ['מוצר מובנה'],
  'פוליסת חיסכון': ['פוליסת חיסכון', 'חיסכון'],
  'ניהול תיקים': ['ניהול תיקים'],
};
/** Only these labels may become new tenant product types when the catalog has no match. */
const ADDABLE_WIDE_PRODUCTS = new Set(['ניהול תיקים']);

const DEPOSIT_KINDS: Record<string, DepositKind> = {
  'כסף חדש': 'new_money',
  ניוד: 'transfer',
  'הוראת קבע+כסף חדש': 'standing_new_money',
  'הוראת קבע+ניוד': 'standing_transfer',
};

const PENDING_PREFIX = 'pending:';

/** Placeholder id for a company or product type that the commit creates first. */
export function pendingId(kind: 'institution' | 'product', nameHe: string): string {
  return `${PENDING_PREFIX}${kind}:${nameHe}`;
}

export function isPendingId(id: string): boolean {
  return id.startsWith(PENDING_PREFIX);
}

export function clientKeyOf(digits: string | null, fullName: string): string {
  return digits ?? `name:${fullName}`;
}

export const clientHeaders = [
  'ת"ז',
  'שם פרטי',
  'שם משפחה',
  'טלפון',
  'מייל',
  'תאריך לידה',
  'מקור לקוח',
  'תאריך קשר אחרון',
  'הערות',
] as const;

export const productHeaders = [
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
  'מסלול השקעה',
] as const;

const requiredClientHeaders = ['ת"ז', 'שם משפחה'] as const;
const requiredProductHeaders = ['ת"ז לקוח', 'חברה', 'סוג מוצר'] as const;

export interface CatalogName {
  id: string;
  nameHe: string;
  active?: boolean;
  allowsInvestmentTrack?: boolean;
  outsideSystem?: boolean;
}

export interface KnownClient {
  id: string;
  normalizedName: string;
  archived: boolean;
}

export interface NamedClient extends KnownClient {
  hasIdNumber: boolean;
}

export interface KnownAsset {
  clientId: string;
  institutionId: string;
  productId: string;
  policyNumber: string;
}

export interface CellError {
  header: string;
  message: string;
}

export interface PreviewLine {
  sheet: typeof CLIENT_SHEET | typeof PRODUCT_SHEET;
  row: number;
  status: 'new' | 'update' | 'error' | 'skipped';
  /** Stable id for skipping this row without re-uploading the file. */
  skipKey: string;
  title: string;
  idMask: string;
  errors: CellError[];
  /** Every problem in the row, with a suggestion only when the intent is clear. */
  issues?: CellIssue[];
  /** Present when the row has a problem, so any of its cells can be edited. */
  cells?: PreviewCell[];
  /** Wide book product rows: the per-row new-gathering controls. */
  gathering?: GatheringView;
  outsideSystem?: boolean;
}

export interface GatheringView {
  key: string;
  /** Only a product that is new to the client can be a gathering, so a re-upload never adds a second deal. */
  eligible: boolean;
  newRecruitment: boolean;
  dealDate: string | null;
  monthlyDeposit: string | null;
  monthlyRequired: boolean;
  scopeNetLabel?: string;
}

/** What the advisor changed on one product row of the preview. */
export interface RowOverride {
  newRecruitment?: boolean;
  dealDate?: string | null;
  monthlyDeposit?: string | null;
}

export interface ClientWrite {
  row: number;
  status: 'new' | 'update';
  /** ID digits when the row has one, otherwise the normalized name. Products point at this key. */
  key: string;
  digits: string | null;
  /** The row's ID goes onto a client that was matched by name and has no ID yet. */
  setIdNumber: boolean;
  existingId: string | null;
  fullName: string;
  phone: string | null;
  email: string | null;
  birthDate: string | null;
  sourceId: string | null;
  joinedOn: string | null;
  lastContactOn: string | null;
  notes: string | null;
}

export interface ProductWrite {
  row: number;
  lineKey?: string;
  status: 'new' | 'update';
  clientKey: string;
  existingClientId: string | null;
  institutionId: string;
  institutionName?: string;
  productId: string;
  productName: string;
  depositKind?: DepositKind | null;
  trackName: string | null;
  investmentTrackId?: string | null;
  policyNumber: string | null;
  balanceAgorot: number | null;
  monthlyAgorot: number | null;
  oneTimeAgorot: number | null;
  openedOn: string;
  newRecruitment: boolean;
  /** ייפוי כוח. Omitted on import so an existing flag is left as stored. */
  powerOfAttorney?: boolean;
  dealKindId?: string;
  inheritanceOrigin?: string | null;
  outsideSystem?: boolean;
  /** Wide book gathering: the deal's one-time base. Pension gathers on the monthly deposit only. */
  gatheringOneTimeAgorot?: number | null;
}

export interface WorkbookAssessment {
  lines: PreviewLine[];
  clients: ClientWrite[];
  products: ProductWrite[];
  aumAgorot: bigint;
  /** Balances at a company outside the system: client assets, but not AUM. */
  outsideAgorot: bigint;
  /** Extra spaces in names, collapsed automatically. A count, never the names. */
  whitespaceNames: number;
}

export interface SheetRow {
  row: number;
  values: Map<string, string>;
  /** Wide book only: the owning client's key, since product rows there carry no ID. */
  clientKey?: string;
  /** Wide book only: the file's own header for each template header, used in cell errors. */
  labels?: ReadonlyMap<string, string>;
  /** Wide book product rows: stable key for the preview's per-row overrides. */
  lineKey?: string;
  /** Wide book: an amount with no company in a column whose products may be managed at the bank. */
  outsideSystem?: boolean;
  sheetName?: string;
  /** Canonical header to the worksheet column, so a fix can be written back. */
  columns?: ReadonlyMap<string, number>;
  /** The wide name had extra spaces and was collapsed. */
  nameWhitespace?: boolean;
  fileFixes?: Array<{ column: number; value: string }>;
}

export interface ParsedWorkbook {
  format: ImportFormat;
  clients: SheetRow[];
  products: SheetRow[];
}

function normHeader(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[״“”"]/g, '"')
    .replace(/[׳']/g, "'");
}

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${day}/${month}/${year}`;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    if (Number.isInteger(value)) return String(value);
    const agorot = Math.round((value + Number.EPSILON) * 100);
    const negative = agorot < 0;
    const abs = Math.abs(agorot);
    const fraction = String(abs % 100).padStart(2, '0');
    return `${negative ? '-' : ''}${Math.trunc(abs / 100)}.${fraction}`;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return String(value).trim();
  if (Array.isArray(value)) return value.map((part) => cellText(part as ExcelJS.CellValue)).join('').trim();
  if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') return value.text.trim();
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => (typeof part.text === 'string' ? part.text : '')).join('').trim();
  }
  if (typeof value === 'object' && 'result' in value) return cellText(value.result as ExcelJS.CellValue);
  return '';
}

/**
 * Formula cells expose `{ formula, result }` from `.value`, but ExcelJS drops a cached
 * result of 0, false, or "" because it only copies truthy fields. `.result` keeps them.
 * Rich text is an object; this returns its plain text.
 */
function readCell(cell: ExcelJS.Cell): string {
  if (cell.type === ExcelJS.ValueType.Formula) return cellText(cell.result as ExcelJS.CellValue);
  const text = cellText(cell.value);
  if (text) return text;
  if (cell.type === ExcelJS.ValueType.RichText) return cell.text.trim();
  return text;
}

function headerIndex(sheet: ExcelJS.Worksheet): Map<string, number> {
  const map = new Map<string, number>();
  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, column) => {
    const name = normHeader(readCell(cell));
    if (name) map.set(name, column);
  });
  return map;
}

function worksheetByExactName(workbook: ExcelJS.Workbook, name: string): ExcelJS.Worksheet | undefined {
  return workbook.worksheets.find((sheet) => sheet.name === name);
}

function sheetHasHeaders(sheet: ExcelJS.Worksheet, required: readonly string[]): boolean {
  const found = headerIndex(sheet);
  return required.every((header) => found.has(normHeader(header)));
}

function requireHeaders(sheetName: string, found: Map<string, number>, required: readonly string[]): void {
  const missing = required.filter((header) => !found.has(normHeader(header)));
  if (missing.length > 0) {
    throw new DomainError('IMPORT_HEADERS', `בגיליון ${sheetName} חסרה עמודה: ${missing.join(', ')}`);
  }
}

function readSheet(sheet: ExcelJS.Worksheet, headers: readonly string[]): SheetRow[] {
  const columns = headerIndex(sheet);
  requireHeaders(sheet.name, columns, sheet.name === CLIENT_SHEET ? requiredClientHeaders : requiredProductHeaders);
  const rows: SheetRow[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const values = new Map<string, string>();
    let any = false;
    for (const header of headers) {
      const column = columns.get(normHeader(header));
      const text = column ? readCell(row.getCell(column)) : '';
      if (text) any = true;
      values.set(header, text);
    }
    if (any) rows.push({ row: rowNumber, values, sheetName: sheet.name, columns });
  }
  return rows;
}

function isExampleId(raw: string): boolean {
  return raw.trim() === EXAMPLE_ID_TOKEN;
}

function wideHeader(value: string): string {
  return normHeader(value).replace(/\s*[-–—]\s*/g, ' – ');
}

function isTotalsText(value: string): boolean {
  return normHeader(value).startsWith('סה"כ');
}

interface WideLayout {
  sheet: ExcelJS.Worksheet;
  headerRow: number;
  columns: Map<string, number>;
}

function headerColumns(sheet: ExcelJS.Worksheet, rowNumber: number): Map<string, number> {
  const columns = new Map<string, number>();
  sheet.getRow(rowNumber).eachCell({ includeEmpty: false }, (cell, column) => {
    const name = wideHeader(readCell(cell));
    if (name && !columns.has(name)) columns.set(name, column);
  });
  return columns;
}

function isProductPairHeader(name: string): boolean {
  return name.endsWith(` – ${WIDE_COMPANY}`) || name.endsWith(` – ${WIDE_AMOUNT}`);
}

function productLabelOf(header: string): string | null {
  if (header.endsWith(` – ${WIDE_COMPANY}`)) return header.slice(0, -` – ${WIDE_COMPANY}`.length).trim();
  if (header.endsWith(` – ${WIDE_AMOUNT}`)) return header.slice(0, -` – ${WIDE_AMOUNT}`.length).trim();
  return null;
}

/** A product pair anywhere in the scanned header rows. Names-only is allowed only when this is false. */
export function workbookHasProductPairs(workbook: ExcelJS.Workbook): boolean {
  for (const sheet of workbook.worksheets) {
    const last = Math.min(WIDE_HEADER_SCAN_ROWS, sheet.rowCount);
    for (let rowNumber = 1; rowNumber <= last; rowNumber += 1) {
      if ([...headerColumns(sheet, rowNumber).keys()].some(isProductPairHeader)) return true;
    }
  }
  return false;
}

function workbookHasClientName(workbook: ExcelJS.Workbook): boolean {
  for (const sheet of workbook.worksheets) {
    const last = Math.min(WIDE_HEADER_SCAN_ROWS, sheet.rowCount);
    for (let rowNumber = 1; rowNumber <= last; rowNumber += 1) {
      if (headerColumns(sheet, rowNumber).has(WIDE_NAME)) return true;
    }
  }
  return false;
}

function findWideLayout(workbook: ExcelJS.Workbook): WideLayout | null {
  const sheets = [...workbook.worksheets].sort(
    (left, right) => Number(right.name.trim() === WIDE_SHEET) - Number(left.name.trim() === WIDE_SHEET),
  );
  for (const sheet of sheets) {
    const last = Math.min(WIDE_HEADER_SCAN_ROWS, sheet.rowCount);
    for (let rowNumber = 1; rowNumber <= last; rowNumber += 1) {
      const columns = headerColumns(sheet, rowNumber);
      const hasProduct = [...columns.keys()].some(isProductPairHeader);
      if (columns.has(WIDE_NAME) && hasProduct) return { sheet, headerRow: rowNumber, columns };
    }
  }
  return null;
}

function wideHeaderScanError(workbook: ExcelJS.Workbook): string {
  const sheets = workbook.worksheets;
  if (sheets.length === 0) return 'הקובץ לא מכיל גיליון';
  return sheets
    .map((sheet) => `בגיליון '${sheet.name}' לא נמצאה שורת כותרות עם 'שם לקוח' ב-${WIDE_HEADER_SCAN_ROWS} השורות הראשונות`)
    .join('\n');
}

function isZeroAmount(raw: string): boolean {
  const parsed = parseShekelAgorot(raw);
  return parsed.ok && parsed.agorot === 0n;
}

const wideClientLabels: ReadonlyMap<string, string> = new Map([
  ['שם פרטי', WIDE_NAME],
  ['שם משפחה', WIDE_NAME],
  ['תאריך קשר אחרון', 'תאריך מפגש אחרון'],
  ['גיוס חדש', WIDE_GATHERING],
]);

function wideProductLabels(label: string): ReadonlyMap<string, string> {
  const company = `${label} – ${WIDE_COMPANY}`;
  return new Map([
    ['ת"ז לקוח', WIDE_NAME],
    ['חברה', company],
    ['סוג מוצר', company],
    ['מספר פוליסה/חשבון', company],
    ['יתרה צבורה (₪)', `${label} – ${WIDE_AMOUNT}`],
    ['סוג הפקדה', `${label} – ${WIDE_DEPOSIT}`],
    ['הפקדה חודשית (₪)', `${label} – ${WIDE_MONTHLY}`],
    ['תאריך הצטרפות', 'תאריך חתימה'],
  ]);
}

function readWide(layout: WideLayout): ParsedWorkbook {
  const { sheet, headerRow, columns } = layout;
  const groups = [...new Set([...columns.keys()].map(productLabelOf).filter((label): label is string => Boolean(label)))];
  const read = (row: ExcelJS.Row, header: string): string => {
    const column = columns.get(header);
    return column ? readCell(row.getCell(column)) : '';
  };
  const clients: SheetRow[] = [];
  const products: SheetRow[] = [];
  for (let rowNumber = headerRow + 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    if (isTotalsText(readCell(row.getCell(1)))) continue;
    const rawName = read(row, WIDE_NAME);
    const name = normalizeClientName(rawName);
    if (!name || isTotalsText(name)) continue;
    const nameWhitespace = whitespaceOnlyChange(rawName);
    const nameColumn = columns.get(WIDE_NAME);
    const [firstName = '', ...rest] = name.split(' ');
    const idRaw = read(row, 'ת"ז') || read(row, 'תעודת זהות');
    const signedOn = read(row, 'תאריך חתימה');
    const gatheringRaw = read(row, WIDE_GATHERING);
    const key = clientKeyOf(canonicalIsraeliId(idRaw), name);
    const clientColumns = new Map<string, number>();
    const copyColumn = (header: string, wideHeader: string) => {
      const column = columns.get(wideHeader);
      if (column && !clientColumns.has(header)) clientColumns.set(header, column);
    };
    copyColumn('ת"ז', 'ת"ז');
    copyColumn('ת"ז', 'תעודת זהות');
    copyColumn('תאריך חתימה', 'תאריך חתימה');
    copyColumn('תאריך קשר אחרון', 'תאריך מפגש אחרון');
    copyColumn('גיוס חדש', WIDE_GATHERING);
    if (nameColumn) {
      clientColumns.set('שם פרטי', nameColumn);
      clientColumns.set('שם משפחה', nameColumn);
    }
    clients.push({
      row: rowNumber,
      values: new Map([
        ['ת"ז', idRaw],
        ['שם פרטי', firstName],
        ['שם משפחה', rest.join(' ')],
        ['תאריך קשר אחרון', read(row, 'תאריך מפגש אחרון')],
        ['תאריך חתימה', signedOn],
        ['גיוס חדש', gatheringRaw],
      ]),
      labels: wideClientLabels,
      sheetName: sheet.name,
      columns: clientColumns,
      ...(nameWhitespace ? { nameWhitespace: true } : {}),
      ...(nameWhitespace && nameColumn ? { fileFixes: [{ column: nameColumn, value: name }] } : {}),
    });
    for (const label of groups) {
      const company = read(row, `${label} – ${WIDE_COMPANY}`);
      const amount = read(row, `${label} – ${WIDE_AMOUNT}`);
      const deposit = read(row, `${label} – ${WIDE_DEPOSIT}`);
      const monthly = read(row, `${label} – ${WIDE_MONTHLY}`);
      const noAmount = !amount || isZeroAmount(amount);
      if (!company && !deposit && !monthly && noAmount) continue;
      const productColumns = new Map<string, number>();
      const copyProductColumn = (header: string, wideHeader: string) => {
        const column = columns.get(wideHeader);
        if (column) productColumns.set(header, column);
      };
      copyProductColumn('חברה', `${label} – ${WIDE_COMPANY}`);
      copyProductColumn('יתרה צבורה (₪)', `${label} – ${WIDE_AMOUNT}`);
      copyProductColumn('סוג הפקדה', `${label} – ${WIDE_DEPOSIT}`);
      copyProductColumn('הפקדה חודשית (₪)', `${label} – ${WIDE_MONTHLY}`);
      copyProductColumn('תאריך הצטרפות', 'תאריך חתימה');
      products.push({
        row: rowNumber,
        clientKey: key,
        lineKey: `${rowNumber}:${label}`,
        outsideSystem: !company && !noAmount && OUTSIDE_SYSTEM_LABELS.has(label),
        values: new Map([
          ['ת"ז לקוח', idRaw],
          ['חברה', company],
          ['סוג מוצר', label],
          ['יתרה צבורה (₪)', amount],
          ['הפקדה חודשית (₪)', monthly],
          ['סוג הפקדה', deposit],
          ['תאריך הצטרפות', signedOn],
          ['גיוס חדש', gatheringRaw.trim() === 'כן' ? 'כן' : 'לא'],
        ]),
        labels: wideProductLabels(label),
        sheetName: sheet.name,
        columns: productColumns,
      });
    }
  }
  if (clients.length > MAX_IMPORT_ROWS) {
    throw new DomainError('IMPORT_TOO_LARGE');
  }
  return { format: 'wide', clients, products };
}

const FIX_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3BF' } };

/** Same workbook the advisor uploaded, with approved fixes written in and highlighted. Nothing is stored. */
export async function buildCorrectedWorkbook(buffer: Buffer, cells: ReadonlyMap<string, string>): Promise<Buffer> {
  const parsed = await parseWorkbook(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const painted = new Set<string>();
  const paint = (sheetName: string, rowNumber: number, column: number, value: string, replace = false) => {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) return;
    const mark = `${sheetName}:${rowNumber}:${column}`;
    if (painted.has(mark) && !replace) return;
    painted.add(mark);
    const cell = sheet.getRow(rowNumber).getCell(column);
    cell.value = value;
    cell.fill = FIX_FILL;
  };
  const rows = [...parsed.clients, ...parsed.products];
  for (const row of rows) {
    if (!row.sheetName) continue;
    for (const fix of row.fileFixes ?? []) paint(row.sheetName, row.row, fix.column, fix.value);
  }
  for (const [key, value] of cells) {
    const parsedKey = parseCellKey(key);
    if (!parsedKey) continue;
    const pool = parsedKey.scope === 'client' ? parsed.clients : parsed.products;
    const row = pool.find((item) => (parsedKey.scope === 'product' && item.lineKey ? item.lineKey : String(item.row)) === parsedKey.rowId);
    const column = row?.columns?.get(parsedKey.header);
    if (!row?.sheetName || !column) continue;
    if (parsedKey.header === 'שם פרטי' || parsedKey.header === 'שם משפחה') {
      const first = cells.get(cellKey('client', parsedKey.rowId, 'שם פרטי')) ?? row.values.get('שם פרטי') ?? '';
      const last = cells.get(cellKey('client', parsedKey.rowId, 'שם משפחה')) ?? row.values.get('שם משפחה') ?? '';
      paint(row.sheetName, row.row, column, [first, last].filter(Boolean).join(' '), true);
      continue;
    }
    paint(row.sheetName, row.row, column, value, true);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function parseWorkbook(buffer: Buffer): Promise<ParsedWorkbook> {
  if (buffer.length > MAX_IMPORT_BYTES) {
    throw new DomainError('IMPORT_TOO_LARGE', 'הקובץ גדול מ-5MB');
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new DomainError('IMPORT_SHEET', 'לא הצלחנו לקרוא את קובץ האקסל');
  }
  const clients = worksheetByExactName(workbook, CLIENT_SHEET);
  const products = worksheetByExactName(workbook, PRODUCT_SHEET);
  const template =
    clients != null &&
    products != null &&
    sheetHasHeaders(clients, requiredClientHeaders) &&
    sheetHasHeaders(products, requiredProductHeaders);
  if (!template) {
    // Exact template already failed. A name column plus a product pair is the wide book.
    // Names-only is the last resort, and only when the file has no product columns at all.
    const layout = findWideLayout(workbook);
    if (layout) return readWide(layout);
    if (workbookHasProductPairs(workbook) || !workbookHasClientName(workbook)) {
      throw new DomainError('IMPORT_FORMAT', wideHeaderScanError(workbook));
    }
    return { format: 'names', clients: [], products: [] };
  }
  const clientRows = readSheet(clients, clientHeaders);
  const productRows = readSheet(products, productHeaders);
  const counted =
    clientRows.filter((row) => !isExampleId(row.values.get('ת"ז') ?? '')).length +
    productRows.filter((row) => !isExampleId(row.values.get('ת"ז לקוח') ?? '')).length;
  if (counted > MAX_IMPORT_ROWS) {
    throw new DomainError('IMPORT_TOO_LARGE');
  }
  return { format: 'template', clients: clientRows, products: productRows };
}

export function parseFlexibleDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const local = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
  if (!iso && !local) return null;
  const year = Number(iso?.[1] ?? local?.[3]);
  const month = Number(iso?.[2] ?? local?.[2]);
  const day = Number(iso?.[3] ?? local?.[1]);
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 2200) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return probe.toISOString().slice(0, 10);
}

export function parseShekelAgorot(raw: string): { ok: true; agorot: bigint | null } | { ok: false; message: string } {
  const trimmed = raw.trim().replace(/[₪\s,\u00a0]/g, '');
  if (!trimmed) return { ok: true, agorot: null };
  if (trimmed.startsWith('-')) return { ok: false, message: 'סכום לא יכול להיות שלילי' };
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return { ok: false, message: 'סכום לא תקין' };
  try {
    const agorot = shekelsToAgorot(trimmed);
    if (agorot < 0n) return { ok: false, message: 'סכום לא יכול להיות שלילי' };
    if (agorot > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, message: 'סכום גדול מדי' };
    return { ok: true, agorot };
  } catch {
    return { ok: false, message: 'סכום לא תקין' };
  }
}

function phoneProblem(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15 || !/^[+0-9][0-9\-\s()]*$/.test(trimmed)) return 'טלפון לא תקין';
  return null;
}

function emailProblem(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!z.string().email().safeParse(trimmed).success || trimmed.length > 200) return 'מייל לא תקין';
  return null;
}

function dateProblem(raw: string, today: string, label: string): { iso: string | null; error: string | null; suggestion?: string } {
  const reviewed = reviewDate(raw, today, label);
  return { iso: reviewed.iso, error: reviewed.message, ...(reviewed.suggestion ? { suggestion: reviewed.suggestion } : {}) };
}

function moneyProblem(raw: string): { agorot: number | null; error: string | null; suggestion?: string } {
  const reviewed = reviewAmount(raw);
  return { agorot: reviewed.agorot, error: reviewed.message, ...(reviewed.suggestion ? { suggestion: reviewed.suggestion } : {}) };
}

function sameName(left: string, right: string): boolean {
  return normalizeClientName(left) === normalizeClientName(right);
}

function matchName(names: readonly CatalogName[], raw: string): CatalogName | null {
  return names.find((item) => sameName(item.nameHe, raw)) ?? null;
}

export function parseDepositKind(raw: string): DepositKind | null {
  const compact = normalizeClientName(raw).replace(/\s*\+\s*/g, '+');
  return DEPOSIT_KINDS[compact] ?? null;
}

export interface ProductMappingLine {
  label: string;
  catalogName: string;
  added: boolean;
}

/** Resolves each wide-book product label to a catalog type, or to a pending type the commit adds. */
export function mapWideProducts(
  labels: readonly string[],
  catalog: readonly CatalogName[],
): { byLabel: Map<string, CatalogName>; mapping: ProductMappingLine[] } {
  const byLabel = new Map<string, CatalogName>();
  const mapping: ProductMappingLine[] = [];
  for (const label of labels) {
    if (byLabel.has(label)) continue;
    const candidates = WIDE_PRODUCT_CATALOG[label] ?? [label];
    const found = candidates.flatMap((name) => catalog.filter((item) => sameName(item.nameHe, name)));
    const pick = found.find((item) => item.active !== false) ?? found[0];
    if (pick) {
      byLabel.set(label, pick);
      mapping.push({ label, catalogName: pick.nameHe, added: false });
    } else if (ADDABLE_WIDE_PRODUCTS.has(label)) {
      byLabel.set(label, { id: pendingId('product', label), nameHe: label, active: true });
      mapping.push({ label, catalogName: label, added: true });
    }
  }
  return { byLabel, mapping };
}

export interface UnknownInstitutionDetail {
  name: string;
  rows: number[];
}

/** Company names in the wide book that match neither a catalog name nor an alias, with the sheet rows that use them. */
export function unknownInstitutionDetails(
  products: readonly SheetRow[],
  institutions: readonly CatalogName[],
): UnknownInstitutionDetail[] {
  const unknown = new Map<string, number[]>();
  for (const row of products) {
    const raw = normalizeClientName(row.values.get('חברה') ?? '');
    if (!raw || matchName(institutions, raw)) continue;
    const rows = unknown.get(raw) ?? [];
    if (!rows.includes(row.row)) rows.push(row.row);
    unknown.set(raw, rows);
  }
  return [...unknown.entries()].map(([name, rows]) => ({ name, rows }));
}

/** Company names in the wide book that match neither a catalog name nor an alias, once each. */
export function unknownInstitutionNames(products: readonly SheetRow[], institutions: readonly CatalogName[]): string[] {
  return unknownInstitutionDetails(products, institutions).map((item) => item.name);
}

function relabel(row: SheetRow, errors: CellError[]): CellError[] {
  const labels = row.labels;
  if (!labels) return errors;
  return errors.map((error) => ({ ...error, header: labels.get(error.header) ?? error.header }));
}

function relabelIssues(row: SheetRow, issues: CellIssue[]): CellIssue[] {
  const labels = row.labels;
  if (!labels) return issues;
  return issues.map((issue) => ({ ...issue, header: labels.get(issue.header) ?? issue.header }));
}

export function rowFullName(row: SheetRow): string {
  return nameOf(row).fullName;
}

function nameOf(row: SheetRow): { first: string; last: string; fullName: string } {
  const first = (row.values.get('שם פרטי') ?? '').trim();
  const last = (row.values.get('שם משפחה') ?? '').trim();
  return { first, last, fullName: normalizeClientName([first, last].filter(Boolean).join(' ')) };
}

function applyCellEdits(rows: SheetRow[], scope: 'client' | 'product', cells: ReadonlyMap<string, string> | undefined): void {
  if (!cells || cells.size === 0) return;
  for (const row of rows) {
    const rowId = scope === 'product' && row.lineKey ? row.lineKey : String(row.row);
    for (const header of row.values.keys()) {
      const edited = cells.get(cellKey(scope, rowId, header));
      if (edited !== undefined) row.values.set(header, edited);
    }
  }
}

function collapseTemplateNames(row: SheetRow): number {
  let changed = false;
  for (const header of ['שם פרטי', 'שם משפחה']) {
    const raw = row.values.get(header);
    if (raw == null || !whitespaceOnlyChange(raw)) continue;
    const collapsed = normalizeClientName(raw);
    row.values.set(header, collapsed);
    const column = row.columns?.get(header);
    if (column) row.fileFixes = [...(row.fileFixes ?? []), { column, value: collapsed }];
    changed = true;
  }
  return changed ? 1 : 0;
}

function rowScopeId(row: SheetRow, scope: 'client' | 'product'): string {
  return scope === 'product' && row.lineKey ? row.lineKey : String(row.row);
}

function recordProblem(
  row: SheetRow,
  scope: 'client' | 'product',
  header: string,
  errors: CellError[],
  issues: CellIssue[],
  ignored: ReadonlySet<string>,
  message: string,
  suggestion?: string,
  severity: 'error' | 'warning' = 'error',
  explanation?: string,
): void {
  const key = cellKey(scope, rowScopeId(row, scope), header);
  if (severity === 'warning' && ignored.has(key)) return;
  if (severity === 'error') errors.push({ header, message });
  const kept = suggestion && !(severity === 'error' && ignored.has(key)) ? suggestion : undefined;
  issues.push({ key, header, severity, message: explanation ?? message, ...(kept ? { suggestion: kept } : {}) });
}

function rowCells(row: SheetRow, scope: 'client' | 'product'): PreviewCell[] {
  const rowId = rowScopeId(row, scope);
  return [...row.values.entries()].map(([header, value]) => ({
    key: cellKey(scope, rowId, header),
    header: row.labels?.get(header) ?? header,
    value,
  }));
}

export function assessWorkbook(input: {
  format?: ImportFormat;
  clients: SheetRow[];
  products: SheetRow[];
  sources: readonly CatalogName[];
  institutions: readonly CatalogName[];
  catalogProducts: readonly CatalogName[];
  /** Wide book: product label to catalog type, including pending types. */
  productMap?: ReadonlyMap<string, CatalogName>;
  tracks?: readonly CatalogName[];
  knownByDigits: ReadonlyMap<string, KnownClient>;
  /** Every non-merged client of the tenant by normalized name, archived ones included. */
  knownByName?: ReadonlyMap<string, readonly NamedClient[]>;
  knownAssets: readonly KnownAsset[];
  activeNames: readonly { id: string; normalizedName: string }[];
  today: string;
  /** Wide book: the company that an amount with no company in a bank-managed column maps to. */
  outsideInstitution?: CatalogName | null;
  /** Wide book: per-row preview edits, keyed by the product row's line key. */
  overrides?: ReadonlyMap<string, RowOverride>;
  /** Approved suggestions and inline edits, keyed by cellKey. */
  cells?: ReadonlyMap<string, string>;
  /** Suggestions the advisor chose to ignore. Warnings drop; errors stay, without the suggestion. */
  ignored?: ReadonlySet<string>;
  /** Rows the advisor chose not to import. They are re-checked only if the skip is removed. */
  skipped?: ReadonlySet<string>;
  /** Unknown companies the advisor already typed. Their rows stay importable. */
  acceptedInstitutions?: ReadonlySet<string>;
}): WorkbookAssessment {
  const wide = input.format === 'wide';
  const sheetClients = input.clients.map((row) => ({ ...row, values: new Map(row.values) }));
  const sheetProducts = input.products.map((row) => ({ ...row, values: new Map(row.values) }));
  applyCellEdits(sheetClients, 'client', input.cells);
  applyCellEdits(sheetProducts, 'product', input.cells);
  let whitespaceNames = sheetClients.filter((row) => row.nameWhitespace).length;
  for (const row of sheetClients) whitespaceNames += collapseTemplateNames(row);
  const ignored = input.ignored ?? new Set<string>();
  const skipped = input.skipped ?? new Set<string>();
  const skippedClientKeys = new Set<string>();
  const skippedClientRows = new Set<number>();
  const lines: PreviewLine[] = [];
  const clients: ClientWrite[] = [];
  const clientErrors = new Set<string>();
  const knownByKey = new Map<string, KnownClient>();
  const seenIds = new Set<string>();
  const seenNames = new Map<string, string>();

  const unidentifiedNames = new Map<string, number>();
  for (const row of sheetClients) {
    if (skipped.has(`client:${row.row}`)) continue;
    const idRaw = row.values.get('ת"ז') ?? '';
    if (isExampleId(idRaw) || idRaw.trim()) continue;
    const { fullName } = nameOf(row);
    if (fullName.length >= 2) unidentifiedNames.set(fullName, (unidentifiedNames.get(fullName) ?? 0) + 1);
  }

  for (const row of sheetClients) {
    const idRaw = row.values.get('ת"ז') ?? '';
    if (isExampleId(idRaw)) continue;
    const skipKey = `client:${row.row}`;
    if (skipped.has(skipKey)) {
      const digits = canonicalIsraeliId(idRaw);
      const { fullName } = nameOf(row);
      if (wide) skippedClientRows.add(row.row);
      else skippedClientKeys.add(clientKeyOf(digits, fullName));
      lines.push({
        sheet: CLIENT_SHEET,
        row: row.row,
        status: 'skipped',
        skipKey,
        title: fullName || 'ללא שם',
        idMask: digits ? maskIdNumber(digits) : '—',
        errors: [],
      });
      continue;
    }
    const errors: CellError[] = [];
    const issues: CellIssue[] = [];
    const idReview = reviewIsraeliId(idRaw);
    const digits = idReview.digits;
    if (idReview.message) recordProblem(row, 'client', 'ת"ז', errors, issues, ignored, idReview.message, idReview.suggestion);
    if (digits && seenIds.has(digits)) recordProblem(row, 'client', 'ת"ז', errors, issues, ignored, 'תעודת הזהות מופיעה פעמיים בקובץ. השאירו אותה רק בשורה אחת.');

    const { last, fullName } = nameOf(row);
    if (wide ? !fullName : !last) {
      recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, wide ? 'חסר שם לקוח. כתבו את השם המלא.' : 'חסר שם משפחה. כתבו את שם המשפחה.');
    }
    if (fullName && fullName.length < 2) recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, 'השם קצר מדי. כתבו לפחות שתי אותיות.');

    if (phoneProblem(row.values.get('טלפון') ?? '')) {
      recordProblem(row, 'client', 'טלפון', errors, issues, ignored, 'הטלפון לא ברור. כתבו מספר טלפון, למשל 0501234567.');
    }
    if (emailProblem(row.values.get('מייל') ?? '')) {
      recordProblem(row, 'client', 'מייל', errors, issues, ignored, 'המייל לא נראה תקין. בדקו שהוא מלא, למשל name@example.com.');
    }

    const birth = dateProblem(row.values.get('תאריך לידה') ?? '', input.today, 'תאריך לידה');
    if (birth.error) recordProblem(row, 'client', 'תאריך לידה', errors, issues, ignored, birth.error, birth.suggestion);
    const contact = dateProblem(row.values.get('תאריך קשר אחרון') ?? '', input.today, 'תאריך קשר אחרון');
    if (contact.error) recordProblem(row, 'client', 'תאריך קשר אחרון', errors, issues, ignored, contact.error, contact.suggestion);
    const joined = dateProblem(row.values.get('תאריך חתימה') ?? '', input.today, 'תאריך חתימה');
    if (joined.error) recordProblem(row, 'client', 'תאריך חתימה', errors, issues, ignored, joined.error, joined.suggestion);

    const notes = (row.values.get('הערות') ?? '').trim();
    if (notes.length > 500) recordProblem(row, 'client', 'הערות', errors, issues, ignored, 'ההערות ארוכות מדי. קצרו אותן ל-500 תווים.');

    const gatheringRaw = (row.values.get('גיוס חדש') ?? '').trim();
    if (wide && gatheringRaw && gatheringRaw !== 'כן' && gatheringRaw !== 'לא') {
      recordProblem(row, 'client', 'גיוס חדש', errors, issues, ignored, 'גיוס חדש יכול להיות כן או לא. כתבו כן או לא.');
    }

    const sourceRaw = (row.values.get('מקור לקוח') ?? '').trim();
    const source = sourceRaw ? matchName(input.sources, sourceRaw) : null;
    if (sourceRaw && !source) {
      recordProblem(row, 'client', 'מקור לקוח', errors, issues, ignored, 'מקור הלקוח לא נמצא ברשימה. בחרו מקור מהרשימה, או השאירו את התא ריק.');
    }

    const namesakes = fullName.length >= 2 ? (input.knownByName?.get(fullName) ?? []) : [];
    const activeNamesakes = namesakes.filter((item) => !item.archived);
    let known: KnownClient | undefined = digits ? input.knownByDigits.get(digits) : undefined;
    let setIdNumber = false;
    if (!digits && fullName.length >= 2) {
      const only = activeNamesakes.length === 1 ? activeNamesakes[0] : undefined;
      if ((unidentifiedNames.get(fullName) ?? 0) > 1) {
        recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, 'השם מופיע יותר מפעם אחת בקובץ בלי ת"ז. הוסיפו ת"ז כדי להבדיל ביניהם');
      }
      if (activeNamesakes.length > 1) {
        recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, 'יש במערכת יותר מלקוח אחד עם השם הזה. הוסיפו ת"ז');
      } else if (only) {
        known = { id: only.id, normalizedName: only.normalizedName, archived: false };
      } else if (namesakes.some((item) => item.archived)) {
        recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, 'לקוח עם השם הזה נמצא בארכיון');
      }
    } else if (digits && !known && activeNamesakes.length === 1 && activeNamesakes[0]?.hasIdNumber === false) {
      const only = activeNamesakes[0];
      known = { id: only.id, normalizedName: only.normalizedName, archived: false };
      setIdNumber = true;
    }
    if (known?.archived) recordProblem(row, 'client', 'ת"ז', errors, issues, ignored, 'הלקוח בארכיון. שחזרו אותו מהארכיון לפני הייבוא.');
    if (fullName.length >= 2) {
      const owner = seenNames.get(fullName);
      if (owner !== undefined && owner !== (digits ?? '')) {
        recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, 'כבר יש בקובץ לקוח עם אותו שם');
      }
      const existingName = input.activeNames.find((item) => item.normalizedName === fullName);
      if (existingName && known && existingName.id !== known.id) {
        recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, 'כבר קיים לקוח עם אותו שם');
      } else if (existingName && !known && digits) {
        recordProblem(row, 'client', 'שם משפחה', errors, issues, ignored, 'כבר קיים לקוח עם אותו שם');
      }
    }

    const key = clientKeyOf(digits, fullName);
    const status = errors.length > 0 ? 'error' : known ? 'update' : 'new';
    const labeledIssues = relabelIssues(row, issues);
    lines.push({
      sheet: CLIENT_SHEET,
      row: row.row,
      status,
      skipKey,
      title: fullName || 'ללא שם',
      idMask: digits ? maskIdNumber(digits) : '—',
      errors: relabel(row, errors),
      ...(labeledIssues.length > 0 ? { issues: labeledIssues, cells: rowCells(row, 'client') } : {}),
    });
    if (digits) seenIds.add(digits);
    if (fullName.length >= 2 && !seenNames.has(fullName)) seenNames.set(fullName, digits ?? '');
    if (known) knownByKey.set(key, known);
    if (status === 'error') {
      clientErrors.add(key);
      continue;
    }
    clients.push({
      row: row.row,
      status: known ? 'update' : 'new',
      key,
      digits,
      setIdNumber,
      existingId: known?.id ?? null,
      fullName,
      phone: (row.values.get('טלפון') ?? '').trim() || null,
      email: (row.values.get('מייל') ?? '').trim() || null,
      birthDate: birth.iso,
      sourceId: source?.id ?? null,
      joinedOn: joined.iso,
      lastContactOn: contact.iso,
      notes: notes || null,
    });
  }

  const products: ProductWrite[] = [];
  const seenAssets = new Set<string>();
  let aumAgorot = 0n;
  let outsideAgorot = 0n;

  for (const row of sheetProducts) {
    const idRaw = row.values.get('ת"ז לקוח') ?? '';
    if (isExampleId(idRaw)) continue;
    const productKey = `product:${row.lineKey ?? String(row.row)}`;
    const digitsForSkip = row.clientKey ? canonicalIsraeliId(idRaw) : reviewIsraeliId(idRaw).digits;
    const ownerKey = row.clientKey ?? digitsForSkip;
    const skippedWithClient = wide ? skippedClientRows.has(row.row) : ownerKey != null && ownerKey !== '' && skippedClientKeys.has(ownerKey);
    if (skipped.has(productKey) || skippedWithClient) {
      const companyRaw = normalizeClientName(row.values.get('חברה') ?? '');
      const productRaw = (row.values.get('סוג מוצר') ?? '').trim();
      lines.push({
        sheet: PRODUCT_SHEET,
        row: row.row,
        status: 'skipped',
        skipKey: productKey,
        title: [companyRaw, productRaw].filter(Boolean).join(' · ') || 'מוצר',
        idMask: digitsForSkip ? maskIdNumber(digitsForSkip) : '—',
        errors: [],
      });
      continue;
    }
    const errors: CellError[] = [];
    const issues: CellIssue[] = [];
    const idReview = reviewIsraeliId(idRaw);
    const digits = row.clientKey ? canonicalIsraeliId(idRaw) : idReview.digits;
    if (!row.clientKey && idRaw.trim() && idReview.message) {
      recordProblem(row, 'product', 'ת"ז לקוח', errors, issues, ignored, idReview.message, idReview.suggestion);
    } else if (!row.clientKey && !idRaw.trim()) {
      recordProblem(row, 'product', 'ת"ז לקוח', errors, issues, ignored, 'חסרה תעודת זהות. כתבו את ת"ז של הלקוח מגיליון הלקוחות.');
    }
    const key = row.clientKey ?? digits;

    const known = key ? (knownByKey.get(key) ?? (digits ? input.knownByDigits.get(digits) : undefined)) : undefined;
    const inFile = key ? clients.some((client) => client.key === key) : false;
    if (key && clientErrors.has(key)) {
      recordProblem(row, 'product', 'ת"ז לקוח', errors, issues, ignored, wide ? 'לשורת הלקוח יש שגיאה. תקנו קודם את שורת הלקוח.' : 'לשורת הלקוח של תעודת הזהות הזו יש שגיאה. תקנו קודם את שורת הלקוח.');
    } else if (key && !known && !inFile) {
      recordProblem(row, 'product', 'ת"ז לקוח', errors, issues, ignored, 'אין לקוח עם תעודת הזהות הזו בגיליון או במערכת');
    } else if (known?.archived) {
      recordProblem(row, 'product', 'ת"ז לקוח', errors, issues, ignored, 'הלקוח בארכיון. שחזרו אותו מהארכיון לפני הייבוא.');
    }

    const companyRaw = normalizeClientName(row.values.get('חברה') ?? '');
    const bankManaged = wide && row.outsideSystem === true && !companyRaw;
    const realInstitutions = input.institutions.filter((item) => !isPendingId(item.id));
    const companySuggestion =
      companyRaw && !matchName(realInstitutions, companyRaw)
        ? suggestCompanyName(companyRaw, realInstitutions.map((item) => item.nameHe))
        : null;
    const companyIgnored = companySuggestion != null && ignored.has(cellKey('product', row.lineKey ?? String(row.row), 'חברה'));
    const company = bankManaged
      ? (input.outsideInstitution ?? null)
      : companyRaw
        ? matchName(companySuggestion && !companyIgnored ? realInstitutions : input.institutions, companyRaw)
        : null;
    if (companySuggestion && !companyIgnored) {
      recordProblem(
        row,
        'product',
        'חברה',
        errors,
        issues,
        ignored,
        `השם „${companyRaw}” דומה לחברה „${companySuggestion}” שכבר קיימת. אם זו אותה חברה, אשרו את התיקון.`,
        companySuggestion,
      );
    } else if (!companyRaw && !company) {
      recordProblem(row, 'product', 'חברה', errors, issues, ignored, wide ? 'חסר יצרן לסכום הזה' : 'חסרה חברה');
    } else if (company && isPendingId(company.id) && !input.acceptedInstitutions?.has(company.nameHe)) {
      recordProblem(
        row,
        'product',
        'חברה',
        errors,
        issues,
        ignored,
        `החברה „${companyRaw}” לא קיימת במערכת. בחרו את הסוג שלה, או תקנו את השם, או דלגו על השורה.`,
      );
    } else if (!company) {
      recordProblem(row, 'product', 'חברה', errors, issues, ignored, 'החברה לא נמצאת ברשימת החברות');
    }
    const outsideSystem = company?.outsideSystem === true;
    const override = row.lineKey ? input.overrides?.get(row.lineKey) : undefined;

    const productRaw = (row.values.get('סוג מוצר') ?? '').trim();
    const product = productRaw ? (input.productMap?.get(productRaw) ?? matchName(input.catalogProducts, productRaw)) : null;
    if (!productRaw) recordProblem(row, 'product', 'סוג מוצר', errors, issues, ignored, 'חסר סוג מוצר. כתבו את סוג המוצר מהרשימה.');
    else if (!product) recordProblem(row, 'product', 'סוג מוצר', errors, issues, ignored, 'סוג המוצר לא נמצא ברשימה. בדקו את האיות, או בחרו סוג מהרשימה.');
    else if (product.active === false) recordProblem(row, 'product', 'סוג מוצר', errors, issues, ignored, 'סוג המוצר לא פעיל. בחרו סוג מוצר פעיל.');

    const track = (row.values.get('מסלול') ?? '').trim();
    if (track.length > 120) recordProblem(row, 'product', 'מסלול', errors, issues, ignored, 'שם המסלול ארוך מדי. קצרו אותו.');
    const investmentRaw = (row.values.get('מסלול השקעה') ?? '').trim();
    const allowsTrack = product?.allowsInvestmentTrack === true;
    let investmentTrackId: string | null = null;
    if (investmentRaw && !allowsTrack) {
      recordProblem(row, 'product', 'מסלול השקעה', errors, issues, ignored, 'למוצר הזה אין מסלול השקעה. השאירו את התא ריק.');
    } else if (investmentRaw) {
      const matchedTrack = matchName(input.tracks ?? [], investmentRaw);
      if (!matchedTrack) recordProblem(row, 'product', 'מסלול השקעה', errors, issues, ignored, 'מסלול ההשקעה לא נמצא ברשימה. בדקו את האיות.');
      else investmentTrackId = matchedTrack.id;
    }
    const policy = (row.values.get('מספר פוליסה/חשבון') ?? '').trim();
    if (policy.length > 80) recordProblem(row, 'product', 'מספר פוליסה/חשבון', errors, issues, ignored, 'מספר הפוליסה ארוך מדי. קצרו אותו.');

    const balanceReview = moneyProblem(row.values.get('יתרה צבורה (₪)') ?? '');
    if (balanceReview.error) recordProblem(row, 'product', 'יתרה צבורה (₪)', errors, issues, ignored, balanceReview.error, balanceReview.suggestion);
    const balance = balanceReview.agorot;
    const monthlyRaw = override?.monthlyDeposit !== undefined ? (override.monthlyDeposit ?? '') : (row.values.get('הפקדה חודשית (₪)') ?? '');
    const monthlyReview = moneyProblem(monthlyRaw);
    if (monthlyReview.error) recordProblem(row, 'product', 'הפקדה חודשית (₪)', errors, issues, ignored, monthlyReview.error, monthlyReview.suggestion);
    const monthly = monthlyReview.agorot;
    const oneTimeReview = moneyProblem(row.values.get('הפקדה חד-פעמית כולל ניוד (₪)') ?? '');
    if (oneTimeReview.error) recordProblem(row, 'product', 'הפקדה חד-פעמית כולל ניוד (₪)', errors, issues, ignored, oneTimeReview.error, oneTimeReview.suggestion);
    const oneTime = oneTimeReview.agorot;

    const depositRaw = (row.values.get('סוג הפקדה') ?? '').trim();
    const depositKind = depositRaw ? parseDepositKind(depositRaw) : null;
    if (depositRaw && !depositKind) recordProblem(row, 'product', 'סוג הפקדה', errors, issues, ignored, 'סוג הפקדה לא מוכר');

    const opened = dateProblem(row.values.get('תאריך הצטרפות') ?? '', input.today, 'תאריך הצטרפות');
    if (opened.error) recordProblem(row, 'product', 'תאריך הצטרפות', errors, issues, ignored, opened.error, opened.suggestion);

    const recruitRaw = (row.values.get('גיוס חדש') ?? '').trim();
    let newRecruitment = false;
    if (!recruitRaw || recruitRaw === 'לא') newRecruitment = false;
    else if (recruitRaw === 'כן') newRecruitment = true;
    else recordProblem(row, 'product', 'גיוס חדש', errors, issues, ignored, 'גיוס חדש יכול להיות כן או לא. כתבו כן או לא.');

    const risks = product?.nameHe.trim() === 'סיכונים';
    const existingAsset =
      known && company && product
        ? input.knownAssets.find(
            (asset) =>
              asset.clientId === known.id &&
              asset.institutionId === company.id &&
              asset.productId === product.id &&
              asset.policyNumber === policy,
          )
        : undefined;
    const balanceInvalid = errors.some((error) => error.header === 'יתרה צבורה (₪)');
    if (balance == null && !balanceInvalid && (wide || (!existingAsset && !risks))) {
      recordProblem(row, 'product', 'יתרה צבורה (₪)', errors, issues, ignored, wide ? 'חסר סכום ליצרן הזה' : 'צריך להזין יתרה צבורה');
    }
    if (!wide && newRecruitment && (oneTime ?? 0) <= 0 && (monthly ?? 0) <= 0) {
      recordProblem(row, 'product', 'גיוס חדש', errors, issues, ignored, 'גיוס חדש דורש סכום הפקדה. כתבו הפקדה חד-פעמית או הפקדה חודשית.');
    }

    const pension = product != null && PENSION_PRODUCTS.has(product.nameHe.trim());
    const gatheringEligible = wide && !existingAsset && !outsideSystem;
    const gatheringWanted = override?.newRecruitment ?? newRecruitment;
    let dealDate: string | null = null;
    if (wide) {
      newRecruitment = gatheringEligible && gatheringWanted;
      if (newRecruitment && company && isPendingId(company.id) && !input.acceptedInstitutions?.has(company.nameHe)) {
        recordProblem(
          row,
          'product',
          'גיוס חדש',
          errors,
          issues,
          ignored,
          'אין תעריף עמלת היקף לחברה ולסוג המוצר האלה, ולכן אי אפשר לסמן גיוס חדש',
        );
      }
      if (override?.dealDate !== undefined) {
        const chosen = dateProblem(override.dealDate ?? '', input.today, 'תאריך עסקה');
        if (newRecruitment && chosen.error) recordProblem(row, 'product', 'תאריך עסקה', errors, issues, ignored, chosen.error, chosen.suggestion);
        dealDate = chosen.iso;
      } else {
        dealDate = opened.iso;
      }
      if (newRecruitment && !dealDate && !errors.some((error) => error.header === 'תאריך עסקה' || error.header === 'תאריך הצטרפות')) {
        recordProblem(
          row,
          'product',
          'תאריך הצטרפות',
          errors,
          issues,
          ignored,
          'חסר תאריך חתימה לגיוס חדש',
          undefined,
          'error',
          'חסר תאריך חתימה לגיוס חדש. מלאו את תאריך העסקה בשורה.',
        );
      }
      const monthlyInvalid = errors.some((error) => error.header === 'הפקדה חודשית (₪)');
      if (newRecruitment && pension && (monthly ?? 0) <= 0 && !monthlyInvalid) {
        recordProblem(
          row,
          'product',
          'הפקדה חודשית (₪)',
          errors,
          issues,
          ignored,
          'חסרה הפקדה חודשית לגיוס חדש בקרן פנסיה',
          undefined,
          'error',
          'חסרה הפקדה חודשית לגיוס חדש בקרן פנסיה. מלאו אותה בשורה. אין לגזור אותה מהסכום.',
        );
      }
    }
    const gathering: GatheringView | undefined =
      wide && row.lineKey
        ? {
            key: row.lineKey,
            eligible: gatheringEligible,
            newRecruitment: gatheringEligible && gatheringWanted,
            dealDate: gatheringEligible ? dealDate : null,
            monthlyDeposit: monthlyRaw.trim() || null,
            monthlyRequired: pension,
          }
        : undefined;

    const assetKey = `${key ?? ''}|${company?.id ?? ''}|${product?.id ?? ''}|${policy}`;
    if (key && company && product && seenAssets.has(assetKey)) {
      recordProblem(
        row,
        'product',
        'מספר פוליסה/חשבון',
        errors,
        issues,
        ignored,
        wide ? 'כבר יש בשורה מוצר עם אותה חברה ואותו סוג מוצר בקטלוג' : 'המוצר מופיע פעמיים בקובץ',
      );
    }

    const status = errors.length > 0 ? 'error' : existingAsset ? 'update' : 'new';
    const labeledIssues = relabelIssues(row, issues);
    lines.push({
      sheet: PRODUCT_SHEET,
      row: row.row,
      status,
      skipKey: productKey,
      title: [companyRaw || company?.nameHe, product?.nameHe ?? productRaw].filter(Boolean).join(' · ') || 'מוצר',
      idMask: digits ? maskIdNumber(digits) : '—',
      errors: relabel(row, errors),
      ...(labeledIssues.length > 0 ? { issues: labeledIssues, cells: rowCells(row, 'product') } : {}),
      ...(gathering ? { gathering } : {}),
      ...(outsideSystem ? { outsideSystem: true } : {}),
    });
    if (key && company && product) seenAssets.add(assetKey);
    if (status === 'error' || !key || !company || !product) continue;
    if (balance != null) {
      if (outsideSystem) outsideAgorot += BigInt(balance);
      else aumAgorot += BigInt(balance);
    }
    products.push({
      row: row.row,
      ...(row.lineKey ? { lineKey: row.lineKey } : {}),
      status: existingAsset ? 'update' : 'new',
      clientKey: key,
      existingClientId: known?.id ?? null,
      institutionId: company.id,
      institutionName: company.nameHe,
      productId: product.id,
      productName: product.nameHe,
      depositKind,
      trackName: track || null,
      investmentTrackId,
      policyNumber: policy || null,
      balanceAgorot: balance,
      monthlyAgorot: monthly,
      oneTimeAgorot: oneTime,
      openedOn: (newRecruitment ? dealDate : null) ?? opened.iso ?? input.today,
      newRecruitment,
      ...(outsideSystem ? { outsideSystem: true } : {}),
      ...(wide && newRecruitment ? { gatheringOneTimeAgorot: pension ? null : balance } : {}),
    });
  }

  return { lines, clients, products, aumAgorot, outsideAgorot, whitespaceNames };
}

function listFormula(column: string, count: number): string {
  return `'${LIST_SHEET}'!$${column}$1:$${column}$${count}`;
}

function validationsOf(sheet: ExcelJS.Worksheet): { add: (range: string, rule: object) => void; model?: unknown } {
  return (sheet as ExcelJS.Worksheet & { dataValidations: { add: (range: string, rule: object) => void; model?: unknown } }).dataValidations;
}

function addList(sheet: ExcelJS.Worksheet, range: string, formula: string): void {
  validationsOf(sheet).add(range, {
    type: 'list',
    allowBlank: true,
    formulae: [formula],
    showErrorMessage: true,
    errorStyle: 'stop',
    errorTitle: 'ערך לא ברשימה',
    error: 'בחרו ערך מהרשימה',
  });
}

function addDateValidation(sheet: ExcelJS.Worksheet, range: string): void {
  validationsOf(sheet).add(range, {
    type: 'date',
    operator: 'between',
    allowBlank: true,
    formulae: [new Date(1900, 0, 1), new Date(2200, 11, 31)],
    showErrorMessage: true,
    errorStyle: 'stop',
    errorTitle: 'תאריך לא תקין',
    error: 'הזינו תאריך בפורמט dd/mm/yyyy',
  });
}

function templateDate(iso: string): Date {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

function fitColumns(sheet: ExcelJS.Worksheet, headers: readonly string[], floors: readonly number[]): void {
  headers.forEach((header, index) => {
    const column = sheet.getColumn(index + 1);
    column.width = Math.max(floors[index] ?? 14, header.length + 4);
  });
}

export async function buildImportTemplate(input: {
  sources: readonly string[];
  institutions: readonly string[];
  products: readonly string[];
  tracks?: readonly string[];
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = productName;
  const sheetView = { rightToLeft: true, state: 'frozen' as const, ySplit: 1 };
  const clients = workbook.addWorksheet(CLIENT_SHEET, { views: [sheetView] });
  const products = workbook.addWorksheet(PRODUCT_SHEET, { views: [sheetView] });
  const guide = workbook.addWorksheet(GUIDE_SHEET, { views: [{ rightToLeft: true }] });
  const lists = workbook.addWorksheet(LIST_SHEET, { state: 'veryHidden' });

  const sourceNames = [...input.sources];
  const institutionNames = [...input.institutions];
  const productNames = [...input.products];
  sourceNames.forEach((name, index) => {
    lists.getCell(index + 1, 1).value = name;
  });
  institutionNames.forEach((name, index) => {
    lists.getCell(index + 1, 2).value = name;
  });
  productNames.forEach((name, index) => {
    lists.getCell(index + 1, 3).value = name;
  });
  lists.getCell(1, 4).value = 'כן';
  lists.getCell(2, 4).value = 'לא';
  const trackNames = [...(input.tracks ?? [])];
  trackNames.forEach((name, index) => {
    lists.getCell(index + 1, 5).value = name;
  });

  clients.addRow([...clientHeaders]);
  clients.getRow(1).font = { bold: true };
  clients.addRow([
    EXAMPLE_ID_TOKEN,
    'דוגמה',
    'לא-אמיתי',
    '0500000000',
    'example@example.com',
    templateDate('1990-01-01'),
    sourceNames[0] ?? '',
    templateDate('2020-01-01'),
    'שורת דוגמה. הייבוא מתעלם ממנה.',
  ]);
  clients.getRow(2).font = { color: { argb: 'FF6B7280' }, italic: true };
  clients.getCell('A2').note = 'שורת דוגמה. הייבוא מתעלם ממנה.';
  clients.getColumn(1).numFmt = '@';
  clients.getColumn(6).numFmt = 'dd/mm/yyyy';
  clients.getColumn(8).numFmt = 'dd/mm/yyyy';

  products.addRow([...productHeaders]);
  products.getRow(1).font = { bold: true };
  products.addRow([
    EXAMPLE_ID_TOKEN,
    institutionNames[0] ?? 'חברה לדוגמה',
    productNames[0] ?? 'מוצר לדוגמה',
    'מסלול כללי',
    'POL-EXAMPLE',
    1,
    0,
    0,
    templateDate('2020-01-01'),
    'לא',
    trackNames[0] ?? '',
  ]);
  products.getRow(2).font = { color: { argb: 'FF6B7280' }, italic: true };
  products.getCell('A2').note = 'שורת דוגמה. הייבוא מתעלם ממנה.';
  products.getColumn(1).numFmt = '@';
  products.getColumn(5).numFmt = '@';
  for (const column of [6, 7, 8]) products.getColumn(column).numFmt = '#,##0.00';
  products.getColumn(9).numFmt = 'dd/mm/yyyy';

  const last = MAX_IMPORT_ROWS + 1;
  if (sourceNames.length > 0) addList(clients, `G2:G${last}`, listFormula('A', sourceNames.length));
  if (institutionNames.length > 0) addList(products, `B2:B${last}`, listFormula('B', institutionNames.length));
  if (productNames.length > 0) addList(products, `C2:C${last}`, listFormula('C', productNames.length));
  addList(products, `J2:J${last}`, listFormula('D', 2));
  if (trackNames.length > 0) addList(products, `K2:K${last}`, listFormula('E', trackNames.length));
  addDateValidation(clients, `F2:F${last}`);
  addDateValidation(clients, `H2:H${last}`);
  addDateValidation(products, `I2:I${last}`);

  fitColumns(clients, clientHeaders, [16, 14, 16, 16, 32, 16, 18, 22, 28]);
  fitColumns(products, productHeaders, [16, 18, 16, 14, 24, 18, 22, 36, 18, 14, 22]);

  const instructions = [
    'הוראות לייבוא לקוחות ומוצרים',
    'מלאו את הגיליון לקוחות ואת הגיליון מוצרים. שורת הכותרת חייבת להישאר בעברית.',
    'המערכת מזהה עמודות לפי שם הכותרת, לא לפי המיקום שלהן.',
    'שם משפחה הוא חובה. תעודת זהות לא חובה, אבל אם היא מוזנת היא נבדקת כולל ספרת ביקורת. אפשר להזין אותה עם אפס מוביל או בלעדיו.',
    'לקוח בלי תעודת זהות מזוהה לפי השם המלא. אם מוסיפים לו תעודת זהות מאוחר יותר, הוא מתעדכן ולא נוצר לקוח כפול. שורה בגיליון מוצרים צריכה תעודת זהות של לקוח.',
    'עמודות תעודת הזהות ומספר הפוליסה הן טקסט, כדי שאפסים מובילים יישמרו. תאריכים הם dd/mm/yyyy. סכומי השקלים הם מספרים עם מפריד אלפים.',
    'מקור לקוח, חברה, סוג מוצר ומסלול השקעה נבחרים מהרשימה הנפתחת. הרשימות נבנות מהקטלוג של המשרד. מסלול השקעה הוא אופציונלי, ורק לגמל, השתלמות, גמל להשקעה, פנסיה וחיסכון.',
    'גיוס חדש: לא הוא ברירת המחדל. המוצר נשמר כהחזקה קיימת, עם יתרה ושכר בסיס, בלי עמלת היקף.',
    'גיוס חדש: כן יוצר גם עסקה במסלול הרגיל, ודורש סכום הפקדה חודשית או חד-פעמית.',
    'העלאה חוזרת של אותו קובץ מעדכנת לקוח לפי תעודת זהות, או לפי השם המלא כשאין תעודת זהות, ומוצר לפי לקוח, חברה, סוג מוצר ומספר פוליסה. היא לא יוצרת כפילות.',
    `אפשר להעלות גם את קובץ תיק הלקוחות, עם הגיליון "${WIDE_SHEET}": שורה לכל לקוח, ועמודות יצרן וסכום לכל סוג מוצר.`,
    'תא ריק בעדכון לא מוחק ערך שכבר שמור.',
    `שורת הדוגמה מסומנת בתעודת זהות "${EXAMPLE_ID_TOKEN}". הייבוא מתעלם ממנה. אל תשתמשו בפרטים אמיתיים בשורה הזו.`,
    'אפשר לייבא עד 5,000 שורות, וקובץ עד 5MB. לא נשמר עותק של הקובץ.',
    'לא נכתב דבר למערכת לפני לחיצה על אשר ייבוא, ורק אם אין שגיאות.',
  ];
  instructions.forEach((line, index) => {
    guide.getCell(index + 1, 1).value = line;
  });
  guide.getColumn(1).width = 110;
  guide.getCell(1, 1).font = { bold: true };

  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}
