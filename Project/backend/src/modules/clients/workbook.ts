import ExcelJS from 'exceljs';
import { productName } from '../../../../shared/labels.ts';
import { DomainError } from '../../domain/errors.js';
import type { ImportSourceRow } from './importPlan.js';
import { normalizeClientName } from './names.js';

const NAME_HEADER = 'שם לקוח';

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) return '';
  if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') {
    return value.text;
  }
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text).join('');
  }
  if (typeof value === 'object' && 'result' in value) {
    return cellText(value.result as ExcelJS.CellValue);
  }
  return '';
}

export async function readClientNameColumn(buffer: Buffer): Promise<ImportSourceRow[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new DomainError('IMPORT_EMPTY');
  }
  const header = sheet.getRow(1);
  let nameColumn = 0;
  header.eachCell({ includeEmpty: true }, (cell, column) => {
    if (normalizeClientName(cellText(cell.value)) === NAME_HEADER) {
      nameColumn = column;
    }
  });
  if (nameColumn === 0) {
    throw new DomainError('IMPORT_NO_NAME_COLUMN');
  }
  const rows: ImportSourceRow[] = [];
  const lastRow = sheet.rowCount;
  for (let rowNumber = 2; rowNumber <= lastRow; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    rows.push({ lineNumber: rowNumber, rawName: cellText(row.getCell(nameColumn).value) });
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
