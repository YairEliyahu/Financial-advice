export interface ActualSlice {
  absorbedOn: string | null;
  archived: boolean;
  productType: string | null;
  oneTimeAgorot: number;
  monthlyAgorot: number;
  commissionAgorot: number;
}

export interface ActualSums {
  oneTimeAgorot: number;
  monthlyAgorot: number;
  commissionAgorot: number;
}

export interface PipelineSlice {
  expectedDate: string;
  status: 'expected' | 'in_progress' | 'executed' | 'cancelled';
  archived: boolean;
  productType: string | null;
  depositKind: 'one_time' | 'monthly';
  amountAgorot: number;
  commissionAgorot: number;
}

const OPEN = new Set(['expected', 'in_progress']);

export function inHalfOpenRange(date: string | null, start: string, end: string): boolean {
  return date != null && date >= start && date < end;
}

export function sumActuals(rows: readonly ActualSlice[], start: string, end: string, productType: string | null): ActualSums {
  const sums: ActualSums = { oneTimeAgorot: 0, monthlyAgorot: 0, commissionAgorot: 0 };
  for (const row of rows) {
    if (row.archived || !inHalfOpenRange(row.absorbedOn, start, end)) continue;
    if (productType != null && row.productType !== productType) continue;
    sums.oneTimeAgorot += row.oneTimeAgorot;
    sums.monthlyAgorot += row.monthlyAgorot;
    sums.commissionAgorot += row.commissionAgorot;
  }
  return sums;
}

export function sumPipeline(rows: readonly PipelineSlice[], start: string, end: string, productType: string | null): ActualSums {
  const sums: ActualSums = { oneTimeAgorot: 0, monthlyAgorot: 0, commissionAgorot: 0 };
  for (const row of rows) {
    if (row.archived || !OPEN.has(row.status) || !inHalfOpenRange(row.expectedDate, start, end)) continue;
    if (productType != null && row.productType !== productType) continue;
    if (row.depositKind === 'one_time') sums.oneTimeAgorot += row.amountAgorot;
    else sums.monthlyAgorot += row.amountAgorot;
    sums.commissionAgorot += row.commissionAgorot;
  }
  return sums;
}

export function progress(actual: number, target: number): { percent: number; bar: number; defined: boolean } {
  if (target <= 0) return { percent: 0, bar: 0, defined: false };
  const percent = Math.round((actual / target) * 10000) / 100;
  return { percent, bar: Math.min(100, percent), defined: true };
}

export function previousMonth(monthStart: string): string {
  const year = Number(monthStart.slice(0, 4));
  const month = Number(monthStart.slice(5, 7));
  const date = new Date(Date.UTC(year, month - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
}
