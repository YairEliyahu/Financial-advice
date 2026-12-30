import {
  APPOINTMENT_KIND,
  FOUR_SEASONS_KIND,
  INHERITANCE_REQUIRED,
  appointmentRuleText,
  effectiveTrailingPolicy,
  isAppointmentKind,
  isInheritanceOrigin,
} from '../../../../shared/appointment.js';
import { DomainError } from '../../domain/errors.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { dashboardMemoActive } from '../dashboard/dashboard.memo.js';
import { loadQuoteBundle } from '../dashboard/dashboard.quote.js';
import { isProductType, type CalculationBase, type ProductType } from '../commission/catalog.js';
import { agorotToNumeric, jsonMoneyToAgorot, shekelsToAgorot } from '../commission/money.js';
import type { CommissionKind, DecisionKey } from '../../../../shared/labels.js';
import type { SettingsRateRule } from '../commission/settings.resolver.js';
import * as settingsModel from '../settings/settings.model.js';
import {
  buildDealQuote,
  snapshotFrom,
  type CalculationSnapshot,
  type DealDeposit,
  type DealQuote,
  type DepositKind,
} from './deals.quote.js';

const DEFAULT_LEGACY: Record<string, ProductType> = {
  'גמל והשתלמות': 'STUDY_FUND',
  'קופת גמל': 'STUDY_FUND',
  'קרן השתלמות': 'STUDY_FUND',
  'גמל להשקעה': 'INVESTMENT_PROVIDENT_ONGOING',
  'חיסכון': 'SAVINGS',
  'סיכונים': 'RISK',
  'פנסיה': 'PENSION_TRANSFER',
  'ניהול תיקים': 'PORTFOLIO_MANAGEMENT',
  'מוצר מובנה': 'STRUCTURED',
};

const VARIANT_LEGACY: Record<string, Record<string, ProductType>> = {
  פנסיה: { 'ניוד צבירה': 'PENSION_TRANSFER', 'הפקדות שוטפות': 'PENSION_ONGOING' },
  חיסכון: { 'הפקדות שוטפות': 'SAVINGS_ONGOING' },
  'גמל להשקעה': { 'הפקדות שוטפות': 'INVESTMENT_PROVIDENT_ONGOING' },
  'ניהול תיקים': { 'קרן גידור בנאמנות': 'HEDGE_TRUST' },
};

export interface PricingInput {
  productId?: string;
  productType?: string;
  variantId?: string | null;
  dealKindId?: string;
  assetId?: string | null;
  manufacturerId: string;
  clientId?: string;
  dealDate: string;
  aumAmount: string | number;
  calculationBaseAmount?: string | number | null;
  manualAmount?: string | number | null;
  depositType?: DepositKind | null;
  oneTimeAmount?: string | number | null;
  monthlyDeposit?: string | number | null;
  issuanceFeePct?: string | number | null;
  inheritanceOrigin?: string | null;
}

export interface PricedDeal {
  quote: DealQuote;
  snapshot: CalculationSnapshot;
  productId: string;
  variantId: string | null;
  dealKindId: string;
  assetId: string | null;
  productType: ProductType;
  aumText: string;
  baseText: string | null;
  manualText: string | null;
  calculationBase: CalculationBase;
  inheritanceOrigin: string | null;
}

function toAgorot(value: string | number): bigint {
  return typeof value === 'number' ? jsonMoneyToAgorot(value) : shekelsToAgorot(value);
}

function optionalAgorot(value: string | number | null | undefined): bigint | null {
  if (value == null || value === '') return null;
  return toAgorot(value);
}

export function depositSelection(input: {
  depositType?: DepositKind | null;
  oneTimeAmount?: string | number | null;
  monthlyDeposit?: string | number | null;
}): DealDeposit | null {
  if (!input.depositType) return null;
  const oneTime = optionalAgorot(input.oneTimeAmount);
  const monthly = optionalAgorot(input.monthlyDeposit);
  if ((input.depositType === 'one_time' || input.depositType === 'both') && (oneTime == null || oneTime <= 0n)) {
    throw new DomainError('DEPOSIT_REQUIRED', 'צריך להזין סכום להפקדה חד-פעמית');
  }
  if ((input.depositType === 'monthly' || input.depositType === 'both') && (monthly == null || monthly <= 0n)) {
    throw new DomainError('DEPOSIT_REQUIRED', 'צריך להזין סכום להפקדה חודשית');
  }
  return {
    type: input.depositType,
    oneTimeAgorot: input.depositType === 'monthly' ? null : oneTime,
    monthlyAgorot: input.depositType === 'one_time' ? null : monthly,
  };
}

function legacyProductType(productName: string, variantName: string | null): ProductType {
  const fromVariant = variantName ? VARIANT_LEGACY[productName]?.[variantName] : undefined;
  const code = fromVariant ?? DEFAULT_LEGACY[productName];
  if (!code || !isProductType(code)) {
    throw new DomainError('PRODUCT_NOT_FOUND');
  }
  return code;
}

function legacyBase(value: DealQuote['calculationBase']): CalculationBase {
  if (value === 'annual_deposits') return 'ANNUAL_DEPOSITS';
  if (value === 'premium') return 'PREMIUM';
  if (value === 'deposit') return 'DEPOSIT';
  return 'AUM';
}

export async function priceDeal(db: Db, input: PricingInput): Promise<PricedDeal> {
  const bundled = dashboardMemoActive() ? await loadQuoteBundle(db) : null;
  const products = bundled ? bundled.products : await settingsModel.listProducts(db);
  const variants = bundled ? bundled.variants : await settingsModel.listVariants(db);
  const institutions = bundled ? bundled.institutions : await settingsModel.listInstitutions(db);
  const kinds = bundled ? bundled.kinds : await settingsModel.listDealKinds(db);
  const context = bundled ? bundled.context : await settingsModel.loadQuoteContext(db);
  const legacyCodes = bundled
    ? bundled.legacyCodes
    : await queryRows<{ product_id: string; legacy_code: string }>(
        db,
        `SELECT product_id, legacy_code FROM product_legacy_codes
         WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
      );

  let product = input.productId ? products.find((item) => item.id === input.productId) : undefined;
  let variant = input.variantId ? variants.find((item) => item.id === input.variantId) : null;
  if (!product && input.productType) {
    const code = legacyCodes.find((item) => item.legacy_code === input.productType);
    product = products.find((item) => item.id === code?.product_id);
    if (!variant && code) {
      const variantName = Object.values(VARIANT_LEGACY)
        .flatMap((entry) => Object.entries(entry))
        .find(([, legacy]) => legacy === input.productType)?.[0];
      if (variantName) {
        variant = variants.find((item) => item.productId === product?.id && item.nameHe === variantName) ?? null;
      }
    }
  }
  if (!product || !product.active) {
    throw new DomainError(product ? 'PRODUCT_INACTIVE' : 'PRODUCT_NOT_FOUND');
  }
  if (variant && variant.productId !== product.id) {
    throw new DomainError('VARIANT_MISMATCH');
  }
  const institution = institutions.find((item) => item.id === input.manufacturerId);
  if (!institution) {
    throw new DomainError('MANUFACTURER_NOT_FOUND');
  }
  const kind =
    (input.dealKindId ? kinds.find((item) => item.id === input.dealKindId) : undefined) ??
    kinds.find((item) => item.nameHe === 'כסף חדש') ??
    kinds[0];
  if (!kind) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  if (input.assetId && input.clientId) {
    const assets = await queryRows<{
      id: string;
      product_id: string;
      institution_id: string;
      variant_id: string | null;
      status: string;
      outside_system: boolean;
    }>(
      db,
      `SELECT a.id, a.product_id, a.institution_id, a.variant_id, a.status, m.outside_system
       FROM client_assets a
       JOIN manufacturers m ON m.id = a.institution_id
       WHERE a.id = $1 AND a.client_id = $2`,
      [input.assetId, input.clientId],
    );
    const asset = assets[0];
    if (!asset) throw new DomainError('ASSET_NOT_FOUND');
    if (asset.outside_system) throw new DomainError('OUTSIDE_ASSET');
    if (asset.status !== 'active') throw new DomainError('ASSET_CLOSED');
    if (asset.product_id !== product.id || asset.institution_id !== institution.id) {
      throw new DomainError('ASSET_MISMATCH');
    }
    if (asset.variant_id && input.variantId && asset.variant_id !== input.variantId) {
      throw new DomainError('ASSET_MISMATCH');
    }
  }

  const rules: SettingsRateRule[] = context.rates.map((rate) => ({
    id: rate.id,
    versionId: rate.versionId,
    productId: rate.productId,
    variantId: rate.variantId,
    institutionTypeId: rate.institutionTypeId,
    institutionId: rate.institutionId,
    kind: rate.kind as CommissionKind,
    rateType: rate.rateType as SettingsRateRule['rateType'],
    rateValue: rate.rateValue,
    capShekels: rate.capShekels,
    calculationBase: rate.calculationBase as SettingsRateRule['calculationBase'],
    paymentFrequency: rate.paymentFrequency as SettingsRateRule['paymentFrequency'],
    isException: rate.isException,
    requiresManualAmount: rate.requiresManualAmount,
    pendingConfirmation: rate.pendingConfirmation,
    trailingPartnerSplit: rate.trailingPartnerSplit === true,
  }));
  const decisions = context.decisions.flatMap((decision) => {
    const key = decision.key as DecisionKey;
    if (
      key !== 'scope_precedence' &&
      key !== 'success_fee_base' &&
      key !== 'annual_payment_month' &&
      key !== 'phoenix_entity' &&
      key !== 'migdal_entity' &&
      key !== 'clawback_base' &&
      key !== 'pension_ongoing_base'
    ) {
      return [];
    }
    return [
      {
        versionId: decision.versionId,
        key,
        status: decision.status === 'decided' ? ('decided' as const) : ('open' as const),
        value: decision.value,
      },
    ];
  });

  if (product.nameHe === 'מוצר מובנה') {
    const bank =
      institution.outsideSystem ||
      (institution.institutionTypeName ?? '').includes('בנק') ||
      institution.nameHe.includes('בנק');
    if (!bank) {
      throw new DomainError('STRUCTURED_BANK', 'מוצר מובנה מנוהל בבנק. בחרו מוסד בנקאי.');
    }
  }

  const origin = kind.nameHe === FOUR_SEASONS_KIND
    ? isInheritanceOrigin(input.inheritanceOrigin)
      ? input.inheritanceOrigin
      : null
    : null;
  if (kind.nameHe === FOUR_SEASONS_KIND && origin == null) {
    throw new DomainError('INHERITANCE_REQUIRED', INHERITANCE_REQUIRED);
  }
  const trailingPolicy = effectiveTrailingPolicy(kind.nameHe, kind.trailingPolicy, origin);
  const insurer = institution.manufacturerType === 'INSURANCE';
  const appointmentNote = isAppointmentKind(kind.nameHe)
    ? appointmentRuleText({
        kindName: kind.nameHe === APPOINTMENT_KIND ? APPOINTMENT_KIND : kind.nameHe,
        origin,
        insurer,
        productNameHe: product.nameHe,
      })
    : null;

  const deposit = depositSelection(input);
  const monthlyVariant = variants.find((item) => item.productId === product.id && item.nameHe === 'הפקדות שוטפות') ?? null;
  const aum = deposit ? (deposit.oneTimeAgorot ?? 0n) : toAgorot(input.aumAmount);
  const annualFromMonthly = deposit?.monthlyAgorot != null ? deposit.monthlyAgorot * 12n : null;
  const snapshotFee = input.issuanceFeePct == null || input.issuanceFeePct === '' ? null : String(input.issuanceFeePct).trim();
  const quote = buildDealQuote({
    productId: product.id,
    productName: product.nameHe,
    variantId: variant?.id ?? null,
    institutionId: institution.id,
    institutionTypeId: institution.institutionTypeId,
    dealDate: input.dealDate,
    aumAgorot: aum,
    separateBaseAgorot: annualFromMonthly ?? optionalAgorot(input.calculationBaseAmount),
    manualGrossAgorot: optionalAgorot(input.manualAmount),
    deposit,
    monthlyVariantId: monthlyVariant?.id ?? null,
    countsAsRaise: kind.countsAsRaise,
    dealKindId: kind.id,
    commissionPolicy: {
      paysScope: kind.paysScope,
      trailingPolicy,
      manufacturerType:
        institution.manufacturerType === 'INVESTMENT_HOUSE' || institution.manufacturerType === 'INSURANCE'
          ? institution.manufacturerType
          : null,
      note: appointmentNote,
      clawbackApplies: kind.clawbackApplies,
      inheritanceOrigin: origin,
    },
    versions: context.versions.map((version) => ({
      id: version.id,
      validFrom: version.validFrom,
      validTo: version.validTo,
      vatRate: version.vatRate,
      hqOverheadRate: version.hqOverheadRate,
    })),
    rules,
    splits: context.splits.map((split) => ({
      versionId: split.versionId,
      productId: split.productId,
      rate: split.rate,
    })),
    decisions,
    ...(input.issuanceFeePct != null && input.issuanceFeePct !== '' ? { issuanceFeePct: input.issuanceFeePct } : {}),
  });
  if (quote.versionId == null) {
    throw new DomainError('NO_AGREEMENT');
  }
  const chosen = context.versions.find((version) => version.id === quote.versionId);
  const specificSplit = context.splits.find((split) => split.versionId === quote.versionId && split.productId === product.id);
  const generalSplit = context.splits.find((split) => split.versionId === quote.versionId && split.productId == null);
  const snapshot = snapshotFrom(quote, product.id, variant?.id ?? null, chosen?.validFrom ?? null, chosen
    ? {
        vatRate: chosen.vatRate,
        hqOverheadRate: chosen.hqOverheadRate,
        partnerSplitRate: specificSplit?.rate ?? generalSplit?.rate ?? '0.50',
      }
    : null);
  if (product.nameHe === 'מוצר מובנה') snapshot.issuanceFeePct = snapshotFee;
  return {
    quote,
    snapshot,
    productId: product.id,
    variantId: variant?.id ?? null,
    dealKindId: kind.id,
    assetId: input.assetId ?? null,
    productType: legacyProductType(product.nameHe, variant?.nameHe ?? null),
    aumText: agorotToNumeric(aum),
    baseText:
      annualFromMonthly != null
        ? agorotToNumeric(annualFromMonthly)
        : input.calculationBaseAmount == null || input.calculationBaseAmount === ''
          ? null
          : agorotToNumeric(toAgorot(input.calculationBaseAmount)),
    manualText: input.manualAmount == null || input.manualAmount === '' ? null : agorotToNumeric(toAgorot(input.manualAmount)),
    calculationBase: legacyBase(quote.calculationBase),
    inheritanceOrigin: origin,
  };
}
