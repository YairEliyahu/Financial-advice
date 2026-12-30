import {
  FOUR_SEASONS_KIND,
  INHERITANCE_REQUIRED,
  appointmentRuleText,
  effectiveTrailingPolicy,
  isAppointmentKind,
  isInheritanceOrigin,
} from '../../../../shared/appointment.js';
import { labels } from '../../../../shared/labels.js';
import { domainErrorText } from '../../app/errorMiddleware.js';
import { DomainError, ProductRowsError } from '../../domain/errors.js';
import type { Db } from '../../db/transaction.js';
import { formatAgorot } from '../commission/money.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { quoteTrailingNetAgorot } from '../dashboard/trailingBook.js';
import * as settingsModel from '../settings/settings.model.js';
import { priceDeal } from '../deals/deals.pricing.js';
import { findProduct } from '../assets/assets.model.js';
import {
  gatheringDeposit,
  saveClientProduct,
  shouldCreateDeal,
  type ProductSaveOptions,
} from './bookImport.service.js';
import type { ProductWrite } from './bookImport.js';

export interface FormProductInput {
  assetId?: string | undefined;
  institutionId: string;
  productId: string;
  policyNumber?: string | null | undefined;
  investmentTrackId?: string | null | undefined;
  balanceAgorot?: number | null | undefined;
  monthlyDepositAgorot?: number | null | undefined;
  oneTimeDepositAgorot?: number | null | undefined;
  joinedOn?: string | null | undefined;
  newGathering?: boolean | undefined;
  powerOfAttorney?: boolean | undefined;
  dealKindId?: string | undefined;
  inheritanceOrigin?: string | null | undefined;
}

export interface ProductPreview {
  trailingLabel: string | null;
  trailingHelp: string;
  missingTrailing: boolean;
  scopeLabel: string | null;
  scopeHelp: string;
  message: string | null;
}

function shekelLabel(agorot: bigint | number | null): string | null {
  if (agorot == null) return null;
  return `₪${formatAgorot(BigInt(agorot))}`;
}

export function formProductMessage(input: {
  assetId?: string;
  productName: string | null;
  balanceAgorot: number | null;
  monthlyAgorot: number | null;
  oneTimeAgorot: number | null;
  newGathering: boolean;
  powerOfAttorney?: boolean;
}): string | null {
  const risks = input.productName?.trim() === 'סיכונים';
  const gathering = input.powerOfAttorney === true ? false : input.newGathering;
  if (!input.assetId && !risks && input.balanceAgorot == null) return 'צריך להזין יתרה צבורה';
  if (shouldCreateDeal(input.assetId, gathering) && (input.oneTimeAgorot ?? 0) <= 0 && (input.monthlyAgorot ?? 0) <= 0) {
    return 'גיוס חדש דורש סכום הפקדה';
  }
  return null;
}

function toWrite(row: FormProductInput, index: number, today: string, productName: string): ProductWrite {
  return {
    row: index + 1,
    status: row.assetId ? 'update' : 'new',
    clientKey: '',
    existingClientId: null,
    institutionId: row.institutionId,
    productId: row.productId,
    productName,
    trackName: null,
    investmentTrackId: row.investmentTrackId ?? null,
    policyNumber: row.policyNumber?.trim() ? row.policyNumber.trim() : null,
    balanceAgorot: row.balanceAgorot ?? null,
    monthlyAgorot: row.monthlyDepositAgorot ?? null,
    oneTimeAgorot: row.oneTimeDepositAgorot ?? null,
    openedOn: row.joinedOn ?? today,
    newRecruitment: row.powerOfAttorney === true ? false : shouldCreateDeal(row.assetId, row.newGathering === true),
    ...(typeof row.powerOfAttorney === 'boolean' ? { powerOfAttorney: row.powerOfAttorney } : {}),
    ...(row.dealKindId ? { dealKindId: row.dealKindId } : {}),
    ...(row.inheritanceOrigin ? { inheritanceOrigin: row.inheritanceOrigin } : {}),
  };
}

async function chosenKind(db: Db, dealKindId: string | undefined) {
  if (!dealKindId) return null;
  const kinds = await settingsModel.listDealKinds(db);
  const kind = kinds.find((item) => item.id === dealKindId);
  if (!kind) throw new DomainError('SETTINGS_NOT_FOUND', 'סוג העסקה לא נמצא');
  return kind;
}

export async function applyFormProducts(db: Db, tenantId: string, clientId: string, rows: readonly FormProductInput[]): Promise<void> {
  const today = jerusalemToday();
  const seen = new Set<string>();
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;
    if (row.assetId) {
      if (seen.has(row.assetId)) {
        throw new ProductRowsError([{ index, message: 'המוצר מופיע פעמיים' }]);
      }
      seen.add(row.assetId);
    }
    try {
      const product = await findProduct(db, row.productId);
      if (!product) throw new DomainError('PRODUCT_NOT_FOUND');
      const kind = await chosenKind(db, row.dealKindId);
      if (kind?.nameHe === FOUR_SEASONS_KIND && !isInheritanceOrigin(row.inheritanceOrigin)) {
        throw new DomainError('INHERITANCE_REQUIRED', INHERITANCE_REQUIRED);
      }
      const issue = formProductMessage({
        ...(row.assetId ? { assetId: row.assetId } : {}),
        productName: product.nameHe,
        balanceAgorot: row.balanceAgorot ?? null,
        monthlyAgorot: row.monthlyDepositAgorot ?? null,
        oneTimeAgorot: row.oneTimeDepositAgorot ?? null,
        newGathering: row.newGathering === true,
        ...(row.powerOfAttorney === true ? { powerOfAttorney: true } : {}),
      });
      if (issue) throw new DomainError('AMOUNT_REQUIRED', issue);
      const write = toWrite(row, index, today, product.nameHe);
      const options: ProductSaveOptions = row.assetId
        ? { assetId: row.assetId, balanceAsOf: today }
        : { balanceAsOf: write.openedOn };
      await saveClientProduct(db, tenantId, clientId, write, today, options);
    } catch (error) {
      if (error instanceof ProductRowsError) throw error;
      throw new ProductRowsError([{ index, message: domainErrorText(error) }]);
    }
  }
}

export async function previewFormProduct(db: Db, input: FormProductInput): Promise<ProductPreview> {
  const today = jerusalemToday();
  const balance = input.balanceAgorot ?? null;
  const kind = await chosenKind(db, input.dealKindId);
  const origin = isInheritanceOrigin(input.inheritanceOrigin) ? input.inheritanceOrigin : null;
  if (kind?.nameHe === FOUR_SEASONS_KIND && origin == null) {
    return {
      trailingLabel: null,
      trailingHelp: INHERITANCE_REQUIRED,
      missingTrailing: false,
      scopeLabel: null,
      scopeHelp: INHERITANCE_REQUIRED,
      message: INHERITANCE_REQUIRED,
    };
  }
  const product = await findProduct(db, input.productId);
  const pensionAppointment = product?.nameHe.trim() === 'פנסיה' && kind != null && isAppointmentKind(kind.nameHe);
  if (pensionAppointment) {
    return {
      trailingLabel: shekelLabel(0),
      trailingHelp: labels.pensionAppointmentNote,
      missingTrailing: false,
      scopeLabel: shekelLabel(0),
      scopeHelp: labels.pensionAppointmentNote,
      message: labels.pensionAppointmentNote,
    };
  }
  const institutions = kind && isAppointmentKind(kind.nameHe) ? await settingsModel.listInstitutions(db) : [];
  const insurer = institutions.find((item) => item.id === input.institutionId)?.manufacturerType === 'INSURANCE';
  const trailingPolicy = kind ? effectiveTrailingPolicy(kind.nameHe, kind.trailingPolicy, origin) : undefined;
  const trailing =
    balance != null && balance > 0
      ? await quoteTrailingNetAgorot(db, {
          productId: input.productId,
          institutionId: input.institutionId,
          balanceAgorot: BigInt(balance),
          ...(input.powerOfAttorney === true ? { powerOfAttorney: true } : {}),
          ...(trailingPolicy ? { trailingPolicy } : {}),
        })
      : balance === 0
        ? 0
        : null;
  const rule = kind && isAppointmentKind(kind.nameHe)
    ? appointmentRuleText({
        kindName: kind.nameHe,
        origin,
        insurer,
      })
    : null;
  const missingTrailing = balance != null && balance > 0 && trailing == null;
  let scopeLabel: string | null = null;
  let scopeHelp: string = labels.baseSalary.scopeHelp;
  let message: string | null = null;
  const gathering = input.powerOfAttorney === true ? false : shouldCreateDeal(input.assetId, input.newGathering === true);
  if (gathering) {
    const openedOn = input.joinedOn ?? today;
    const deposit = gatheringDeposit({
      oneTimeAgorot: input.oneTimeDepositAgorot ?? null,
      monthlyAgorot: input.monthlyDepositAgorot ?? null,
    });
    if (!deposit) {
      message = 'גיוס חדש דורש סכום הפקדה';
    } else {
      try {
        const priced = await priceDeal(db, {
          productId: input.productId,
          manufacturerId: input.institutionId,
          dealDate: openedOn,
          ...deposit,
          ...(input.dealKindId ? { dealKindId: input.dealKindId } : {}),
          ...(origin ? { inheritanceOrigin: origin } : {}),
        });
        const net = priced.quote.figures.scopeNetAgorot;
        scopeLabel = net != null ? shekelLabel(BigInt(net)) : null;
        scopeHelp = priced.quote.explanations.scope ?? labels.baseSalary.scopeHelp;
        if (!priced.quote.ready) message = priced.quote.message;
      } catch (error) {
        message = domainErrorText(error);
      }
    }
  }
  return {
    trailingLabel: trailing == null ? null : shekelLabel(trailing),
    trailingHelp:
      rule ??
      (input.powerOfAttorney === true ? labels.clientProducts.powerOfAttorneyHelp : labels.baseSalary.help),
    missingTrailing,
    scopeLabel,
    scopeHelp,
    message,
  };
}
