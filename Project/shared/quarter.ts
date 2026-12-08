export interface Quarter {
  year: number;
  quarter: 1 | 2 | 3 | 4;
  start: string;
  end: string;
  key: string;
  title: string;
}

export const LARGE_CHANGE_WARNING = 'שינוי של יותר מ-30%';

function iso(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function shiftIsoDate(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-').map(Number);
  const cursor = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1));
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export function quarterContaining(isoDate: string): Quarter {
  const [yearText, monthText] = isoDate.slice(0, 10).split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const quarter = (Math.floor((month - 1) / 3) + 1) as 1 | 2 | 3 | 4;
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  return {
    year,
    quarter,
    start: iso(year, startMonth, 1),
    end: iso(year, endMonth, lastDay(year, endMonth)),
    key: `${year}-Q${quarter}`,
    title: `עדכון תיקים – רבעון ${quarter}/${year}`,
  };
}

export function previousQuarterEnd(isoDate: string): string {
  return shiftIsoDate(quarterContaining(isoDate).start, -1);
}

export function isLargeBalanceChange(previous: number, next: number): boolean {
  if (!Number.isFinite(previous) || !Number.isFinite(next)) return false;
  if (previous === 0) return next !== 0;
  return Math.abs((next - previous) / previous) > 0.3;
}

export function formatSignedPercent(previous: number, next: number): string {
  if (previous === 0) return next === 0 ? '0%' : '—';
  const percent = Math.round(((next - previous) / previous) * 1000) / 10;
  const sign = percent > 0 ? '+' : '';
  return `${sign}${percent.toFixed(1)}%`;
}

export function progressLabel(updated: number, clients: number): string {
  return `עודכנו ${updated} מתוך ${clients} לקוחות`;
}
