export interface Decimal {
  num: bigint;
  den: bigint;
}

export function parseDecimal(value: string): Decimal {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`BAD_DECIMAL:${value}`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, fraction = ''] = unsigned.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const num = BigInt(digits === '' ? '0' : digits);
  const den = 10n ** BigInt(fraction.length);
  return { num: negative ? -num : num, den };
}

export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('BAD_DIVISOR');
  }
  const negative = numerator < 0n;
  const abs = negative ? -numerator : numerator;
  const quotient = abs / denominator;
  const remainder = abs % denominator;
  const rounded = remainder * 2n >= denominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

export function shekelsToAgorot(value: string): bigint {
  const { num, den } = parseDecimal(value);
  return roundDiv(num * 100n, den);
}

export function formatAgorot(agorot: bigint): string {
  const negative = agorot < 0n;
  const abs = negative ? -agorot : agorot;
  const shekels = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${shekels}.${fraction}`;
}

function percentWords(hundredths: bigint): string {
  const negative = hundredths < 0n;
  const abs = negative ? -hundredths : hundredths;
  const whole = abs / 100n;
  const fraction = abs % 100n;
  const sign = negative ? '-' : '';
  if (fraction === 0n) return `${sign}${whole.toString()}%`;
  if (fraction % 10n === 0n) return `${sign}${whole.toString()}.${(fraction / 10n).toString()}%`;
  return `${sign}${whole.toString()}.${fraction.toString().padStart(2, '0')}%`;
}

export function formatRatePercent(value: string): string {
  const { num, den } = parseDecimal(value);
  return percentWords(roundDiv(num * 10000n, den));
}

export function formatRatePlain(value: string): string {
  const { num, den } = parseDecimal(value);
  return percentWords(roundDiv(num * 10000n, den));
}

export function formatComplementPlain(value: string): string {
  const { num, den } = parseDecimal(value);
  return percentWords(roundDiv((den - num) * 10000n, den));
}

export function formatAgorotWords(agorot: bigint): string {
  const formatted = formatAgorot(agorot);
  const trimmed = formatted.endsWith('.00') ? formatted.slice(0, -3) : formatted;
  return `${trimmed} ₪`;
}

export function agorotToNumeric(agorot: bigint): string {
  const negative = agorot < 0n;
  const abs = negative ? -agorot : agorot;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${(abs / 100n).toString()}.${fraction}`;
}

export function jsonMoneyToAgorot(value: number): bigint {
  if (!Number.isFinite(value)) {
    throw new Error('BAD_DECIMAL');
  }
  return shekelsToAgorot(value.toFixed(2));
}

export function scaleAgorot(amount: bigint, rate: Decimal): bigint {
  return roundDiv(amount * rate.num, rate.den);
}

export function afterHqAgorot(grossAgorot: bigint, hq: Decimal): bigint {
  return roundDiv(grossAgorot * (hq.den - hq.num), hq.den);
}

export function afterSplitAgorot(grossAgorot: bigint, hq: Decimal, split: Decimal): bigint {
  return roundDiv(grossAgorot * (hq.den - hq.num) * split.num, hq.den * split.den);
}

export function agencyShareAgorot(grossAgorot: bigint, hq: Decimal, split: Decimal): bigint {
  return roundDiv(grossAgorot * (hq.den - hq.num) * (split.den - split.num), hq.den * split.den);
}

export function scopeNetAgorot(grossAgorot: bigint, hq: Decimal, split: Decimal, vat: Decimal): bigint {
  const afterHqNum = hq.den - hq.num;
  const numerator = grossAgorot * afterHqNum * split.num * vat.den;
  const denominator = hq.den * split.den * (vat.den + vat.num);
  return roundDiv(numerator, denominator);
}

// Advisor share, then VAT. Headquarters overhead is a separate rate and is not applied here.
export function advisorSharePocketAgorot(grossAgorot: bigint, split: Decimal, vat: Decimal): bigint {
  return roundDiv(grossAgorot * split.num * vat.den, split.den * (vat.den + vat.num));
}

export function trailingNetAgorot(grossAgorot: bigint, vat: Decimal): bigint {
  return roundDiv(grossAgorot * vat.den, vat.den + vat.num);
}

// Pocket trailing: after HQ expenses and VAT. The partner split is applied only
// when the trailing rule is stored as annual gross before that split.
export function trailingPocketAgorot(grossAgorot: bigint, vat: Decimal, hq: Decimal, split?: Decimal | null): bigint {
  const afterHq = hq.den - hq.num;
  if (split == null) {
    return roundDiv(grossAgorot * afterHq * vat.den, hq.den * (vat.den + vat.num));
  }
  return roundDiv(grossAgorot * afterHq * split.num * vat.den, hq.den * split.den * (vat.den + vat.num));
}

export function perMillionGrossAgorot(baseAgorot: bigint, shekelsPerMillion: string): bigint {
  const rateAgorot = shekelsToAgorot(shekelsPerMillion);
  return roundDiv(baseAgorot * rateAgorot, 100_000_000n);
}

export function percentGrossAgorot(baseAgorot: bigint, rate: string, capShekels: string | null): bigint {
  const decimal = parseDecimal(rate);
  let gross = roundDiv(baseAgorot * decimal.num, decimal.den);
  if (capShekels != null) {
    const cap = shekelsToAgorot(capShekels);
    if (gross > cap) {
      gross = cap;
    }
  }
  return gross;
}
