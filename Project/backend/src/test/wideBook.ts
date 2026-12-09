import ExcelJS from 'exceljs';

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
