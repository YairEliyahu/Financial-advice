import { describe, expect, it } from 'vitest';
import {
  formatSignedPercent,
  isLargeBalanceChange,
  previousQuarterEnd,
  progressLabel,
  quarterContaining,
} from '../../../../shared/quarter.js';

describe('quarterly balance calendar', () => {
  it('names the quarter that contains the date and the previous quarter end', () => {
    expect(quarterContaining('2026-01-01')).toMatchObject({ quarter: 1, start: '2026-01-01', end: '2026-03-31', key: '2026-Q1', title: 'עדכון תיקים – רבעון 1/2026' });
    expect(quarterContaining('2026-04-01').key).toBe('2026-Q2');
    expect(quarterContaining('2026-07-15').key).toBe('2026-Q3');
    expect(quarterContaining('2026-10-01')).toMatchObject({ start: '2026-10-01', end: '2026-12-31', key: '2026-Q4' });
    expect(quarterContaining('2026-12-07').title).toBe('עדכון תיקים – רבעון 4/2026');
    expect(previousQuarterEnd('2026-12-07')).toBe('2026-09-30');
    expect(previousQuarterEnd('2026-01-01')).toBe('2025-12-31');
  });

  it('warns only above a 30% move and keeps the commission display percents readable', () => {
    expect(isLargeBalanceChange(10_000_00, 13_000_00)).toBe(false);
    expect(isLargeBalanceChange(10_000_00, 13_000_01)).toBe(true);
    expect(isLargeBalanceChange(10_000_00, 7_000_00)).toBe(false);
    expect(isLargeBalanceChange(10_000_00, 6_999_00)).toBe(true);
    expect(formatSignedPercent(10_000_00, 14_000_00)).toBe('+40.0%');
    expect(progressLabel(3, 10)).toBe('עודכנו 3 מתוך 10 לקוחות');
  });
});
