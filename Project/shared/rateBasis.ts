export type RatePeriod = 'monthly' | 'annual';
export type RateBasis = 'net' | 'gross';

interface Rational {
  num: bigint;
  den: bigint;
}

function parse(value: string): Rational {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`BAD_DECIMAL:${value}`);
  }
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, fraction = ''] = unsigned.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const num = BigInt(digits === '' ? '0' : digits);
  const den = BigInt(`1${'0'.repeat(fraction.length)}`);
  return { num: negative ? -num : num, den };
}

function mul(left: Rational, right: Rational): Rational {
  return { num: left.num * right.num, den: left.den * right.den };
}

function div(left: Rational, right: Rational): Rational {
  if (right.num === BigInt(0)) throw new Error('BAD_RATE');
  const sign = right.num < BigInt(0) ? BigInt(-1) : BigInt(1);
  return { num: left.num * right.den * sign, den: left.den * right.num * sign };
}

function formatRational(value: Rational): string {
  const negative = value.num < BigInt(0);
  const num = negative ? -value.num : value.num;
  const den = value.den;
  const scale = 12;
  const scaledNum = num * BigInt(`1${'0'.repeat(scale)}`);
  let quotient = scaledNum / den;
  const remainder = scaledNum % den;
  if (remainder * BigInt(2) >= den) quotient += BigInt(1);
  const text = quotient.toString().padStart(Number(scale) + 1, '0');
  const whole = text.slice(0, -Number(scale));
  const fraction = text.slice(-Number(scale)).replace(/0+$/, '');
  const body = fraction.length > 0 ? `${whole}.${fraction}` : whole;
  return `${negative ? '-' : ''}${body}`;
}

function percentPointsToFraction(points: string): Rational {
  return div(parse(points), { num: BigInt(100), den: BigInt(1) });
}

function adjustBasis(
  rate: Rational,
  basis: RateBasis,
  vat: string,
  hq: string,
  towardGross: boolean,
  partnerSplitRate?: string | null,
): Rational {
  if (basis === 'gross') return rate;
  const vatRate = parse(vat);
  const hqRate = parse(hq);
  const onePlusVat = { num: vatRate.den + vatRate.num, den: vatRate.den };
  const oneMinusHq = { num: hqRate.den - hqRate.num, den: hqRate.den };
  if (oneMinusHq.num <= BigInt(0)) throw new Error('BAD_RATE');
  let adjusted = towardGross ? div(mul(rate, onePlusVat), oneMinusHq) : div(mul(rate, oneMinusHq), onePlusVat);
  if (partnerSplitRate != null && partnerSplitRate.trim() !== '') {
    const split = parse(partnerSplitRate);
    if (split.num <= BigInt(0)) throw new Error('BAD_RATE');
    adjusted = towardGross ? div(adjusted, split) : mul(adjusted, split);
  }
  return adjusted;
}

/** Annual gross percent, the value stored on a trailing rate rule. */
export function toCanonicalAnnualGross(input: {
  percentPoints: string;
  period: RatePeriod;
  basis: RateBasis;
  vatRate: string;
  hqRate: string;
  partnerSplitRate?: string | null;
}): string {
  let rate = percentPointsToFraction(input.percentPoints);
  if (input.period === 'monthly') rate = mul(rate, { num: BigInt(12), den: BigInt(1) });
  rate = adjustBasis(rate, input.basis, input.vatRate, input.hqRate, true, input.partnerSplitRate);
  return formatRational(rate);
}

/** Percent points in the period and basis the advisor is looking at. */
export function fromCanonicalAnnualGross(input: {
  canonical: string;
  period: RatePeriod;
  basis: RateBasis;
  vatRate: string;
  hqRate: string;
  partnerSplitRate?: string | null;
}): string {
  let rate = parse(input.canonical);
  rate = adjustBasis(rate, input.basis, input.vatRate, input.hqRate, false, input.partnerSplitRate);
  if (input.period === 'monthly') rate = div(rate, { num: BigInt(12), den: BigInt(1) });
  return formatRational(mul(rate, { num: BigInt(100), den: BigInt(1) }));
}
