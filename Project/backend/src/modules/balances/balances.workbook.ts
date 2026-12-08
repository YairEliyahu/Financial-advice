import ExcelJS from 'exceljs';
import { productName } from '../../../../shared/labels.js';
import { formatAgorot } from '../commission/money.js';

export const BALANCE_SHEET = 'יתרות';

export const BALANCE_HEADERS = [
  'לקוח',
  'ת"ז',
  'חברה',
  'סוג מוצר',
  'מספר פוליסה',
  'יתרה קודמת',
  'תאריך יתרה קודמת',
  'יתרה חדשה',
  'תאריך עדכון',
] as const;

export interface BalanceExportRow {
  clientName: string;
  idNumber: string;
  institutionName: string;
  productName: string;
  policyNumber: string;
  previousAgorot: number | null;
  previousAsOf: string | null;
}

export interface BalanceImportRow {
  row: number;
  clientName: string;
  idNumber: string;
  institutionName: string;
  productName: string;
  policyNumber: string;
  previousText: string;
  previousDateText: string;
  nextText: string;
  asOfText: string;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  if (value instanceof Date) return '';
  if (typeof value === 'object' && 'text' in value && typeof value.text === 'string') return value.text.trim();
  if (typeof value === 'object' && 'richText' in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text).join('').trim();
  }
  if (typeof value === 'object' && 'result' in value) return cellText(value.result as ExcelJS.CellValue);
  return '';
}

export function displayDate(value: string | null): string {
  if (!value) return '';
  const [year, month, day] = value.slice(0, 10).split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
}

export function parseIsoDate(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const israeli = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
  if (!iso && !israeli) return null;
  const year = Number(iso?.[1] ?? israeli?.[3]);
  const month = Number(iso?.[2] ?? israeli?.[2]);
  const day = Number(iso?.[3] ?? israeli?.[1]);
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 2200) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return probe.toISOString().slice(0, 10);
}

export function excelDate(value: ExcelJS.CellValue): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const year = value.getFullYear();
    const month = value.getMonth() + 1;
    const day = value.getDate();
    return parseIsoDate(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
  }
  return parseIsoDate(cellText(value));
}

export function shekelsText(value: ExcelJS.CellValue): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value.toFixed(2).replace(/\.00$/, value % 1 === 0 ? '' : '');
  }
  return cellText(value).replace(/[₪\s]/g, '').replace(/,/g, '');
}

export function parseShekelsToAgorot(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, fraction = ''] = trimmed.split('.');
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
}

export function agorotLabel(agorot: number | null): string {
  if (agorot == null) return '';
  return formatAgorot(BigInt(agorot));
}

export async function buildBalanceWorkbook(rows: readonly BalanceExportRow[], today: string): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = productName;
  const sheet = workbook.addWorksheet(BALANCE_SHEET, { views: [{ rightToLeft: true, state: 'normal' }] });
  sheet.views = [{ rightToLeft: true }];
  sheet.addRow([...BALANCE_HEADERS]);
  sheet.getRow(1).font = { bold: true };
  rows.forEach((row, index) => {
    const line = sheet.addRow([
      row.clientName,
      row.idNumber,
      row.institutionName,
      row.productName,
      row.policyNumber,
      row.previousAgorot == null ? null : row.previousAgorot / 100,
      displayDate(row.previousAsOf),
      null,
      displayDate(today),
    ]);
    const idCell = line.getCell(2);
    idCell.value = row.idNumber;
    idCell.numFmt = '@';
    line.getCell(6).numFmt = '#,##0.00';
    line.getCell(8).numFmt = '#,##0.00';
    if (index === 0) {
      sheet.getColumn(2).numFmt = '@';
    }
  });
  if (rows.length === 0) sheet.getColumn(2).numFmt = '@';
  sheet.columns.forEach((column, index) => {
    column.width = index === 1 ? 16 : 20;
  });
  const output = await workbook.xlsx.writeBuffer();
  return Buffer.from(output);
}

export async function readBalanceWorkbook(buffer: Buffer): Promise<BalanceImportRow[] | null> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return null;
  const header = sheet.getRow(1);
  const matches = BALANCE_HEADERS.every((name, index) => cellText(header.getCell(index + 1).value) === name);
  if (!matches) return null;
  const rows: BalanceImportRow[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const clientName = cellText(row.getCell(1).value);
    const idNumber = cellText(row.getCell(2).value);
    const institutionName = cellText(row.getCell(3).value);
    const productName = cellText(row.getCell(4).value);
    const policyNumber = cellText(row.getCell(5).value);
    const nextText = shekelsText(row.getCell(8).value);
    if (!clientName && !idNumber && !institutionName && !productName && !policyNumber && !nextText) continue;
    rows.push({
      row: rowNumber,
      clientName,
      idNumber,
      institutionName,
      productName,
      policyNumber,
      previousText: shekelsText(row.getCell(6).value),
      previousDateText: cellText(row.getCell(7).value) || (excelDate(row.getCell(7).value) ?? ''),
      nextText,
      asOfText: excelDate(row.getCell(9).value) ?? cellText(row.getCell(9).value),
    });
  }
  return rows;
}
