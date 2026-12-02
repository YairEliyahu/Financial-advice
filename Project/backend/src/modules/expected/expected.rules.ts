import { isProductType, type ProductType } from '../commission/catalog.js';

export type ExpectedStatus = 'expected' | 'in_progress' | 'executed' | 'cancelled';
export type DepositKind = 'one_time' | 'monthly';

export function chooseLegacyCode(codes: readonly string[], kind: DepositKind): ProductType | null {
  const known = codes.filter((code): code is ProductType => isProductType(code));
  const ongoing = known.find((code) => code.endsWith('_ONGOING'));
  const base = known.find((code) => !code.endsWith('_ONGOING'));
  const chosen = kind === 'monthly' ? (ongoing ?? base) : (base ?? ongoing);
  return chosen ?? null;
}

export interface PipelineRow {
  status: ExpectedStatus;
  archived: boolean;
  amountAgorot: number;
  commissionAgorot: number;
}

export function totalsByStatus(rows: readonly PipelineRow[]): Record<ExpectedStatus, { amountAgorot: number; commissionAgorot: number; count: number }> {
  const empty = () => ({ amountAgorot: 0, commissionAgorot: 0, count: 0 });
  const totals: Record<ExpectedStatus, { amountAgorot: number; commissionAgorot: number; count: number }> = {
    expected: empty(),
    in_progress: empty(),
    executed: empty(),
    cancelled: empty(),
  };
  for (const row of rows) {
    if (row.archived) continue;
    const bucket = totals[row.status];
    bucket.amountAgorot += row.amountAgorot;
    bucket.commissionAgorot += row.commissionAgorot;
    bucket.count += 1;
  }
  return totals;
}
