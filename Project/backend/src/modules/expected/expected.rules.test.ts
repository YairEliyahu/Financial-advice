import { describe, expect, it } from 'vitest';
import { chooseLegacyCode, totalsByStatus } from './expected.rules.js';

describe('expected deal rules', () => {
  it('picks the one-time legacy code and the ongoing code for a monthly deposit', () => {
    expect(chooseLegacyCode(['SAVINGS_ONGOING', 'SAVINGS'], 'one_time')).toBe('SAVINGS');
    expect(chooseLegacyCode(['SAVINGS_ONGOING', 'SAVINGS'], 'monthly')).toBe('SAVINGS_ONGOING');
  });

  it('keeps an archived client out of the status totals', () => {
    const totals = totalsByStatus([
      { status: 'expected', archived: false, amountAgorot: 100, commissionAgorot: 40 },
      { status: 'expected', archived: true, amountAgorot: 999, commissionAgorot: 999 },
      { status: 'cancelled', archived: false, amountAgorot: 5, commissionAgorot: 1 },
    ]);
    expect(totals.expected).toEqual({ amountAgorot: 100, commissionAgorot: 40, count: 1 });
    expect(totals.cancelled).toEqual({ amountAgorot: 5, commissionAgorot: 1, count: 1 });
    expect(totals.executed.count).toBe(0);
  });
});
