import { DomainError } from '../../domain/errors.js';

export const RISKS_PRODUCT_NAME = 'סיכונים';

export type AssetStatus = 'active' | 'transferred' | 'closed';

export type DepositKind = 'new_money' | 'transfer' | 'standing_new_money' | 'standing_transfer';

export interface BalanceReading {
  asOf: string;
  balanceAgorot: number | null;
  monthlyDepositAgorot: number | null;
  oneTimeDepositAgorot?: number | null;
  managementFeeRate: string | null;
}

export interface BalanceInput {
  asOf: string;
  balanceAgorot?: number | null;
  monthlyDepositAgorot?: number | null;
  oneTimeDepositAgorot?: number | null;
  managementFeeRate?: string | null;
}

export interface CatalogProduct {
  id: string;
  nameHe: string;
  active: boolean;
}

export interface CatalogInstitution {
  id: string;
}

export interface CatalogVariant {
  id: string;
  productId: string;
}

export interface AssetDraft {
  clientId: string;
  productId: string;
  variantId: string | null;
  institutionId: string;
  trackName: string | null;
  investmentTrackId: string | null;
  managedByMe: boolean;
  status: AssetStatus;
  openedOn: string;
  closedOn: string | null;
  amountOptional: boolean;
}

export interface HoldingTotals {
  managedAgorot: number;
  externalAgorot: number;
  /** Held at a company outside the system (e.g. managed by the bank): part of the client's assets, never AUM. */
  outsideAgorot: number;
}

export function isRisksProduct(nameHe: string): boolean {
  return nameHe.trim() === RISKS_PRODUCT_NAME;
}

export function assertNotFuture(date: string, today: string): void {
  if (date > today) {
    throw new DomainError('DATE_IN_FUTURE');
  }
}

export function assertOnOrAfterOpen(date: string, openedOn: string): void {
  if (date < openedOn) {
    throw new DomainError('DATE_BEFORE_OPEN');
  }
}

export function assertCatalogActive(input: {
  product: CatalogProduct | null;
  institution: CatalogInstitution | null;
  variant: CatalogVariant | null;
  variantId: string | null;
}): { product: CatalogProduct; institution: CatalogInstitution; variant: CatalogVariant | null } {
  if (!input.product) {
    throw new DomainError('PRODUCT_NOT_FOUND');
  }
  if (!input.product.active) {
    throw new DomainError('PRODUCT_INACTIVE');
  }
  if (!input.institution) {
    throw new DomainError('INSTITUTION_NOT_FOUND');
  }
  if (input.variantId) {
    if (!input.variant || input.variant.productId !== input.product.id) {
      throw new DomainError('VARIANT_MISMATCH');
    }
    return { product: input.product, institution: input.institution, variant: input.variant };
  }
  return { product: input.product, institution: input.institution, variant: null };
}

export function readingOnDate(readings: readonly BalanceReading[], date: string): BalanceReading | null {
  let chosen: BalanceReading | null = null;
  for (const reading of readings) {
    if (reading.asOf <= date && (!chosen || reading.asOf > chosen.asOf)) {
      chosen = reading;
    }
  }
  return chosen;
}

export function latestReading(readings: readonly BalanceReading[]): BalanceReading | null {
  let chosen: BalanceReading | null = null;
  for (const reading of readings) {
    if (!chosen || reading.asOf > chosen.asOf) {
      chosen = reading;
    }
  }
  return chosen;
}

export function appendReading(
  readings: readonly BalanceReading[],
  input: BalanceInput,
  options: { amountOptional: boolean },
): { readings: BalanceReading[]; added: BalanceReading } {
  if (readings.some((reading) => reading.asOf === input.asOf)) {
    throw new DomainError('BALANCE_DATE_TAKEN');
  }
  const prior = readingOnDate(readings, input.asOf);
  const balanceAgorot = input.balanceAgorot !== undefined ? input.balanceAgorot : (prior?.balanceAgorot ?? null);
  const monthlyDepositAgorot =
    input.monthlyDepositAgorot !== undefined ? input.monthlyDepositAgorot : (prior?.monthlyDepositAgorot ?? null);
  const oneTimeDepositAgorot =
    input.oneTimeDepositAgorot !== undefined ? input.oneTimeDepositAgorot : (prior?.oneTimeDepositAgorot ?? null);
  const managementFeeRate =
    input.managementFeeRate !== undefined ? input.managementFeeRate : (prior?.managementFeeRate ?? null);
  const provided =
    input.balanceAgorot !== undefined ||
    input.monthlyDepositAgorot !== undefined ||
    input.oneTimeDepositAgorot !== undefined ||
    input.managementFeeRate !== undefined;
  if (!provided) {
    throw new DomainError('AMOUNT_REQUIRED');
  }
  if (!options.amountOptional && balanceAgorot == null) {
    throw new DomainError('AMOUNT_REQUIRED');
  }
  const added: BalanceReading = { asOf: input.asOf, balanceAgorot, monthlyDepositAgorot, oneTimeDepositAgorot, managementFeeRate };
  return { readings: [...readings, added], added };
}

export function assertAcceptsBalance(status: AssetStatus): void {
  if (status === 'closed') {
    throw new DomainError('ASSET_CLOSED');
  }
}

export function createAssetDraft(input: {
  clientId: string;
  product: CatalogProduct | null;
  institution: CatalogInstitution | null;
  variant: CatalogVariant | null;
  variantId: string | null;
  trackName: string | null;
  investmentTrackId?: string | null;
  managedByMe: boolean;
  openedOn: string;
  today: string;
  opening: BalanceInput | null;
}): { asset: AssetDraft; opening: BalanceReading | null } {
  assertNotFuture(input.openedOn, input.today);
  const catalog = assertCatalogActive(input);
  const asset: AssetDraft = {
    clientId: input.clientId,
    productId: catalog.product.id,
    variantId: catalog.variant?.id ?? null,
    institutionId: catalog.institution.id,
    trackName: input.trackName,
    investmentTrackId: input.investmentTrackId ?? null,
    managedByMe: input.managedByMe,
    status: 'active',
    openedOn: input.openedOn,
    closedOn: null,
    amountOptional: isRisksProduct(catalog.product.nameHe),
  };
  if (!input.opening) {
    return { asset, opening: null };
  }
  assertNotFuture(input.opening.asOf, input.today);
  assertOnOrAfterOpen(input.opening.asOf, input.openedOn);
  const appended = appendReading([], input.opening, { amountOptional: asset.amountOptional });
  return { asset, opening: appended.added };
}

export function applyAssetEdit(
  current: AssetDraft,
  patch: {
    trackName?: string | null;
    investmentTrackId?: string | null;
    managedByMe?: boolean;
    openedOn?: string;
    status?: 'active' | 'transferred';
    catalog?: {
      product: CatalogProduct | null;
      institution: CatalogInstitution | null;
      variant: CatalogVariant | null;
      variantId: string | null;
    };
  },
  today: string,
): AssetDraft {
  const next: AssetDraft = { ...current };
  if (patch.openedOn !== undefined) {
    assertNotFuture(patch.openedOn, today);
    next.openedOn = patch.openedOn;
  }
  if (patch.trackName !== undefined) {
    next.trackName = patch.trackName;
  }
  if (patch.investmentTrackId !== undefined) {
    next.investmentTrackId = patch.investmentTrackId;
  }
  if (patch.managedByMe !== undefined) {
    next.managedByMe = patch.managedByMe;
  }
  if (patch.status !== undefined) {
    next.status = patch.status;
    next.closedOn = null;
  }
  if (patch.catalog) {
    const catalog = assertCatalogActive(patch.catalog);
    next.productId = catalog.product.id;
    next.institutionId = catalog.institution.id;
    next.variantId = catalog.variant?.id ?? null;
    next.amountOptional = isRisksProduct(catalog.product.nameHe);
  }
  return next;
}

export function closeAsset(current: { openedOn: string }, closedOn: string, today: string): { status: 'closed'; closedOn: string } {
  assertNotFuture(closedOn, today);
  assertOnOrAfterOpen(closedOn, current.openedOn);
  return { status: 'closed', closedOn };
}

export function sumHoldings(
  assets: readonly { managedByMe: boolean; outsideSystem?: boolean; status: AssetStatus; balanceAgorot: number | null }[],
): HoldingTotals {
  let managedAgorot = 0;
  let externalAgorot = 0;
  let outsideAgorot = 0;
  for (const asset of assets) {
    if (asset.status === 'closed') {
      continue;
    }
    const amount = asset.balanceAgorot ?? 0;
    if (asset.outsideSystem) {
      outsideAgorot += amount;
    } else if (asset.managedByMe) {
      managedAgorot += amount;
    } else {
      externalAgorot += amount;
    }
  }
  return { managedAgorot, externalAgorot, outsideAgorot };
}
