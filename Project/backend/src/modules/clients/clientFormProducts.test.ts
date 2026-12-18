import { describe, expect, it } from 'vitest';
import { shouldCreateDeal } from './bookImport.service.js';
import { formProductMessage } from './clientFormProducts.js';

describe('client form products', () => {
  it('creates a deal only for a new gathering row', () => {
    expect(shouldCreateDeal(undefined, false)).toBe(false);
    expect(shouldCreateDeal(undefined, true)).toBe(true);
    expect(shouldCreateDeal('asset-1', true)).toBe(false);
    expect(shouldCreateDeal('asset-1', false)).toBe(false);
  });

  it('asks for a balance on a new product and a deposit only for new gathering', () => {
    expect(
      formProductMessage({
        productName: 'חיסכון',
        balanceAgorot: null,
        monthlyAgorot: null,
        oneTimeAgorot: null,
        newGathering: false,
      }),
    ).toBe('צריך להזין יתרה צבורה');
    expect(
      formProductMessage({
        productName: 'סיכונים',
        balanceAgorot: null,
        monthlyAgorot: null,
        oneTimeAgorot: null,
        newGathering: false,
      }),
    ).toBeNull();
    expect(
      formProductMessage({
        productName: 'חיסכון',
        balanceAgorot: 100,
        monthlyAgorot: null,
        oneTimeAgorot: null,
        newGathering: true,
      }),
    ).toBe('גיוס חדש דורש סכום הפקדה');
    expect(
      formProductMessage({
        assetId: 'asset-1',
        productName: 'חיסכון',
        balanceAgorot: null,
        monthlyAgorot: null,
        oneTimeAgorot: null,
        newGathering: true,
      }),
    ).toBeNull();
    expect(
      formProductMessage({
        productName: 'חיסכון',
        balanceAgorot: 100,
        monthlyAgorot: null,
        oneTimeAgorot: null,
        newGathering: true,
        powerOfAttorney: true,
      }),
    ).toBeNull();
  });
});
