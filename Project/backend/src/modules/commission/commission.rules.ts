export interface WaterfallRates {
  vatRate: number;
  hqOverheadRate: number;
  partnerSplitRate: number;
}

export function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

function rateParts(rate: number): { num: bigint; den: bigint } {
  const text = String(rate);
  if (!/^\d+(\.\d+)?$/.test(text)) {
    throw new Error('BAD_RATE');
  }
  const [whole, fraction = ''] = text.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  return { num: BigInt(digits === '' ? '0' : digits), den: 10n ** BigInt(fraction.length) };
}

function roundDiv(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

// Gross is integer agorot. Net is round(gross × (1 − HQ) × split / (1 + VAT)), also in agorot.
export function calculateNetCommission(grossAgorot: number, rates: WaterfallRates): number {
  const gross = BigInt(Math.round(grossAgorot));
  const vat = rateParts(rates.vatRate);
  const hq = rateParts(rates.hqOverheadRate);
  const split = rateParts(rates.partnerSplitRate);
  const numerator = gross * (hq.den - hq.num) * split.num * vat.den;
  const denominator = hq.den * split.den * (vat.den + vat.num);
  return Number(roundDiv(numerator, denominator));
}

export type ScopeRateType = 'FIXED' | 'PERCENT' | 'PER_MILLION';

export class ManualCommissionRequiredError extends Error {
  constructor() {
    super('Manual commission amount is required');
    this.name = 'ManualCommissionRequiredError';
  }
}

export interface ScopeRule {
  scopeRateType: ScopeRateType;
  scopeRateValue: number | null;
  annualCap?: number | null;
  requiresManualAmount?: boolean;
}

export function calculateGrossScopeCommission(
  baseAmount: number,
  rule: ScopeRule,
  manualAmount?: number,
): number {
  if (rule.requiresManualAmount || rule.scopeRateValue === null) {
    if (manualAmount === undefined || manualAmount < 0) {
      throw new ManualCommissionRequiredError();
    }
    return roundMoney(manualAmount);
  }

  let gross = 0;
  if (rule.scopeRateType === 'FIXED') {
    gross = rule.scopeRateValue;
  } else if (rule.scopeRateType === 'PERCENT') {
    gross = baseAmount * rule.scopeRateValue;
  } else {
    gross = (baseAmount / 1_000_000) * rule.scopeRateValue;
  }

  if (rule.annualCap != null) {
    gross = Math.min(gross, rule.annualCap);
  }

  return roundMoney(gross);
}
