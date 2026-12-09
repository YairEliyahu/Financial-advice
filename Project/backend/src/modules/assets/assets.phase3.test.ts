import { describe, expect, it } from 'vitest';
import { DomainError } from '../../domain/errors.js';
import { assetInputError, balanceSchema, createAssetSchema } from './assets.schema.js';
import {
  appendReading,
  applyAssetEdit,
  assertAcceptsBalance,
  closeAsset,
  createAssetDraft,
  readingOnDate,
  sumHoldings,
  type AssetDraft,
  type BalanceReading,
} from './assets.rules.js';

const today = '2026-11-30';
const pension: { id: string; nameHe: string; active: boolean } = {
  id: 'product-pension',
  nameHe: 'פנסיה',
  active: true,
};
const risks = { id: 'product-risks', nameHe: 'סיכונים', active: true };
const inactive = { id: 'product-old', nameHe: 'גמל והשתלמות', active: false };
const company = { id: 'institution-1' };

function draft(partial?: Partial<AssetDraft>): AssetDraft {
  return {
    clientId: 'client-1',
    productId: pension.id,
    variantId: null,
    institutionId: company.id,
    trackName: '7788',
    investmentTrackId: null,
    managedByMe: true,
    status: 'active',
    openedOn: '2026-01-01',
    closedOn: null,
    amountOptional: false,
    ...partial,
  };
}

describe('client assets', () => {
  it('creates an asset from an active product and institution, and a risks asset without an amount', () => {
    const created = createAssetDraft({
      clientId: 'client-1',
      product: pension,
      institution: company,
      variant: null,
      variantId: null,
      trackName: '7788',
      managedByMe: true,
      openedOn: '2026-01-01',
      today,
      opening: { asOf: '2026-01-01', balanceAgorot: 150000, monthlyDepositAgorot: 50000 },
    });
    expect(created.asset.status).toBe('active');
    expect(created.asset.productId).toBe(pension.id);
    expect(created.asset.institutionId).toBe(company.id);
    expect(created.asset.trackName).toBe('7788');
    expect(created.opening?.balanceAgorot).toBe(150000);
    expect(created.opening?.monthlyDepositAgorot).toBe(50000);

    const withoutAmount = createAssetDraft({
      clientId: 'client-1',
      product: risks,
      institution: company,
      variant: null,
      variantId: null,
      trackName: null,
      managedByMe: false,
      openedOn: '2026-02-01',
      today,
      opening: null,
    });
    expect(withoutAmount.asset.amountOptional).toBe(true);
    expect(withoutAmount.opening).toBeNull();
    expect(withoutAmount.asset.managedByMe).toBe(false);
  });

  it('keeps every snapshot and resolves the balance in force on a date', () => {
    const first: BalanceReading = {
      asOf: '2026-01-01',
      balanceAgorot: 100000,
      monthlyDepositAgorot: 10000,
      managementFeeRate: null,
    };
    const added = appendReading([first], { asOf: '2026-06-01', balanceAgorot: 250000 }, { amountOptional: false });
    expect(added.readings).toHaveLength(2);
    expect(added.readings[0]).toBe(first);
    expect(first.balanceAgorot).toBe(100000);
    expect(readingOnDate(added.readings, '2026-03-01')?.balanceAgorot).toBe(100000);
    expect(readingOnDate(added.readings, '2026-06-01')?.balanceAgorot).toBe(250000);
    expect(readingOnDate(added.readings, '2026-12-01')?.balanceAgorot).toBe(250000);
    expect(readingOnDate(added.readings, '2025-12-01')).toBeNull();
  });

  it('does not overwrite an existing reading for the same date', () => {
    const first: BalanceReading = {
      asOf: '2026-01-01',
      balanceAgorot: 100000,
      monthlyDepositAgorot: 10000,
      managementFeeRate: '0.008000',
    };
    expect(() => appendReading([first], { asOf: '2026-01-01', balanceAgorot: 1 }, { amountOptional: false })).toThrow(
      DomainError,
    );
    expect(first).toEqual({
      asOf: '2026-01-01',
      balanceAgorot: 100000,
      monthlyDepositAgorot: 10000,
      managementFeeRate: '0.008000',
    });
  });

  it('versions the monthly deposit by date and leaves the earlier deposit in place', () => {
    const first: BalanceReading = {
      asOf: '2026-01-01',
      balanceAgorot: 100000,
      monthlyDepositAgorot: 10000,
      managementFeeRate: null,
    };
    const second = appendReading([first], { asOf: '2026-04-01', balanceAgorot: 180000, monthlyDepositAgorot: 15000 }, {
      amountOptional: false,
    });
    const third = appendReading(second.readings, { asOf: '2026-07-01', monthlyDepositAgorot: 8000 }, {
      amountOptional: false,
    });
    expect(third.readings).toHaveLength(3);
    expect(third.added.balanceAgorot).toBe(180000);
    expect(third.added.monthlyDepositAgorot).toBe(8000);
    expect(first.monthlyDepositAgorot).toBe(10000);
    expect(readingOnDate(third.readings, '2026-02-01')?.monthlyDepositAgorot).toBe(10000);
    expect(readingOnDate(third.readings, '2026-05-01')?.monthlyDepositAgorot).toBe(15000);
    expect(readingOnDate(third.readings, '2026-08-01')?.monthlyDepositAgorot).toBe(8000);
    expect(readingOnDate(third.readings, '2026-05-01')?.balanceAgorot).toBe(180000);
  });

  it('rejects a negative amount, a future date, and a product or institution that is not active', () => {
    const negative = createAssetSchema.safeParse({
      productId: '00000000-0000-4000-8000-000000000010',
      institutionId: '00000000-0000-4000-8000-000000000011',
      openedOn: '2026-01-01',
      balanceAgorot: -1,
    });
    expect(negative.success).toBe(false);
    if (!negative.success) {
      expect(assetInputError(negative.error, 'פרטי הנכס לא תקינים')).toBe('סכום לא יכול להיות שלילי');
    }
    const negativeDeposit = balanceSchema.safeParse({ asOf: '2026-01-01', monthlyDepositAgorot: -20 });
    expect(negativeDeposit.success).toBe(false);

    expect(() =>
      createAssetDraft({
        clientId: 'client-1',
        product: pension,
        institution: company,
        variant: null,
        variantId: null,
        trackName: null,
        managedByMe: true,
        openedOn: '2026-12-01',
        today,
        opening: null,
      }),
    ).toThrow(DomainError);

    expect(() =>
      createAssetDraft({
        clientId: 'client-1',
        product: inactive,
        institution: company,
        variant: null,
        variantId: null,
        trackName: null,
        managedByMe: true,
        openedOn: '2026-01-01',
        today,
        opening: null,
      }),
    ).toThrow(DomainError);

    expect(() =>
      createAssetDraft({
        clientId: 'client-1',
        product: pension,
        institution: null,
        variant: null,
        variantId: null,
        trackName: null,
        managedByMe: true,
        openedOn: '2026-01-01',
        today,
        opening: null,
      }),
    ).toThrow(DomainError);

    expect(() =>
      createAssetDraft({
        clientId: 'client-1',
        product: null,
        institution: company,
        variant: null,
        variantId: null,
        trackName: null,
        managedByMe: true,
        openedOn: '2026-01-01',
        today,
        opening: null,
      }),
    ).toThrow(DomainError);
  });

  it('closes an asset without removing its balance history', () => {
    const asset = draft();
    const history: BalanceReading[] = [
      { asOf: '2026-01-01', balanceAgorot: 100000, monthlyDepositAgorot: 10000, managementFeeRate: null },
    ];
    const closed = closeAsset(asset, '2026-09-01', today);
    expect(closed).toEqual({ status: 'closed', closedOn: '2026-09-01' });
    expect(history).toHaveLength(1);
    expect(history[0]?.balanceAgorot).toBe(100000);
    expect(() => assertAcceptsBalance('closed')).toThrow(DomainError);
    expect(() => closeAsset(asset, '2026-12-31', today)).toThrow(DomainError);
    const edited = applyAssetEdit(asset, { trackName: '9900' }, today);
    expect(edited.trackName).toBe('9900');
    expect(edited.productId).toBe(asset.productId);
    expect(history[0]?.monthlyDepositAgorot).toBe(10000);
  });

  it('sums managed and external balances from the latest reading and skips a closed asset', () => {
    const totals = sumHoldings([
      { managedByMe: true, status: 'active', balanceAgorot: 100000 },
      { managedByMe: false, status: 'transferred', balanceAgorot: 40000 },
      { managedByMe: true, status: 'closed', balanceAgorot: 999999 },
      { managedByMe: false, status: 'active', balanceAgorot: null },
    ]);
    expect(totals).toEqual({ managedAgorot: 100000, externalAgorot: 40000, outsideAgorot: 0 });
  });
});
