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

export function formatRatePercent(value: string): string {
  const { num, den } = parseDecimal(value);
  const scaled = roundDiv(num * 10000n, den);
  const whole = scaled / 100n;
  const fraction = (scaled % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${fraction}%`;
}

export function scopeNetAgorot(grossAgorot: bigint, hq: Decimal, split: Decimal, vat: Decimal): bigint {
  const afterHqNum = hq.den - hq.num;
  const numerator = grossAgorot * afterHqNum * split.num * vat.den;
  const denominator = hq.den * split.den * (vat.den + vat.num);
  return roundDiv(numerator, denominator);
}

export function trailingNetAgorot(grossAgorot: bigint, vat: Decimal): bigint {
  return roundDiv(grossAgorot * vat.den, vat.den + vat.num);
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
