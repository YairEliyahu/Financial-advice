import { describe, expect, it } from 'vitest';
import { previousMonth, progress, sumActuals, sumPipeline } from './targets.math.js';

describe('monthly target math', () => {
  it('sums absorbed deals in the month and skips another month and an archived client', () => {
    const sums = sumActuals(
      [
        { absorbedOn: '2026-03-02', archived: false, productType: 'SAVINGS', oneTimeAgorot: 100, monthlyAgorot: 0, commissionAgorot: 30 },
        { absorbedOn: '2026-03-20', archived: false, productType: 'SAVINGS', oneTimeAgorot: 0, monthlyAgorot: 12, commissionAgorot: 4 },
        { absorbedOn: '2026-04-01', archived: false, productType: 'SAVINGS', oneTimeAgorot: 500, monthlyAgorot: 0, commissionAgorot: 9 },
        { absorbedOn: '2026-03-08', archived: true, productType: 'SAVINGS', oneTimeAgorot: 700, monthlyAgorot: 0, commissionAgorot: 70 },
      ],
      '2026-03-01',
      '2026-04-01',
      null,
    );
    expect(sums).toEqual({ oneTimeAgorot: 100, monthlyAgorot: 12, commissionAgorot: 34 });
  });

  it('limits a product row to that product and keeps open pipeline amounts', () => {
    const sums = sumPipeline(
      [
        {
          expectedDate: '2026-03-11',
          status: 'expected',
          archived: false,
          productType: 'SAVINGS',
          depositKind: 'one_time',
          amountAgorot: 50,
          commissionAgorot: 5,
        },
        {
          expectedDate: '2026-03-11',
          status: 'in_progress',
          archived: false,
          productType: 'RISK',
          depositKind: 'monthly',
          amountAgorot: 7,
          commissionAgorot: 2,
        },
        {
          expectedDate: '2026-03-11',
          status: 'executed',
          archived: false,
          productType: 'SAVINGS',
          depositKind: 'one_time',
          amountAgorot: 80,
          commissionAgorot: 8,
        },
      ],
      '2026-03-01',
      '2026-04-01',
      'SAVINGS',
    );
    expect(sums).toEqual({ oneTimeAgorot: 50, monthlyAgorot: 0, commissionAgorot: 5 });
  });

  it('reports percent achieved only when a target exists', () => {
    expect(progress(50, 0)).toEqual({ percent: 0, bar: 0, defined: false });
    expect(progress(50, 200)).toEqual({ percent: 25, bar: 25, defined: true });
    expect(previousMonth('2026-01-01')).toBe('2025-12-01');
  });
});
