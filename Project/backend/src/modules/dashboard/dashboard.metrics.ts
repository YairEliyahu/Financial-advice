import { labels } from '../../../../shared/labels.js';
import { roundMoney } from '../commission/commission.rules.js';

export interface MoneyFigure {
  missing: boolean;
  value: number;
}

export interface PeriodDelta {
  direction: 'up' | 'down' | 'flat';
  percent: number | null;
  tone: 'good' | 'bad' | 'flat';
}

export interface BalanceReading {
  assetId: string;
  asOf: string;
  balance: number;
}

export interface RaiseDeal {
  id: string;
  amount: number;
}

export const PIPELINE_STATUS = [
  { source: 'expected_deals', status: 'expected', label: 'צפויה', open: true },
  { source: 'expected_deals', status: 'in_progress', label: 'בטיפול', open: true },
  { source: 'expected_deals', status: 'executed', label: 'בוצע ונקלט', open: false },
  { source: 'expected_deals', status: 'cancelled', label: 'בוטלה', open: false },
  { source: 'deals', status: 'SUBMITTED', label: labels.dealStatus.SUBMITTED, open: true },
  { source: 'deals', status: 'ABSORBED', label: labels.dealStatus.ABSORBED, open: false },
  { source: 'deals', status: 'CHURNED', label: 'נטישה', open: false },
  { source: 'deals.reconciliation_status', status: 'PENDING_REVIEW', label: 'ממתינים להחלטה', open: true },
] as const;

export function dedupedRaiseAmount(deals: readonly RaiseDeal[]): number {
  const seen = new Set<string>();
  let total = 0;
  for (const deal of deals) {
    if (seen.has(deal.id)) continue;
    seen.add(deal.id);
    total += deal.amount;
  }
  return roundMoney(total);
}

export function netGathering(raises: number, redemptions: number): number {
  return roundMoney(raises - redemptions);
}

export function scopeActual(scopeNet: number, clawbackSigned: number): number {
  return roundMoney(scopeNet + clawbackSigned);
}

export function periodIncome(trailingNet: number, scopeNet: number, clawbackSigned: number): number {
  return roundMoney(trailingNet + scopeNet + clawbackSigned);
}

export const HEADLINE_KPIS = [
  { id: 'aum', label: 'נכסים בניהול' },
  { id: 'netRaise', label: 'גיוס נטו החודש' },
  { id: 'scopeForecast', label: 'צפי עמלות היקף' },
  { id: 'trailingAdd', label: 'צפי תוספת נפרעים חודשית' },
  { id: 'partnerReward', label: 'סה״כ צפי תגמול שותף' },
] as const;

export interface MonthRewardInput {
  absorbedScope: number;
  pendingScope: number;
  absorbedTrailing: number;
  pendingTrailing: number;
}

export interface MonthReward {
  scope: number;
  trailing: number;
  total: number;
  scopeAbsorbed: number;
  scopePending: number;
  trailingAbsorbed: number;
  trailingPending: number;
  totalAbsorbed: number;
  totalPending: number;
}

/** Absorbed scope is the forecast scope for the same dates. Pending pockets are the deals strip. */
export function monthPartnerReward(input: MonthRewardInput): MonthReward {
  const scope = roundMoney(input.absorbedScope + input.pendingScope);
  const trailing = roundMoney(input.absorbedTrailing + input.pendingTrailing);
  return {
    scope,
    trailing,
    total: roundMoney(scope + trailing),
    scopeAbsorbed: roundMoney(input.absorbedScope),
    scopePending: roundMoney(input.pendingScope),
    trailingAbsorbed: roundMoney(input.absorbedTrailing),
    trailingPending: roundMoney(input.pendingTrailing),
    totalAbsorbed: roundMoney(input.absorbedScope + input.absorbedTrailing),
    totalPending: roundMoney(input.pendingScope + input.pendingTrailing),
  };
}

export function aumFigure(activeAssets: number, assetsWithReading: number, sumShekels: number): MoneyFigure {
  if (activeAssets === 0) return { missing: false, value: 0 };
  if (assetsWithReading === 0) return { missing: true, value: 0 };
  return { missing: false, value: roundMoney(sumShekels) };
}

export function flowFigure(value: number): MoneyFigure {
  return { missing: false, value: roundMoney(value) };
}

export function expectedScopeFigure(openDeals: number, quoted: number, sumShekels: number): MoneyFigure {
  if (openDeals === 0) return { missing: false, value: 0 };
  if (quoted === 0) return { missing: true, value: 0 };
  return { missing: false, value: roundMoney(sumShekels) };
}

export function periodDelta(current: number | null, previous: number | null, lowerIsBetter: boolean): PeriodDelta {
  if (current == null || previous == null) {
    return { direction: 'flat', percent: null, tone: 'flat' };
  }
  const diff = roundMoney(current - previous);
  const direction = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  const percent = previous === 0 ? null : roundMoney((diff / Math.abs(previous)) * 100);
  let tone: PeriodDelta['tone'] = 'flat';
  if (direction === 'up') tone = lowerIsBetter ? 'bad' : 'good';
  if (direction === 'down') tone = lowerIsBetter ? 'good' : 'bad';
  return { direction, percent, tone };
}

export function latestBalanceAsOf(readings: readonly BalanceReading[], assetId: string, periodEnd: string): number | null {
  let chosen: BalanceReading | null = null;
  for (const reading of readings) {
    if (reading.assetId !== assetId || reading.asOf >= periodEnd) continue;
    if (!chosen || reading.asOf > chosen.asOf) chosen = reading;
  }
  return chosen ? chosen.balance : null;
}

export function correctReading(
  history: readonly BalanceReading[],
  next: BalanceReading,
): BalanceReading[] {
  const rest = history.filter((reading) => !(reading.assetId === next.assetId && reading.asOf === next.asOf));
  return [...rest, next].sort((left, right) => left.asOf.localeCompare(right.asOf) || left.assetId.localeCompare(right.assetId));
}

export function isNewClient(input: {
  createdOn: string;
  firstDealOn: string | null;
  archived: boolean;
  deleted: boolean;
  start: string;
  end: string;
}): boolean {
  if (input.archived || input.deleted) return false;
  const createdInPeriod = input.createdOn >= input.start && input.createdOn < input.end;
  const firstDealInPeriod = input.firstDealOn != null && input.firstDealOn >= input.start && input.firstDealOn < input.end;
  return createdInPeriod || firstDealInPeriod;
}

export function remainingToTarget(actual: number, target: number): number | null {
  if (target <= 0) return null;
  return roundMoney(Math.max(0, target - actual));
}
