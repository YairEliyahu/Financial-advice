import { describe, expect, it } from 'vitest';
import { toCanonicalAnnualGross } from '../../shared/rateBasis';
import {
  TRAILING_ANNUAL_GROSS_WARN_PERCENT,
  trailingAnnualGrossExceedsWarn,
  trailingSavePreviewLine,
} from './trailingRateGuard';

const vatRate = '0.18';
const hqRate = '0.10';

describe('trailing rate save guard', () => {
  it('uses a 1.5% annual-gross warning threshold', () => {
    expect(TRAILING_ANNUAL_GROSS_WARN_PERCENT).toBe(1.5);
  });

  it('does not warn at or below 1.5% annual gross', () => {
    expect(trailingAnnualGrossExceedsWarn('0.0035')).toBe(false);
    expect(trailingAnnualGrossExceedsWarn('0.005')).toBe(false);
    expect(trailingAnnualGrossExceedsWarn('0.015')).toBe(false);
    expect(trailingAnnualGrossExceedsWarn('0.0150')).toBe(false);
  });

  it('warns when annual gross is above 1.5%', () => {
    expect(trailingAnnualGrossExceedsWarn('0.015000000001')).toBe(true);
    expect(trailingAnnualGrossExceedsWarn('0.042')).toBe(true);
  });

  it('treats 0.35% monthly gross as 4.2% annual gross and requires the warning', () => {
    const canonical = toCanonicalAnnualGross({
      percentPoints: '0.35',
      period: 'monthly',
      basis: 'gross',
      vatRate,
      hqRate,
    });
    expect(canonical).toBe('0.042');
    expect(trailingAnnualGrossExceedsWarn(canonical)).toBe(true);
    expect(trailingSavePreviewLine({ canonical, vatRate, hqRate })).toBe(
      'יישמר: 4.2% שנתי ברוטו (= 0.2669% חודשי נטו)',
    );
    expect(trailingSavePreviewLine({ canonical, vatRate, hqRate, partnerSplitRate: '0.50' })).toBe(
      'יישמר: 4.2% שנתי ברוטו (= 0.1335% חודשי נטו)',
    );
  });

  it('keeps a 0.35% annual gross trailing rate under the warning threshold', () => {
    const canonical = toCanonicalAnnualGross({
      percentPoints: '0.35',
      period: 'annual',
      basis: 'gross',
      vatRate,
      hqRate,
    });
    expect(canonical).toBe('0.0035');
    expect(trailingAnnualGrossExceedsWarn(canonical)).toBe(false);
    expect(trailingSavePreviewLine({ canonical, vatRate, hqRate })).toBe(
      'יישמר: 0.35% שנתי ברוטו (= 0.0222% חודשי נטו)',
    );
    expect(trailingSavePreviewLine({ canonical, vatRate, hqRate, partnerSplitRate: '0.50' })).toBe(
      'יישמר: 0.35% שנתי ברוטו (= 0.0111% חודשי נטו)',
    );
  });
});
