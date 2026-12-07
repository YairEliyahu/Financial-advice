import { describe, expect, it } from 'vitest';
import { rangeBounds, rangeLabel } from './dates.js';

describe('dashboard ranges', () => {
  it('bounds a calendar month', () => {
    expect(rangeBounds('month', 2026, 11)).toEqual({ start: '2026-11-01', end: '2026-12-01' });
  });

  it('bounds the quarter that contains the month', () => {
    expect(rangeBounds('quarter', 2026, 2)).toEqual({ start: '2026-01-01', end: '2026-04-01' });
    expect(rangeBounds('quarter', 2026, 11)).toEqual({ start: '2026-10-01', end: '2027-01-01' });
  });

  it('bounds a calendar year', () => {
    expect(rangeBounds('year', 2026, 11)).toEqual({ start: '2026-01-01', end: '2027-01-01' });
    expect(rangeLabel('quarter', 2026, 11)).toBe('רבעון 4 2026');
  });

  it('bounds the previous month, the year to date, and a custom range', () => {
    expect(rangeBounds('previous', 2026, 1)).toEqual({ start: '2025-12-01', end: '2026-01-01' });
    expect(rangeBounds('ytd', 2026, 11)).toEqual({ start: '2026-01-01', end: '2026-12-01' });
    expect(rangeBounds('custom', 2026, 11, { from: '2026-03-10', to: '2026-03-12' })).toEqual({
      start: '2026-03-10',
      end: '2026-03-13',
    });
  });
});
