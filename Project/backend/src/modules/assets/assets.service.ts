import { externalTotalExplanation, managedTotalExplanation, outsideTotalExplanation } from '../../../../shared/explanations.js';
import { labels } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { withTenantTransaction, type Db } from '../../db/transaction.js';
import { applyAssetClawback, previewAssetClawback, restoreAssetClawback } from '../clawback/clawback.apply.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { formatAgorot, formatAgorotWords } from '../commission/money.js';
import * as assetsModel from './assets.model.js';
import {
  appendReading,
  applyAssetEdit,
  assertAcceptsBalance,
  assertNotFuture,
  assertOnOrAfterOpen,
  closeAsset,
  createAssetDraft,
  latestReading,
  readingOnDate,
  sumHoldings,
  type AssetDraft,
  type AssetStatus,
  type BalanceInput,
  type BalanceReading,
  type DepositKind,
} from './assets.rules.js';

export interface BalanceView {
  id: string;
  asOf: string;
  balanceAgorot: number | null;
  balanceLabel: string | null;
  monthlyDepositAgorot: number | null;
  monthlyDepositLabel: string | null;
  oneTimeDepositAgorot: number | null;
  oneTimeDepositLabel: string | null;
  managementFeeRate: string | null;
  managementFeeLabel: string | null;
}

export interface AssetView {
  id: string;
  clientId: string;
  productId: string;
  productName: string;
  amountOptional: boolean;
  variantId: string | null;
  variantName: string | null;
  institutionId: string;
  institutionName: string;
  manufacturerType: string | null;
  institutionTypeName: string | null;
  trackName: string | null;
  investmentTrackId: string | null;
  investmentTrackName: string | null;
  policyNumber: string | null;
  depositKind: DepositKind | null;
  powerOfAttorney: boolean;
  dealKindId: string | null;
  dealKindName: string | null;
  inheritanceOrigin: string | null;
  hasDeal: boolean;
  managedByMe: boolean;
  outsideSystem: boolean;
  managedLabel: string;
  status: AssetStatus;
  statusLabel: string;
  openedOn: string;
  closedOn: string | null;
  current: BalanceView | null;
  history: BalanceView[];
}

export interface AssetListView {
  assets: AssetView[];
  totals: {
    managedAgorot: number;
    managedLabel: string;
    managedExplanation: string;
    externalAgorot: number;
    externalLabel: string;
    externalExplanation: string;
    outsideAgorot: number;
    outsideLabel: string;
    outsideExplanation: string;
  };
}

export interface CreateAssetInput {
  productId: string;
  institutionId: string;
  variantId: string | null;
  trackName: string | null;
  investmentTrackId?: string | null;
  policyNumber?: string | null;
  depositKind?: DepositKind | null;
  powerOfAttorney?: boolean;
  dealKindId?: string | null;
  inheritanceOrigin?: string | null;
  managedByMe: boolean;
  openedOn: string;
  opening: BalanceInput | null;
}

export interface UpdateAssetInput {
  productId?: string;
  institutionId?: string;
  variantId?: string | null;
  trackName?: string | null;
  investmentTrackId?: string | null;
  managedByMe?: boolean;
  powerOfAttorney?: boolean;
  openedOn?: string;
  status?: 'active' | 'transferred';
}

function moneyLabel(agorot: number | null): string | null {
  if (agorot == null) {
    return null;
  }
  return `₪${formatAgorot(BigInt(agorot))}`;
}

function feeLabel(rate: string | null): string | null {
  if (rate == null) {
    return null;
  }
  const millionths = Math.round(Number(rate) * 1_000_000);
  if (!Number.isFinite(millionths)) {
    return null;
  }
  const hundredths = Math.round(millionths / 100);
  const whole = Math.trunc(hundredths / 100);
  const fraction = String(Math.abs(hundredths % 100)).padStart(2, '0');
  return `${whole}.${fraction}%`;
}

function statusLabel(status: AssetStatus): string {
  return labels.assets.status[status];
}

function presentReading(reading: assetsModel.StoredReading): BalanceView {
  return {
    id: reading.id,
    asOf: reading.asOf,
    balanceAgorot: reading.balanceAgorot,
    balanceLabel: moneyLabel(reading.balanceAgorot),
    monthlyDepositAgorot: reading.monthlyDepositAgorot,
    monthlyDepositLabel: moneyLabel(reading.monthlyDepositAgorot),
    oneTimeDepositAgorot: reading.oneTimeDepositAgorot ?? null,
    oneTimeDepositLabel: moneyLabel(reading.oneTimeDepositAgorot ?? null),
    managementFeeRate: reading.managementFeeRate,
    managementFeeLabel: feeLabel(reading.managementFeeRate),
  };
}

function chosenReading(history: readonly assetsModel.StoredReading[], asOf: string | null): assetsModel.StoredReading | null {
  const match = asOf ? readingOnDate(history, asOf) : latestReading(history);
  if (!match) {
    return null;
  }
  return history.find((reading) => reading.asOf === match.asOf) ?? null;
}

function presentAsset(row: assetsModel.AssetRow, readings: assetsModel.StoredReading[], asOf: string | null): AssetView {
  const history = readings.filter((reading) => reading.assetId === row.id);
  const currentReading = chosenReading(history, asOf);
  const amountOptional = row.productName.trim() === 'סיכונים';
  return {
    id: row.id,
    clientId: row.clientId,
    productId: row.productId,
    productName: row.productName,
    amountOptional,
    variantId: row.variantId,
    variantName: row.variantName,
    institutionId: row.institutionId,
    institutionName: row.institutionName,
    manufacturerType: row.manufacturerType,
    institutionTypeName: row.institutionTypeName,
    trackName: row.trackName,
    investmentTrackId: row.investmentTrackId,
    investmentTrackName: row.investmentTrackName,
    policyNumber: row.policyNumber,
    depositKind: row.depositKind,
    powerOfAttorney: row.powerOfAttorney,
    dealKindId: row.dealKindId,
    dealKindName: row.dealKindName,
    inheritanceOrigin: row.inheritanceOrigin,
    hasDeal: row.hasDeal,
    managedByMe: row.managedByMe,
    outsideSystem: row.outsideSystem,
    managedLabel: row.outsideSystem
      ? labels.assets.outsideSystem
      : row.managedByMe
        ? labels.assets.managed
        : labels.assets.notManaged,
    status: row.status,
    statusLabel: statusLabel(row.status),
    openedOn: row.openedOn,
    closedOn: row.closedOn,
    current: currentReading ? presentReading(currentReading) : null,
    history: history.map(presentReading),
  };
}

function draftFromRow(row: assetsModel.AssetRow): AssetDraft {
  return {
    clientId: row.clientId,
    productId: row.productId,
    variantId: row.variantId,
    institutionId: row.institutionId,
    trackName: row.trackName,
    investmentTrackId: row.investmentTrackId,
    managedByMe: row.managedByMe,
    status: row.status,
    openedOn: row.openedOn,
    closedOn: row.closedOn,
    amountOptional: row.productName.trim() === 'סיכונים',
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error != null && 'code' in error && error.code === '23505';
}

function feeToDb(value: number): string {
  const millionths = Math.round(value * 1_000_000);
  const whole = Math.trunc(millionths / 1_000_000);
  const fraction = String(Math.abs(millionths % 1_000_000)).padStart(6, '0');
  return `${whole}.${fraction}`;
}

export function toBalanceInput(input: {
  asOf: string;
  balanceAgorot?: number | null;
  monthlyDepositAgorot?: number | null;
  oneTimeDepositAgorot?: number | null;
  managementFeeRate?: number | null;
}): BalanceInput {
  const next: BalanceInput = { asOf: input.asOf };
  if (input.balanceAgorot !== undefined) {
    next.balanceAgorot = input.balanceAgorot;
  }
  if (input.monthlyDepositAgorot !== undefined) {
    next.monthlyDepositAgorot = input.monthlyDepositAgorot;
  }
  if (input.oneTimeDepositAgorot !== undefined) {
    next.oneTimeDepositAgorot = input.oneTimeDepositAgorot;
  }
  if (input.managementFeeRate !== undefined) {
    next.managementFeeRate = input.managementFeeRate === null ? null : feeToDb(input.managementFeeRate);
  }
  return next;
}

export async function listClientAssets(tenantId: string, clientId: string, asOf?: string): Promise<AssetListView> {
  return withTenantTransaction(tenantId, async (db) => {
    const today = jerusalemToday();
    if (asOf) {
      assertNotFuture(asOf, today);
    }
    if (!(await assetsModel.clientExists(db, clientId))) {
      throw new DomainError('CLIENT_NOT_FOUND');
    }
    const rows = await assetsModel.listAssets(db, clientId);
    const readings = await assetsModel.listReadings(
      db,
      rows.map((row) => row.id),
    );
    const assets = rows.map((row) => presentAsset(row, readings, asOf ?? null));
    const totals = sumHoldings(
      assets.map((asset) => ({
        managedByMe: asset.managedByMe,
        outsideSystem: asset.outsideSystem,
        status: asset.status,
        balanceAgorot: asset.current?.balanceAgorot ?? null,
      })),
    );
    return {
      assets,
      totals: {
        managedAgorot: totals.managedAgorot,
        managedLabel: moneyLabel(totals.managedAgorot) ?? '₪0.00',
        externalAgorot: totals.externalAgorot,
        externalLabel: moneyLabel(totals.externalAgorot) ?? '₪0.00',
        managedExplanation: managedTotalExplanation(formatAgorotWords(BigInt(totals.managedAgorot))),
        externalExplanation: externalTotalExplanation(formatAgorotWords(BigInt(totals.externalAgorot))),
        outsideAgorot: totals.outsideAgorot,
        outsideLabel: moneyLabel(totals.outsideAgorot) ?? '₪0.00',
        outsideExplanation: outsideTotalExplanation(formatAgorotWords(BigInt(totals.outsideAgorot))),
      },
    };
  });
}

export async function createClientAsset(tenantId: string, clientId: string, input: CreateAssetInput): Promise<AssetView> {
  return withTenantTransaction(tenantId, (db) => createClientAssetOn(db, tenantId, clientId, input));
}

export async function createClientAssetOn(
  db: Db,
  tenantId: string,
  clientId: string,
  input: CreateAssetInput,
): Promise<AssetView> {
  return (async () => {
    if (!(await assetsModel.clientExists(db, clientId))) {
      throw new DomainError('CLIENT_NOT_FOUND');
    }
    const product = await assetsModel.findProduct(db, input.productId);
    const institution = await assetsModel.findInstitution(db, input.institutionId);
    const variant = input.variantId ? await assetsModel.findVariant(db, input.variantId) : null;
    const drafted = createAssetDraft({
      clientId,
      product,
      institution,
      variant,
      variantId: input.variantId,
      trackName: input.trackName,
      investmentTrackId: input.investmentTrackId ?? null,
      managedByMe: input.managedByMe && !institution?.outsideSystem,
      openedOn: input.openedOn,
      today: jerusalemToday(),
      opening: input.opening,
    });
    const id = await assetsModel.insertAsset(db, tenantId, {
      ...drafted.asset,
      policyNumber: input.policyNumber ?? null,
      depositKind: input.depositKind ?? null,
      powerOfAttorney: input.powerOfAttorney === true,
      ...(input.dealKindId ? { dealKindId: input.dealKindId, inheritanceOrigin: input.inheritanceOrigin ?? null } : {}),
    });
    if (drafted.opening) {
      try {
        await assetsModel.insertReading(db, tenantId, id, drafted.opening);
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new DomainError('BALANCE_DATE_TAKEN');
        }
        throw error;
      }
    }
    const row = await assetsModel.findAsset(db, id);
    if (!row) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    const readings = await assetsModel.listReadings(db, [id]);
    return presentAsset(row, readings, null);
  })();
}

export async function updateClientAsset(tenantId: string, assetId: string, input: UpdateAssetInput): Promise<AssetView> {
  return withTenantTransaction(tenantId, (db) => updateClientAssetOn(db, assetId, input));
}

export async function updateClientAssetOn(db: Db, assetId: string, input: UpdateAssetInput): Promise<AssetView> {
  return (async () => {
    const row = await assetsModel.findAsset(db, assetId);
    if (!row) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    const today = jerusalemToday();
    const catalogTouched = input.productId !== undefined || input.institutionId !== undefined || input.variantId !== undefined;
    const productId = input.productId ?? row.productId;
    const institutionId = input.institutionId ?? row.institutionId;
    const variantId = input.variantId !== undefined ? input.variantId : row.variantId;
    const edited = applyAssetEdit(
      draftFromRow(row),
      {
        ...(input.trackName !== undefined ? { trackName: input.trackName } : {}),
        ...(input.investmentTrackId !== undefined ? { investmentTrackId: input.investmentTrackId } : {}),
        ...(input.managedByMe !== undefined ? { managedByMe: input.managedByMe } : {}),
        ...(input.openedOn !== undefined ? { openedOn: input.openedOn } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(catalogTouched
          ? {
              catalog: {
                product: await assetsModel.findProduct(db, productId),
                institution: await assetsModel.findInstitution(db, institutionId),
                variant: variantId ? await assetsModel.findVariant(db, variantId) : null,
                variantId,
              },
            }
          : {}),
      },
      today,
    );
    const readings = await assetsModel.listReadings(db, [assetId]);
    if (readings.some((reading) => reading.asOf < edited.openedOn)) {
      throw new DomainError('DATE_BEFORE_OPEN');
    }
    if (edited.closedOn && edited.openedOn > edited.closedOn) {
      throw new DomainError('DATE_BEFORE_OPEN');
    }
    const outsideSystem = catalogTouched
      ? (await assetsModel.findInstitution(db, institutionId))?.outsideSystem === true
      : row.outsideSystem;
    await assetsModel.updateAsset(db, assetId, outsideSystem ? { ...edited, managedByMe: false } : edited);
    if (input.powerOfAttorney !== undefined) {
      await assetsModel.setPowerOfAttorney(db, assetId, input.powerOfAttorney);
    }
    const saved = await assetsModel.findAsset(db, assetId);
    if (!saved) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    return presentAsset(saved, readings, null);
  })();
}

export async function forgetClientAsset(tenantId: string, assetId: string): Promise<void> {
  await withTenantTransaction(tenantId, async (db) => {
    const removed = await assetsModel.forgetAsset(db, assetId);
    if (removed === 'missing') throw new DomainError('ASSET_NOT_FOUND');
    if (removed === 'receipt') throw new DomainError('ASSET_HAS_RECEIPT');
    if (removed === 'linked') throw new DomainError('ASSET_HAS_LINKED_DEAL');
    if (removed !== 'ok') throw new DomainError('ASSET_NOT_FOUND');
  });
}

export async function previewCancelAsset(tenantId: string, assetId: string, closedOn: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await assetsModel.findAsset(db, assetId);
    if (!row) throw new DomainError('ASSET_NOT_FOUND');
    closeAsset(row, closedOn, jerusalemToday());
    return previewAssetClawback(db, assetId, closedOn);
  });
}

export async function restoreClientAsset(tenantId: string, assetId: string): Promise<AssetView> {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await assetsModel.findAsset(db, assetId);
    if (!row) throw new DomainError('ASSET_NOT_FOUND');
    await restoreAssetClawback(db, assetId);
    const saved = await assetsModel.findAsset(db, assetId);
    if (!saved) throw new DomainError('ASSET_NOT_FOUND');
    const readings = await assetsModel.listReadings(db, [assetId]);
    return presentAsset(saved, readings, null);
  });
}

export async function mistakeCloseAsset(tenantId: string, assetId: string): Promise<AssetView> {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await assetsModel.findAsset(db, assetId);
    if (!row) throw new DomainError('ASSET_NOT_FOUND');
    const today = jerusalemToday();
    const closed = closeAsset(row, today < row.openedOn ? row.openedOn : today, today);
    await db.query(`UPDATE client_assets SET status = 'closed', closed_on = $2::date WHERE id = $1`, [assetId, closed.closedOn]);
    const saved = await assetsModel.findAsset(db, assetId);
    if (!saved) throw new DomainError('ASSET_NOT_FOUND');
    const readings = await assetsModel.listReadings(db, [assetId]);
    return presentAsset(saved, readings, null);
  });
}

export async function closeClientAsset(tenantId: string, assetId: string, closedOn: string): Promise<AssetView> {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await assetsModel.findAsset(db, assetId);
    if (!row) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    closeAsset(row, closedOn, jerusalemToday());
    await applyAssetClawback(db, tenantId, assetId, closedOn);
    const saved = await assetsModel.findAsset(db, assetId);
    if (!saved) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    const readings = await assetsModel.listReadings(db, [assetId]);
    return presentAsset(saved, readings, null);
  });
}

export async function replaceBalanceOn(
  db: Db,
  tenantId: string,
  assetId: string,
  input: BalanceInput,
  source: 'reading' | 'import' | 'cancel' | 'correction' | 'quarterly' | 'manual' = 'reading',
): Promise<void> {
  const row = await assetsModel.findAsset(db, assetId);
  if (!row) {
    throw new DomainError('ASSET_NOT_FOUND');
  }
  assertAcceptsBalance(row.status);
  const today = jerusalemToday();
  assertNotFuture(input.asOf, today);
  assertOnOrAfterOpen(input.asOf, row.openedOn);
  const product = await assetsModel.findProduct(db, row.productId);
  if (!product?.active) {
    throw new DomainError('PRODUCT_INACTIVE');
  }
  const existing = await assetsModel.listReadings(db, [assetId]);
  const kept = existing.filter((reading) => reading.asOf !== input.asOf);
  const appended = appendReading(kept, input, { amountOptional: row.productName.trim() === 'סיכונים' });
  await db.query(`DELETE FROM client_asset_balances WHERE asset_id = $1 AND as_of = $2::date`, [assetId, input.asOf]);
  await assetsModel.insertReading(db, tenantId, assetId, appended.added, source);
}

/** Adds a deposit on top of the latest reading and keeps every older reading. */
export async function appendDepositSnapshot(
  db: Db,
  tenantId: string,
  assetId: string,
  input: { asOf: string; addedBalanceAgorot: number; addedMonthlyAgorot: number },
): Promise<void> {
  if (input.addedBalanceAgorot === 0 && input.addedMonthlyAgorot === 0) return;
  const row = await assetsModel.findAsset(db, assetId);
  if (!row) throw new DomainError('ASSET_NOT_FOUND');
  if (row.outsideSystem) throw new DomainError('OUTSIDE_ASSET');
  assertAcceptsBalance(row.status);
  const today = jerusalemToday();
  assertNotFuture(input.asOf, today);
  assertOnOrAfterOpen(input.asOf, row.openedOn);
  const existing = await assetsModel.listReadings(db, [assetId]);
  const prior = latestReading(existing);
  const balanceAgorot = (prior?.balanceAgorot ?? 0) + input.addedBalanceAgorot;
  const monthlyDepositAgorot =
    input.addedMonthlyAgorot > 0 ? (prior?.monthlyDepositAgorot ?? 0) + input.addedMonthlyAgorot : (prior?.monthlyDepositAgorot ?? null);
  const oneTimeDepositAgorot = input.addedBalanceAgorot > 0 ? input.addedBalanceAgorot : (prior?.oneTimeDepositAgorot ?? null);
  const next: BalanceInput = {
    asOf: input.asOf,
    balanceAgorot,
    monthlyDepositAgorot,
    oneTimeDepositAgorot,
    ...(prior?.managementFeeRate != null ? { managementFeeRate: prior.managementFeeRate } : {}),
  };
  const appended = appendReading(existing, next, { amountOptional: row.productName.trim() === 'סיכונים' });
  await assetsModel.insertReading(db, tenantId, assetId, appended.added);
}

export async function addAssetBalance(tenantId: string, assetId: string, input: BalanceInput): Promise<AssetView> {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await assetsModel.findAsset(db, assetId);
    if (!row) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    assertAcceptsBalance(row.status);
    const today = jerusalemToday();
    assertNotFuture(input.asOf, today);
    assertOnOrAfterOpen(input.asOf, row.openedOn);
    const product = await assetsModel.findProduct(db, row.productId);
    if (!product?.active) {
      throw new DomainError('PRODUCT_INACTIVE');
    }
    const existing = await assetsModel.listReadings(db, [assetId]);
    const appended = appendReading(existing, input, { amountOptional: row.productName.trim() === 'סיכונים' });
    try {
      await assetsModel.insertReading(db, tenantId, assetId, appended.added);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DomainError('BALANCE_DATE_TAKEN');
      }
      throw error;
    }
    const readings = await assetsModel.listReadings(db, [assetId]);
    return presentAsset(row, readings, null);
  });
}

export async function listAssetBalances(
  tenantId: string,
  assetId: string,
  asOf?: string,
): Promise<{ history: BalanceView[]; current: BalanceView | null }> {
  return withTenantTransaction(tenantId, async (db) => {
    if (asOf) {
      assertNotFuture(asOf, jerusalemToday());
    }
    const row = await assetsModel.findAsset(db, assetId);
    if (!row) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    const readings = await assetsModel.listReadings(db, [assetId]);
    const view = presentAsset(row, readings, asOf ?? null);
    return { history: view.history, current: view.current };
  });
}
