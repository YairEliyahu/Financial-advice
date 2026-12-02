import { describe, expect, it } from 'vitest';
import { percentTenths } from './portfolio.rules.js';

describe('portfolio percents', () => {
  it('splits an even portfolio in half', () => {
    expect(percentTenths([100_000, 100_000])).toEqual([50, 50]);
  });

  it('gives the leftover tenth to the largest slice and sums to 100', () => {
    const shares = percentTenths([1, 1, 1]);
    expect(shares).toEqual([33.4, 33.3, 33.3]);
    expect(shares.reduce((sum, value) => sum + value, 0)).toBeCloseTo(100, 5);
  });

  it('returns zeros when every balance is zero', () => {
    expect(percentTenths([0, 0])).toEqual([0, 0]);
  });
});
