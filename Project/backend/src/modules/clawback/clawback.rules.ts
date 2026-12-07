export const CLAWBACK_SCOPES = ['pension', 'provident', 'study_fund', 'investment_provident', 'savings'] as const;

export type ClawbackScope = (typeof CLAWBACK_SCOPES)[number];

export interface ClawbackTier {
  fromMonth: number;
  toMonth: number | null;
  percent: string;
  productScope: string | null;
  institutionId: string | null;
}

function addMonths(isoDate: string, months: number): string {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const day = Number(isoDate.slice(8, 10));
  const total = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const nextDay = Math.min(day, lastDay);
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`;
}

export function elapsedMonths(dealDate: string, leftOn: string): number {
  let months = 0;
  while (addMonths(dealDate, months + 1) <= leftOn) {
    months += 1;
  }
  return months;
}

export function productScopeForName(name: string): ClawbackScope | null {
  if (name === 'פנסיה') return 'pension';
  if (name === 'גמל להשקעה') return 'investment_provident';
  if (name === 'חיסכון' || name.startsWith('פוליסת חיסכון')) return 'savings';
  if (name === 'גמל' || name === 'קופת גמל') return 'provident';
  if (name === 'השתלמות' || name === 'קרן השתלמות') return 'study_fund';
  if (name === 'גמל והשתלמות') return 'provident';
  return null;
}

export function gatheringCounts(kindName: string | null): boolean {
  return kindName !== 'ניוד פנימי';
}

export function selectClawbackPercent(input: {
  enabled: boolean;
  eligible: boolean;
  elapsedMonths: number;
  productScope: string | null;
  institutionId: string | null;
  tiers: readonly ClawbackTier[];
}): string {
  if (!input.enabled || !input.eligible) return '0';
  const scoped = input.tiers.some((tier) => tier.productScope != null);
  const pool = scoped
    ? input.tiers.filter((tier) => tier.productScope === input.productScope)
    : input.tiers.filter((tier) => tier.productScope == null);
  const specific = pool.filter((tier) => tier.institutionId != null && tier.institutionId === input.institutionId);
  const chosen = specific.length > 0 ? specific : pool.filter((tier) => tier.institutionId == null);
  const tier = chosen.find(
    (item) => input.elapsedMonths >= item.fromMonth && (item.toMonth == null || input.elapsedMonths < item.toMonth),
  );
  return tier?.percent ?? '0';
}
