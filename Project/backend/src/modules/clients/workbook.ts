import ExcelJS from 'exceljs';
import { productName } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import type { ImportSourceRow } from './importPlan.js';
import { normalizeClientName } from './names.js';

const NAME_HEADER = 'שם לקוח';

const HEADER_SCAN_ROWS = 10;

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) return '';
  if (Array.isArray(value)) return value.map((part) => cellText(part as ExcelJS.CellValue)).join('');
  if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') {
    return value.text;
  }
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => (typeof part.text === 'string' ? part.text : '')).join('');
  }
  if (typeof value === 'object' && 'result' in value) {
    return cellText(value.result as ExcelJS.CellValue);
  }
  return '';
}

/** `.value` on a formula drops a cached 0. Rich text is an object until flattened. */
function readCell(cell: ExcelJS.Cell): string {
  if (cell.type === ExcelJS.ValueType.Formula) return cellText(cell.result as ExcelJS.CellValue);
  const text = cellText(cell.value);
  if (text) return text;
  if (cell.type === ExcelJS.ValueType.RichText) return cell.text;
  return text;
}

export async function readClientNameColumn(buffer: Buffer): Promise<ImportSourceRow[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  if (workbook.worksheets.length === 0) {
    throw new DomainError('IMPORT_EMPTY');
  }
  let found: { sheet: ExcelJS.Worksheet; headerRow: number; column: number } | null = null;
  for (const sheet of workbook.worksheets) {
    const last = Math.min(HEADER_SCAN_ROWS, sheet.rowCount);
    for (let rowNumber = 1; rowNumber <= last; rowNumber += 1) {
      let column = 0;
      sheet.getRow(rowNumber).eachCell({ includeEmpty: false }, (cell, index) => {
        if (normalizeClientName(readCell(cell)) === NAME_HEADER) column = index;
      });
      if (column > 0) {
        found = { sheet, headerRow: rowNumber, column };
        break;
      }
    }
    if (found) break;
  }
  if (!found) {
    const detail = workbook.worksheets
      .map((sheet) => `בגיליון '${sheet.name}' לא נמצאה שורת כותרות עם 'שם לקוח' ב-${HEADER_SCAN_ROWS} השורות הראשונות`)
      .join('\n');
    throw new DomainError('IMPORT_NO_NAME_COLUMN', detail);
  }
  const rows: ImportSourceRow[] = [];
  for (let rowNumber = found.headerRow + 1; rowNumber <= found.sheet.rowCount; rowNumber += 1) {
    const row = found.sheet.getRow(rowNumber);
    rows.push({ lineNumber: rowNumber, rawName: readCell(row.getCell(found.column)) });
  }
  return rows;
}

export const clientExportHeaders = [
  'שם',
  'גיל',
  'תאריך לידה',
  'טלפון',
  'דוא״ל',
  'תאריך הצטרפות',
  'מקור',
  'סטטוס',
  'הערות',
  'דורש בדיקה',
  'סיבת הבדיקה',
  'קשר אחרון',
  'קשר הבא',
] as const;

export interface ClientExportRow {
  fullName: string;
  age: number | null;
  birthDate: string | null;
  phone: string | null;
  email: string | null;
  joinedOn: string | null;
  sourceLabel: string | null;
  statusLabel: string;
  notes: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  lastContactOn: string | null;
  nextContactOn: string | null;
}

function displayDate(value: string | null): string {
  if (!value) return '';
  const iso = value.slice(0, 10);
  const [year, month, day] = iso.split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
}

export async function buildClientsWorkbook(rows: readonly ClientExportRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = productName;
  const sheet = workbook.addWorksheet('לקוחות', { views: [{ rightToLeft: true }] });
  sheet.addRow([...clientExportHeaders]);
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) {
    sheet.addRow([
      row.fullName,
      row.age ?? '',
      displayDate(row.birthDate),
      row.phone ?? '',
      row.email ?? '',
      displayDate(row.joinedOn),
      row.sourceLabel ?? '',
      row.statusLabel,
      row.notes ?? '',
      row.needsReview ? 'כן' : 'לא',
      row.reviewReason ?? '',
      displayDate(row.lastContactOn),
      displayDate(row.nextContactOn),
    ]);
  }
  sheet.columns.forEach((column) => {
    column.width = 22;
  });
  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}
