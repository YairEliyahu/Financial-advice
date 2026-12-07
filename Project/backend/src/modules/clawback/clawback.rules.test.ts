import { describe, expect, it } from 'vitest';
import {
  CLAWBACK_SCOPES,
  elapsedMonths,
  gatheringCounts,
  productScopeForName,
  selectClawbackPercent,
  type ClawbackTier,
} from './clawback.rules.js';

const advisorTiers: ClawbackTier[] = CLAWBACK_SCOPES.flatMap((scope) => [
  { fromMonth: 0, toMonth: 12, percent: '1', productScope: scope, institutionId: null },
  { fromMonth: 12, toMonth: 24, percent: '0.5', productScope: scope, institutionId: null },
]);

function percentAt(productName: string, leftOn: string, enabled = true): string {
  return selectClawbackPercent({
    enabled,
    eligible: productScopeForName(productName) != null && gatheringCounts('כסף חדש'),
    elapsedMonths: elapsedMonths('2024-01-15', leftOn),
    productScope: productScopeForName(productName),
    institutionId: null,
    tiers: advisorTiers,
  });
}

describe('clawback tiers', () => {
  it('pays 100% through month 11, 50% from month 12 through 23, and nothing from month 24', () => {
    expect(elapsedMonths('2024-01-15', '2024-01-15')).toBe(0);
    expect(elapsedMonths('2024-01-15', '2024-12-15')).toBe(11);
    expect(elapsedMonths('2024-01-15', '2025-01-15')).toBe(12);
    expect(elapsedMonths('2024-01-15', '2025-12-15')).toBe(23);
    expect(elapsedMonths('2024-01-15', '2026-01-15')).toBe(24);
    expect(elapsedMonths('2024-01-15', '2026-07-15')).toBe(30);
    expect(percentAt('פנסיה', '2024-01-15')).toBe('1');
    expect(percentAt('פנסיה', '2024-12-15')).toBe('1');
    expect(percentAt('פנסיה', '2025-01-15')).toBe('0.5');
    expect(percentAt('פנסיה', '2025-12-15')).toBe('0.5');
    expect(percentAt('פנסיה', '2026-01-15')).toBe('0');
    expect(percentAt('פנסיה', '2026-07-15')).toBe('0');
  });

  it('covers the five gathering products, including a transfer in, and skips the rest', () => {
    for (const name of ['פנסיה', 'גמל', 'השתלמות', 'גמל להשקעה', 'חיסכון']) {
      expect(percentAt(name, '2024-06-15')).toBe('1');
    }
    expect(productScopeForName('גמל והשתלמות')).toBe('provident');
    expect(percentAt('ניהול תיקים', '2024-06-15')).toBe('0');
    expect(percentAt('סיכונים', '2024-06-15')).toBe('0');
    expect(gatheringCounts('ניוד')).toBe(true);
    expect(gatheringCounts('כסף חדש')).toBe(true);
    expect(gatheringCounts('ניוד פנימי')).toBe(false);
    expect(percentAt('חיסכון', '2024-06-15', false)).toBe('0');
  });

  it('prefers an institution override', () => {
    const tiers: ClawbackTier[] = [
      ...advisorTiers,
      { fromMonth: 0, toMonth: 12, percent: '0.25', productScope: 'savings', institutionId: 'harel' },
    ];
    expect(
      selectClawbackPercent({
        enabled: true,
        eligible: true,
        elapsedMonths: 3,
        productScope: 'savings',
        institutionId: 'harel',
        tiers,
      }),
    ).toBe('0.25');
    expect(
      selectClawbackPercent({
        enabled: true,
        eligible: true,
        elapsedMonths: 3,
        productScope: 'savings',
        institutionId: 'clal',
        tiers,
      }),
    ).toBe('1');
  });
});
