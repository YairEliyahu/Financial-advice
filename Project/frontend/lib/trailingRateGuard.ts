import { fromCanonicalAnnualGross } from '../../shared/rateBasis';
import { formatPercentPoints } from './humanRates';

/** Annual gross trailing rates above this need a second confirmation. */
export const TRAILING_ANNUAL_GROSS_WARN_PERCENT = 1.5;

const CANONICAL_SCALE = 12;
/** 1.5% annual gross stored as the fraction 0.015, at 12 decimal places. */
const WARN_CANONICAL_SCALED = BigInt('15000000000');

function canonicalScaled(value: string, scale: number): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error('BAD_RATE');
  }
  const [whole, fraction = ''] = trimmed.split('.');
  const padded = `${fraction}${'0'.repeat(scale)}`.slice(0, scale);
  let scaled = BigInt(`${whole || '0'}${padded}`.replace(/^0+(?=\d)/, '') || '0');
  const next = fraction[scale];
  if (next && next >= '5') scaled += BigInt(1);
  return scaled;
}

/** True when the stored annual-gross trailing fraction is strictly above 1.5%. */
export function trailingAnnualGrossExceedsWarn(canonical: string): boolean {
  return canonicalScaled(canonical, CANONICAL_SCALE) > WARN_CANONICAL_SCALED;
}

export function trailingSavePreviewLine(input: {
  canonical: string;
  vatRate: string;
  hqRate: string;
  partnerSplitRate?: string | null;
}): string {
  const annualGross = formatPercentPoints(
    fromCanonicalAnnualGross({
      canonical: input.canonical,
      period: 'annual',
      basis: 'gross',
      vatRate: input.vatRate,
      hqRate: input.hqRate,
      partnerSplitRate: input.partnerSplitRate,
    }),
  );
  const monthlyNet = formatPercentPoints(
    fromCanonicalAnnualGross({
      canonical: input.canonical,
      period: 'monthly',
      basis: 'net',
      vatRate: input.vatRate,
      hqRate: input.hqRate,
      partnerSplitRate: input.partnerSplitRate,
    }),
  );
  return `יישמר: ${annualGross}% שנתי ברוטו (= ${monthlyNet}% חודשי נטו)`;
}
