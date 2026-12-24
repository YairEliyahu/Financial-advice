import { describe, expect, it } from 'vitest';
import type { WaterfallRates } from '../commission/commission.rules.js';
import { parseDecimal, trailingPocketAgorot } from '../commission/money.js';
import { holdingTrailingNetAgorot, monthlyTrailingGrossAgorot, summarizeTrailingBook, summarizeTrailingBreakdown, type TrailingHolding } from './trailingBook.js';

const rates: WaterfallRates = { vatRate: 0.18, hqOverheadRate: 0.1, partnerSplitRate: 0.5 };

describe('trailing book', () => {
  it('sums each holding with the ongoing net waterfall and skips a missing rule', () => {
    const holdings: TrailingHolding[] = [
      { balanceAgorot: 10_000_000n, annualRate: '0.004', rates },
      { balanceAgorot: 5_000_000n, annualRate: '0.003', rates },
      { balanceAgorot: 2_000_000n, annualRate: null, rates },
    ];
    const perHolding = holdings.map((holding) => {
      if (!holding.annualRate) return null;
      return Number(
        trailingPocketAgorot(
          monthlyTrailingGrossAgorot(holding.balanceAgorot, holding.annualRate),
          parseDecimal(String(rates.vatRate)),
          parseDecimal(String(rates.hqOverheadRate)),
        ),
      );
    });
    const book = summarizeTrailingBook(holdings);
    expect(book.monthlyNetAgorot).toBe((perHolding[0] ?? 0) + (perHolding[1] ?? 0));
    expect(holdingTrailingNetAgorot(holdings[0]!)).toBe(perHolding[0]);
    expect(holdingTrailingNetAgorot(holdings[1]!)).toBe(perHolding[1]);
    expect(book.annualNetAgorot).toBe(book.monthlyNetAgorot * 12);
    expect(book.missingRuleCount).toBe(1);
    expect(perHolding[2]).toBeNull();
  });

  it('groups contributing holdings by product and keeps the monthly sum', () => {
    const holdings: TrailingHolding[] = [
      { balanceAgorot: 10_000_000n, annualRate: '0.004', rates, productNameHe: 'חיסכון' },
      { balanceAgorot: 5_000_000n, annualRate: '0.004', rates, productNameHe: 'חיסכון' },
      { balanceAgorot: 2_000_000n, annualRate: null, rates, productNameHe: 'השתלמות' },
      { balanceAgorot: 0n, annualRate: '0.004', rates, productNameHe: 'חיסכון' },
    ];
    const book = summarizeTrailingBook(holdings);
    const breakdown = summarizeTrailingBreakdown(holdings);
    expect(breakdown.monthlyTrailingAgorot).toBe(book.monthlyNetAgorot);
    expect(breakdown.lines).toHaveLength(1);
    expect(breakdown.lines[0]?.productNameHe).toBe('חיסכון');
    expect(breakdown.lines[0]?.holdingsCount).toBe(2);
    expect(breakdown.excludedHoldingsCount).toBe(2);
  });
});
