import { describe, expect, it } from 'vitest';
import { calculateDealCommission } from '../commission/commission.service.js';
import { roundMoney } from '../commission/commission.rules.js';
import { PILOT_RULE_DEFINITIONS } from '../commission/pilot.rules.js';
import type { CommissionRuleRecord } from '../commission/rule.types.js';
import {
  aumFigure,
  correctReading,
  dedupedRaiseAmount,
  expectedScopeFigure,
  flowFigure,
  HEADLINE_KPIS,
  isNewClient,
  latestBalanceAsOf,
  monthPartnerReward,
  netGathering,
  periodDelta,
  periodIncome,
  remainingToTarget,
  scopeActual,
} from './dashboard.metrics.js';

const rates = { vatRate: 0.18, hqOverheadRate: 0.1, partnerSplitRate: 0.5 };
const houses = {
  harel: { id: 'harel', manufacturerType: 'INVESTMENT_HOUSE' as const },
  phoenix: { id: 'phoenix', manufacturerType: 'INSURANCE' as const },
};
const pilotRules: CommissionRuleRecord[] = PILOT_RULE_DEFINITIONS.map((definition, index) => ({
  id: `rule-${index}`,
  productType: definition.productType,
  manufacturerType: definition.manufacturerType,
  manufacturerId: definition.manufacturerKey ? 'other' : null,
  scopeRateType: definition.scopeRateType,
  scopeRateValue: definition.scopeRateValue,
  annualCap: definition.annualCap,
  ongoingRate: definition.ongoingRate,
  calculationBase: definition.calculationBase,
  paymentFrequency: definition.paymentFrequency,
  entersAum: definition.entersAum,
  requiresManualAmount: definition.requiresManualAmount,
}));

function netScope(productType: 'PORTFOLIO_MANAGEMENT' | 'SAVINGS', manufacturer: typeof houses.harel, amount: number): number {
  return calculateDealCommission({
    productType,
    manufacturer,
    aumAmount: amount,
    rules: pilotRules,
    rates,
    agreementVersionId: 'version-1',
  }).netScope;
}

describe('dashboard kpi definitions', () => {
  it('counts a raise once when the same deal is linked more than once', () => {
    expect(
      dedupedRaiseAmount([
        { id: 'deal-1', amount: 10000 },
        { id: 'deal-1', amount: 10000 },
        { id: 'deal-2', amount: 2500.5 },
      ]),
    ).toBe(12500.5);
  });

  it('subtracts redemptions from raises for net gathering', () => {
    expect(netGathering(12500.5, 1000)).toBe(11500.5);
    expect(netGathering(0, 0)).toBe(0);
  });

  it('keeps a real zero and marks a period with no balance reading as missing', () => {
    expect(aumFigure(0, 0, 0)).toEqual({ missing: false, value: 0 });
    expect(aumFigure(2, 0, 0)).toEqual({ missing: true, value: 0 });
    expect(aumFigure(2, 2, 0)).toEqual({ missing: false, value: 0 });
    expect(flowFigure(0)).toEqual({ missing: false, value: 0 });
    expect(expectedScopeFigure(0, 0, 0)).toEqual({ missing: false, value: 0 });
    expect(expectedScopeFigure(3, 0, 0)).toEqual({ missing: true, value: 0 });
  });

  it('compares a period and inverts the color when a lower number is better', () => {
    expect(periodDelta(110, 100, false)).toMatchObject({ direction: 'up', percent: 10, tone: 'good' });
    expect(periodDelta(90, 100, false)).toMatchObject({ direction: 'down', percent: -10, tone: 'bad' });
    expect(periodDelta(80, 100, true)).toMatchObject({ direction: 'down', percent: -20, tone: 'good' });
    expect(periodDelta(120, 100, true)).toMatchObject({ direction: 'up', tone: 'bad' });
    expect(periodDelta(50, 0, false).percent).toBeNull();
    expect(periodDelta(null, 10, false)).toMatchObject({ direction: 'flat', percent: null, tone: 'flat' });
  });

  it('builds month income from trailing net, scope net, and clawback without adding the expected figure', () => {
    expect(scopeActual(5438.98, -100)).toBe(5338.98);
    expect(periodIncome(1000, 5438.98, -100)).toBe(6338.98);
    expect(periodIncome(1000, 0, 0)).toBe(1000);
  });

  it('uses the latest reading at or before the period end and keeps an older date when a new date arrives', () => {
    const history = [
      { assetId: 'a', asOf: '2026-01-01', balance: 1000 },
      { assetId: 'a', asOf: '2026-06-01', balance: 2500 },
    ];
    expect(latestBalanceAsOf(history, 'a', '2026-02-01')).toBe(1000);
    expect(latestBalanceAsOf(history, 'a', '2026-12-01')).toBe(2500);
    const appended = correctReading(history, { assetId: 'a', asOf: '2026-09-01', balance: 3000 });
    expect(appended.map((row) => row.asOf)).toEqual(['2026-01-01', '2026-06-01', '2026-09-01']);
    expect(latestBalanceAsOf(history, 'a', '2026-12-01')).toBe(2500);
    const corrected = correctReading(appended, { assetId: 'a', asOf: '2026-09-01', balance: 2800 });
    expect(corrected.filter((row) => row.asOf === '2026-09-01')).toEqual([
      { assetId: 'a', asOf: '2026-09-01', balance: 2800 },
    ]);
    expect(corrected.filter((row) => row.asOf === '2026-06-01')).toHaveLength(1);
  });

  it('counts a client as new from the first deal or the created date, once, and skips archived or deleted clients', () => {
    expect(isNewClient({ createdOn: '2026-11-02', firstDealOn: null, archived: false, deleted: false, start: '2026-11-01', end: '2026-12-01' })).toBe(true);
    expect(isNewClient({ createdOn: '2026-01-01', firstDealOn: '2026-11-04', archived: false, deleted: false, start: '2026-11-01', end: '2026-12-01' })).toBe(true);
    expect(isNewClient({ createdOn: '2026-11-02', firstDealOn: '2026-11-04', archived: false, deleted: false, start: '2026-11-01', end: '2026-12-01' })).toBe(true);
    expect(isNewClient({ createdOn: '2026-01-01', firstDealOn: '2026-02-01', archived: false, deleted: false, start: '2026-11-01', end: '2026-12-01' })).toBe(false);
    expect(isNewClient({ createdOn: '2026-11-02', firstDealOn: null, archived: true, deleted: false, start: '2026-11-01', end: '2026-12-01' })).toBe(false);
    expect(isNewClient({ createdOn: '2026-11-02', firstDealOn: null, archived: false, deleted: true, start: '2026-11-01', end: '2026-12-01' })).toBe(false);
  });

  it('leaves the remaining amount empty until a target is saved', () => {
    expect(remainingToTarget(400, 1000)).toBe(600);
    expect(remainingToTarget(1500, 1000)).toBe(0);
    expect(remainingToTarget(10, 0)).toBeNull();
  });

  it('lists the five headline cards in reading order', () => {
    expect(HEADLINE_KPIS.map((card) => card.label)).toEqual([
      'נכסים בניהול',
      'גיוס נטו החודש',
      'צפי עמלות היקף',
      'צפי תוספת נפרעים חודשית',
      'סה״כ צפי תגמול שותף',
    ]);
  });

  it('sums the seeded December scope quotes: portfolio 434.75 and savings 762.71', () => {
    const portfolio = netScope('PORTFOLIO_MANAGEMENT', houses.harel, 380_000);
    const savings = netScope('SAVINGS', houses.phoenix, 200_000);
    expect(portfolio).toBe(434.75);
    expect(savings).toBe(762.71);
    const bothAbsorbed = monthPartnerReward({
      absorbedScope: roundMoney(portfolio + savings),
      pendingScope: 0,
      absorbedTrailing: 0,
      pendingTrailing: 0,
    });
    expect(bothAbsorbed.scope).toBe(1197.46);
    expect(bothAbsorbed.total).toBe(1197.46);
    expect(bothAbsorbed.scopeAbsorbed).toBe(1197.46);
    expect(bothAbsorbed.scopePending).toBe(0);
  });

  it('builds a month from pending deals only, absorbed deals only, or both', () => {
    const portfolio = netScope('PORTFOLIO_MANAGEMENT', houses.harel, 380_000);
    const savings = netScope('SAVINGS', houses.phoenix, 200_000);

    const pendingOnly = monthPartnerReward({
      absorbedScope: 0,
      pendingScope: roundMoney(portfolio + savings),
      absorbedTrailing: 0,
      pendingTrailing: 40,
    });
    expect(pendingOnly.scope).toBe(1197.46);
    expect(pendingOnly.scopeAbsorbed).toBe(0);
    expect(pendingOnly.trailing).toBe(40);
    expect(pendingOnly.total).toBe(1237.46);

    const absorbedOnly = monthPartnerReward({
      absorbedScope: portfolio,
      pendingScope: 0,
      absorbedTrailing: 25.5,
      pendingTrailing: 0,
    });
    expect(absorbedOnly.scope).toBe(434.75);
    expect(absorbedOnly.scopePending).toBe(0);
    expect(absorbedOnly.trailing).toBe(25.5);
    expect(absorbedOnly.total).toBe(460.25);

    const both = monthPartnerReward({
      absorbedScope: portfolio,
      pendingScope: savings,
      absorbedTrailing: 10,
      pendingTrailing: 5.5,
    });
    expect(both.scope).toBe(1197.46);
    expect(both.trailing).toBe(15.5);
    expect(both.total).toBe(1212.96);
    expect(both.totalAbsorbed).toBe(444.75);
    expect(both.totalPending).toBe(768.21);
  });

  it('matches the deals pending strip and the forecast scope for the same month', () => {
    const forecastMonthScope = netScope('PORTFOLIO_MANAGEMENT', houses.harel, 380_000);
    const strip = {
      pendingNetScope: netScope('SAVINGS', houses.phoenix, 200_000),
      pendingNetMonthly: 18.25,
    };
    const absorbedTrailing = 7.1;
    const reward = monthPartnerReward({
      absorbedScope: forecastMonthScope,
      pendingScope: strip.pendingNetScope,
      absorbedTrailing,
      pendingTrailing: strip.pendingNetMonthly,
    });
    expect(reward.scope).toBe(roundMoney(forecastMonthScope + strip.pendingNetScope));
    expect(reward.trailing).toBe(roundMoney(absorbedTrailing + strip.pendingNetMonthly));
    expect(reward.total).toBe(roundMoney(reward.scope + reward.trailing));
    expect(reward.scope).toBe(1197.46);
    expect(reward.trailing).toBe(25.35);
    expect(reward.total).toBe(1222.81);
  });
});
