import { describe, expect, it } from 'vitest';
import { fromCanonicalAnnualGross, toCanonicalAnnualGross } from '../../../../shared/rateBasis.js';
import { parseDecimal, percentGrossAgorot, roundDiv, trailingPocketAgorot } from './money.js';
import { shekelsToAgorot } from './money.js';

const vat = '0.18';
const hq = '0.10';

function pocketMonthly(canonical: string, balanceShekels: string): bigint {
  const annual = percentGrossAgorot(shekelsToAgorot(balanceShekels), canonical, null);
  const monthly = roundDiv(annual, 12n);
  return trailingPocketAgorot(monthly, parseDecimal(vat), parseDecimal(hq));
}

describe('trailing rate basis', () => {
  it('round-trips monthly and annual, net and gross', () => {
    const canonical = toCanonicalAnnualGross({
      percentPoints: '0.018',
      period: 'monthly',
      basis: 'net',
      vatRate: vat,
      hqRate: hq,
    });
    expect(
      fromCanonicalAnnualGross({ canonical, period: 'monthly', basis: 'net', vatRate: vat, hqRate: hq }),
    ).toBe('0.018');
    expect(
      fromCanonicalAnnualGross({ canonical, period: 'annual', basis: 'net', vatRate: vat, hqRate: hq }),
    ).toBe('0.216');
    const grossMonthly = fromCanonicalAnnualGross({
      canonical,
      period: 'monthly',
      basis: 'gross',
      vatRate: vat,
      hqRate: hq,
    });
    expect(
      toCanonicalAnnualGross({
        percentPoints: grossMonthly,
        period: 'monthly',
        basis: 'gross',
        vatRate: vat,
        hqRate: hq,
      }),
    ).toBe(canonical);
    expect(
      toCanonicalAnnualGross({
        percentPoints: '0.216',
        period: 'annual',
        basis: 'net',
        vatRate: vat,
        hqRate: hq,
      }),
    ).toBe(canonical);
  });

  it('turns 0.018% and 0.0135% monthly net into pocket shekels on one million', () => {
    const savings = toCanonicalAnnualGross({
      percentPoints: '0.018',
      period: 'monthly',
      basis: 'net',
      vatRate: vat,
      hqRate: hq,
    });
    const gemel = toCanonicalAnnualGross({
      percentPoints: '0.0135',
      period: 'monthly',
      basis: 'net',
      vatRate: vat,
      hqRate: hq,
    });
    expect(pocketMonthly(savings, '1000000')).toBe(18000n);
    expect(pocketMonthly(gemel, '1000000')).toBe(13500n);
  });
});
