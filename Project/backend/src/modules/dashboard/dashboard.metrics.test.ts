import { describe, expect, it } from 'vitest';
import {
  aumFigure,
  correctReading,
  dedupedRaiseAmount,
  expectedScopeFigure,
  flowFigure,
  isNewClient,
  latestBalanceAsOf,
  netGathering,
  periodDelta,
  periodIncome,
  remainingToTarget,
  scopeActual,
} from './dashboard.metrics.js';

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
});
