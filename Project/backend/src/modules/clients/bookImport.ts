import ExcelJS from 'exceljs';
import { z } from 'zod';
import { productName } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { shekelsToAgorot } from '../commission/money.js';
import { EXAMPLE_ID_TOKEN, canonicalIsraeliId, israeliIdProblem, maskIdNumber } from './idNumber.js';
import { normalizeClientName } from './names.js';

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

export const CLIENT_SHEET = 'לקוחות';
export const PRODUCT_SHEET = 'מוצרים';
export const GUIDE_SHEET = 'הוראות';
const LIST_SHEET = 'רשימות';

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
}

export interface KnownClient {
  id: string;
  normalizedName: string;
  archived: boolean;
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
  status: 'new' | 'update' | 'error';
  title: string;
  idMask: string;
  errors: CellError[];
}

export interface ClientWrite {
  row: number;
  status: 'new' | 'update';
  digits: string;
  existingId: string | null;
  fullName: string;
  phone: string | null;
  email: string | null;
  birthDate: string | null;
  sourceId: string | null;
  lastContactOn: string | null;
  notes: string | null;
}

export interface ProductWrite {
  row: number;
  status: 'new' | 'update';
  digits: string;
  existingClientId: string | null;
  institutionId: string;
  productId: string;
  productName: string;
  trackName: string | null;
  investmentTrackId?: string | null;
  policyNumber: string | null;
  balanceAgorot: number | null;
  monthlyAgorot: number | null;
  oneTimeAgorot: number | null;
  openedOn: string;
  newRecruitment: boolean;
}

export interface WorkbookAssessment {
  lines: PreviewLine[];
  clients: ClientWrite[];
  products: ProductWrite[];
  aumAgorot: bigint;
}

interface SheetRow {
  row: number;
  values: Map<string, string>;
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
  if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') return value.text.trim();
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text).join('').trim();
  }
  if (typeof value === 'object' && 'result' in value) return cellText(value.result as ExcelJS.CellValue);
  return '';
}

function headerIndex(sheet: ExcelJS.Worksheet): Map<string, number> {
  const map = new Map<string, number>();
  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, column) => {
    const name = normHeader(cellText(cell.value));
    if (name) map.set(name, column);
  });
  return map;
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
      const text = column ? cellText(row.getCell(column).value) : '';
      if (text) any = true;
      values.set(header, text);
    }
    if (any) rows.push({ row: rowNumber, values });
  }
  return rows;
}

function isExampleId(raw: string): boolean {
  return raw.trim() === EXAMPLE_ID_TOKEN;
}

export async function parseWorkbook(buffer: Buffer): Promise<{ clients: SheetRow[]; products: SheetRow[] }> {
  if (buffer.length > MAX_IMPORT_BYTES) {
    throw new DomainError('IMPORT_TOO_LARGE', 'הקובץ גדול מ-5MB');
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new DomainError('IMPORT_SHEET', 'לא הצלחנו לקרוא את קובץ האקסל');
  }
  const clients = workbook.getWorksheet(CLIENT_SHEET);
  const products = workbook.getWorksheet(PRODUCT_SHEET);
  if (!clients || !products) {
    throw new DomainError('IMPORT_SHEET');
  }
  const clientRows = readSheet(clients, clientHeaders);
  const productRows = readSheet(products, productHeaders);
  const counted =
    clientRows.filter((row) => !isExampleId(row.values.get('ת"ז') ?? '')).length +
    productRows.filter((row) => !isExampleId(row.values.get('ת"ז לקוח') ?? '')).length;
  if (counted > MAX_IMPORT_ROWS) {
    throw new DomainError('IMPORT_TOO_LARGE');
  }
  return { clients: clientRows, products: productRows };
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

function dateProblem(raw: string, today: string, label: string): { iso: string | null; error: string | null } {
  if (!raw.trim()) return { iso: null, error: null };
  const iso = parseFlexibleDate(raw);
  if (!iso) return { iso: null, error: `${label} לא תקין` };
  if (iso > today) return { iso: null, error: `${label} עתידי` };
  return { iso, error: null };
}

function moneyField(raw: string, header: string, errors: CellError[]): number | null {
  const parsed = parseShekelAgorot(raw);
  if (!parsed.ok) {
    errors.push({ header, message: parsed.message });
    return null;
  }
  return parsed.agorot == null ? null : Number(parsed.agorot);
}

function matchName(names: readonly CatalogName[], raw: string): CatalogName | null {
  const wanted = raw.trim();
  return names.find((item) => item.nameHe.trim() === wanted) ?? null;
}

export function assessWorkbook(input: {
  clients: SheetRow[];
  products: SheetRow[];
  sources: readonly CatalogName[];
  institutions: readonly CatalogName[];
  catalogProducts: readonly CatalogName[];
  tracks?: readonly CatalogName[];
  knownByDigits: ReadonlyMap<string, KnownClient>;
  knownAssets: readonly KnownAsset[];
  activeNames: readonly { id: string; normalizedName: string }[];
  today: string;
}): WorkbookAssessment {
  const lines: PreviewLine[] = [];
  const clients: ClientWrite[] = [];
  const clientErrors = new Set<string>();
  const seenIds = new Set<string>();
  const seenNames = new Map<string, string>();

  for (const row of input.clients) {
    const idRaw = row.values.get('ת"ז') ?? '';
    if (isExampleId(idRaw)) continue;
    const errors: CellError[] = [];
    const problem = israeliIdProblem(idRaw);
    const digits = canonicalIsraeliId(idRaw);
    if (problem === 'empty') errors.push({ header: 'ת"ז', message: 'חסרה תעודת זהות' });
    else if (problem === 'format' || problem === 'checksum') errors.push({ header: 'ת"ז', message: 'ת"ז לא תקינה' });
    if (digits && seenIds.has(digits)) errors.push({ header: 'ת"ז', message: 'תעודת זהות מופיעה פעמיים בקובץ' });

    const first = (row.values.get('שם פרטי') ?? '').trim();
    const last = (row.values.get('שם משפחה') ?? '').trim();
    if (!last) errors.push({ header: 'שם משפחה', message: 'חסר שם משפחה' });
    const fullName = normalizeClientName([first, last].filter(Boolean).join(' '));
    if (last && fullName.length < 2) errors.push({ header: 'שם משפחה', message: 'השם קצר מדי' });

    const phoneMessage = phoneProblem(row.values.get('טלפון') ?? '');
    if (phoneMessage) errors.push({ header: 'טלפון', message: phoneMessage });
    const emailMessage = emailProblem(row.values.get('מייל') ?? '');
    if (emailMessage) errors.push({ header: 'מייל', message: emailMessage });

    const birth = dateProblem(row.values.get('תאריך לידה') ?? '', input.today, 'תאריך לידה');
    if (birth.error) errors.push({ header: 'תאריך לידה', message: birth.error });
    const contact = dateProblem(row.values.get('תאריך קשר אחרון') ?? '', input.today, 'תאריך קשר אחרון');
    if (contact.error) errors.push({ header: 'תאריך קשר אחרון', message: contact.error });

    const notes = (row.values.get('הערות') ?? '').trim();
    if (notes.length > 500) errors.push({ header: 'הערות', message: 'ההערות ארוכות מדי' });

    const sourceRaw = (row.values.get('מקור לקוח') ?? '').trim();
    const source = sourceRaw ? matchName(input.sources, sourceRaw) : null;
    if (sourceRaw && !source) errors.push({ header: 'מקור לקוח', message: 'מקור הלקוח לא נמצא בקטלוג' });

    const known = digits ? input.knownByDigits.get(digits) : undefined;
    if (known?.archived) errors.push({ header: 'ת"ז', message: 'הלקוח בארכיון' });
    if (fullName.length >= 2) {
      const owner = seenNames.get(fullName);
      if (owner && owner !== digits) errors.push({ header: 'שם משפחה', message: 'כבר יש בקובץ לקוח עם אותו שם' });
      const existingName = input.activeNames.find((item) => item.normalizedName === fullName);
      if (existingName && existingName.id !== known?.id) {
        errors.push({ header: 'שם משפחה', message: 'כבר קיים לקוח עם אותו שם' });
      }
    }

    const status = errors.length > 0 ? 'error' : known ? 'update' : 'new';
    lines.push({
      sheet: CLIENT_SHEET,
      row: row.row,
      status,
      title: fullName || 'ללא שם',
      idMask: digits ? maskIdNumber(digits) : '—',
      errors,
    });
    if (digits) seenIds.add(digits);
    if (fullName.length >= 2 && !seenNames.has(fullName)) seenNames.set(fullName, digits ?? '');
    if (status === 'error') {
      if (digits) clientErrors.add(digits);
      continue;
    }
    if (!digits) continue;
    clients.push({
      row: row.row,
      status: known ? 'update' : 'new',
      digits,
      existingId: known?.id ?? null,
      fullName,
      phone: (row.values.get('טלפון') ?? '').trim() || null,
      email: (row.values.get('מייל') ?? '').trim() || null,
      birthDate: birth.iso,
      sourceId: source?.id ?? null,
      lastContactOn: contact.iso,
      notes: notes || null,
    });
  }

  const products: ProductWrite[] = [];
  const seenAssets = new Set<string>();
  let aumAgorot = 0n;

  for (const row of input.products) {
    const idRaw = row.values.get('ת"ז לקוח') ?? '';
    if (isExampleId(idRaw)) continue;
    const errors: CellError[] = [];
    const problem = israeliIdProblem(idRaw);
    const digits = canonicalIsraeliId(idRaw);
    if (problem === 'empty') errors.push({ header: 'ת"ז לקוח', message: 'חסרה תעודת זהות' });
    else if (problem === 'format' || problem === 'checksum') errors.push({ header: 'ת"ז לקוח', message: 'ת"ז לא תקינה' });

    const known = digits ? input.knownByDigits.get(digits) : undefined;
    const inFile = digits ? clients.some((client) => client.digits === digits) : false;
    if (digits && clientErrors.has(digits)) {
      errors.push({ header: 'ת"ז לקוח', message: 'לשורת הלקוח של תעודת הזהות הזו יש שגיאה' });
    } else if (digits && !known && !inFile) {
      errors.push({ header: 'ת"ז לקוח', message: 'אין לקוח עם תעודת הזהות הזו בגיליון או במערכת' });
    } else if (known?.archived) {
      errors.push({ header: 'ת"ז לקוח', message: 'הלקוח בארכיון' });
    }

    const companyRaw = (row.values.get('חברה') ?? '').trim();
    const company = companyRaw ? matchName(input.institutions, companyRaw) : null;
    if (!companyRaw) errors.push({ header: 'חברה', message: 'חסרה חברה' });
    else if (!company) errors.push({ header: 'חברה', message: 'החברה לא נמצאת ברשימת החברות' });

    const productRaw = (row.values.get('סוג מוצר') ?? '').trim();
    const product = productRaw ? matchName(input.catalogProducts, productRaw) : null;
    if (!productRaw) errors.push({ header: 'סוג מוצר', message: 'חסר סוג מוצר' });
    else if (!product) errors.push({ header: 'סוג מוצר', message: 'סוג המוצר לא נמצא בקטלוג' });
    else if (product.active === false) errors.push({ header: 'סוג מוצר', message: 'סוג המוצר לא פעיל' });

    const track = (row.values.get('מסלול') ?? '').trim();
    if (track.length > 120) errors.push({ header: 'מסלול', message: 'שם המסלול ארוך מדי' });
    const investmentRaw = (row.values.get('מסלול השקעה') ?? '').trim();
    const allowsTrack = product?.allowsInvestmentTrack === true;
    let investmentTrackId: string | null = null;
    if (investmentRaw && !allowsTrack) {
      errors.push({ header: 'מסלול השקעה', message: 'למוצר הזה אין מסלול השקעה' });
    } else if (investmentRaw) {
      const matchedTrack = matchName(input.tracks ?? [], investmentRaw);
      if (!matchedTrack) errors.push({ header: 'מסלול השקעה', message: 'מסלול ההשקעה לא נמצא ברשימה' });
      else investmentTrackId = matchedTrack.id;
    }
    const policy = (row.values.get('מספר פוליסה/חשבון') ?? '').trim();
    if (policy.length > 80) errors.push({ header: 'מספר פוליסה/חשבון', message: 'מספר הפוליסה ארוך מדי' });

    const balance = moneyField(row.values.get('יתרה צבורה (₪)') ?? '', 'יתרה צבורה (₪)', errors);
    const monthly = moneyField(row.values.get('הפקדה חודשית (₪)') ?? '', 'הפקדה חודשית (₪)', errors);
    const oneTime = moneyField(row.values.get('הפקדה חד-פעמית כולל ניוד (₪)') ?? '', 'הפקדה חד-פעמית כולל ניוד (₪)', errors);

    const opened = dateProblem(row.values.get('תאריך הצטרפות') ?? '', input.today, 'תאריך הצטרפות');
    if (opened.error) errors.push({ header: 'תאריך הצטרפות', message: opened.error });

    const recruitRaw = (row.values.get('גיוס חדש') ?? '').trim();
    let newRecruitment = false;
    if (!recruitRaw || recruitRaw === 'לא') newRecruitment = false;
    else if (recruitRaw === 'כן') newRecruitment = true;
    else errors.push({ header: 'גיוס חדש', message: 'גיוס חדש יכול להיות כן או לא' });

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
    if (!existingAsset && !risks && balance == null && !errors.some((error) => error.header === 'יתרה צבורה (₪)')) {
      errors.push({ header: 'יתרה צבורה (₪)', message: 'צריך להזין יתרה צבורה' });
    }
    if (newRecruitment && (oneTime ?? 0) <= 0 && (monthly ?? 0) <= 0) {
      errors.push({ header: 'גיוס חדש', message: 'גיוס חדש דורש סכום הפקדה' });
    }

    const assetKey = `${digits ?? ''}|${company?.id ?? ''}|${product?.id ?? ''}|${policy}`;
    if (digits && company && product && seenAssets.has(assetKey)) {
      errors.push({ header: 'מספר פוליסה/חשבון', message: 'המוצר מופיע פעמיים בקובץ' });
    }

    const status = errors.length > 0 ? 'error' : existingAsset ? 'update' : 'new';
    lines.push({
      sheet: PRODUCT_SHEET,
      row: row.row,
      status,
      title: [companyRaw, productRaw].filter(Boolean).join(' · ') || 'מוצר',
      idMask: digits ? maskIdNumber(digits) : '—',
      errors,
    });
    if (digits && company && product) seenAssets.add(assetKey);
    if (status === 'error' || !digits || !company || !product) continue;
    if (balance != null) aumAgorot += BigInt(balance);
    products.push({
      row: row.row,
      status: existingAsset ? 'update' : 'new',
      digits,
      existingClientId: known?.id ?? null,
      institutionId: company.id,
      productId: product.id,
      productName: product.nameHe,
      trackName: track || null,
      investmentTrackId,
      policyNumber: policy || null,
      balanceAgorot: balance,
      monthlyAgorot: monthly,
      oneTimeAgorot: oneTime,
      openedOn: opened.iso ?? input.today,
      newRecruitment,
    });
  }

  return { lines, clients, products, aumAgorot };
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
    'תעודת זהות היא חובה, כולל ספרת ביקורת. אפשר להזין אותה עם אפס מוביל או בלעדיו. שם משפחה הוא חובה.',
    'עמודות תעודת הזהות ומספר הפוליסה הן טקסט, כדי שאפסים מובילים יישמרו. תאריכים הם dd/mm/yyyy. סכומי השקלים הם מספרים עם מפריד אלפים.',
    'מקור לקוח, חברה, סוג מוצר ומסלול השקעה נבחרים מהרשימה הנפתחת. הרשימות נבנות מהקטלוג של המשרד. מסלול השקעה הוא אופציונלי, ורק לגמל, השתלמות, גמל להשקעה, פנסיה וחיסכון.',
    'גיוס חדש: לא הוא ברירת המחדל. המוצר נשמר כהחזקה קיימת, עם יתרה ושכר בסיס, בלי עמלת היקף.',
    'גיוס חדש: כן יוצר גם עסקה במסלול הרגיל, ודורש סכום הפקדה חודשית או חד-פעמית.',
    'העלאה חוזרת של אותו קובץ מעדכנת לקוח לפי תעודת זהות, ומוצר לפי לקוח, חברה, סוג מוצר ומספר פוליסה. היא לא יוצרת כפילות.',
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
