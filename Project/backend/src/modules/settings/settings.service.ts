import { annualPaymentOnceValue, labels, phoenixMergedValue, type CommissionKind, type DecisionKey } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { quoteSettings, type SettingsRateRule } from '../commission/settings.resolver.js';
import { formatRatePercent } from '../commission/money.js';
import * as agreementsModel from '../agreements/agreements.model.js';
import { ensureTodayVersion } from '../agreements/agreements.service.js';
import * as settingsModel from './settings.model.js';

const KINDS = new Set<CommissionKind>(['scope', 'ongoing_deposits', 'trailing', 'success_fee']);
const DECISIONS = new Set<DecisionKey>([
  'scope_precedence',
  'success_fee_base',
  'annual_payment_month',
  'phoenix_entity',
  'migdal_entity',
  'clawback_base',
  'pension_ongoing_base',
]);

function decisionValueLabel(key: string, value: string | null): string | null {
  if (key === 'clawback_base') {
    return value === 'agent_net' ? labels.clawbackBase.agent_net : labels.clawbackBase.gross_incl_vat;
  }
  if (key === 'scope_precedence' && value === 'company_wins') return labels.precedenceDecided;
  if (key === 'annual_payment_month' && value === annualPaymentOnceValue) return labels.annualPaymentOnce;
  if (key === 'phoenix_entity' && value === phoenixMergedValue) return labels.phoenixMerged;
  if (key === 'pension_ongoing_base' && value === 'annualized_monthly') return labels.pensionAnnualBase;
  return value;
}

function dayBefore(isoDate: string): string {
  const [yearText, monthText, dayText] = isoDate.split('-');
  const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function manufacturerTypeFor(typeName: string | null): 'INVESTMENT_HOUSE' | 'INSURANCE' | null {
  if (typeName === 'בתי השקעות') {
    return 'INVESTMENT_HOUSE';
  }
  if (typeName === 'חברות ביטוח') {
    return 'INSURANCE';
  }
  return null;
}

async function presentVersion(db: Parameters<typeof settingsModel.findVersion>[0], versionId: string) {
  const version = await settingsModel.findVersion(db, versionId);
  if (!version) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  const rates = await settingsModel.listRates(db, versionId);
  const splits = await settingsModel.listSplits(db, versionId);
  const clawback = await settingsModel.listClawback(db, versionId);
  const clawbackTiers = await settingsModel.listClawbackTiers(db, versionId);
  const decisions = await settingsModel.listDecisions(db, versionId);
  const features = await queryRows<{ clawback_enabled: boolean }>(
    db,
    `SELECT clawback_enabled FROM tenants WHERE id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
  );
  return {
    clawbackEnabled: features[0]?.clawback_enabled ?? false,
    version,
    rates: rates.map((rate) => ({
      ...rate,
      kindLabel: KINDS.has(rate.kind as CommissionKind) ? labels.kind[rate.kind as CommissionKind] : rate.kind,
    })),
    split: splits.find((item) => item.productId == null) ?? null,
    splits,
    clawback,
    clawbackTiers,
    decisions: decisions.map((decision) => ({
      ...decision,
      label: DECISIONS.has(decision.key as DecisionKey) ? labels.decision[decision.key as DecisionKey] : decision.key,
      valueLabel: decisionValueLabel(decision.key, decision.value),
      statusLabel: decision.status === 'decided' ? labels.decisionStatus.decided : labels.decisionStatus.open,
    })),
  };
}

async function requireEditable(db: Parameters<typeof settingsModel.findVersion>[0], versionId: string) {
  const version = await settingsModel.findVersion(db, versionId);
  if (!version) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  if (version.validTo != null || (await settingsModel.versionHasDeals(db, versionId))) {
    throw new DomainError('VERSION_LOCKED');
  }
  return version;
}

export async function listProducts(tenantId: string) {
  return withTenantTransaction(tenantId, async (db) => ({
    products: await settingsModel.listProducts(db),
    variants: await settingsModel.listVariants(db),
  }));
}

export async function createProduct(tenantId: string, nameHe: string) {
  return withTenantTransaction(tenantId, (db) => createProductOn(db, tenantId, nameHe));
}

export function createProductOn(db: Db, tenantId: string, nameHe: string) {
  return settingsModel.insertProduct(db, tenantId, nameHe);
}

export async function updateProduct(tenantId: string, id: string, input: { nameHe?: string; active?: boolean }) {
  const row = await withTenantTransaction(tenantId, (db) => settingsModel.updateProduct(db, id, input));
  if (!row) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  return row;
}

export async function listInstitutions(tenantId: string) {
  return withTenantTransaction(tenantId, async (db) => ({
    institutions: await settingsModel.listInstitutions(db),
    institutionTypes: await settingsModel.listInstitutionTypes(db),
  }));
}

export async function createInstitution(tenantId: string, input: { nameHe: string; institutionTypeId: string | null }) {
  return withTenantTransaction(tenantId, (db) => createInstitutionOn(db, tenantId, input));
}

export async function createInstitutionOn(
  db: Db,
  tenantId: string,
  input: { nameHe: string; institutionTypeId: string | null; manufacturerType?: 'INVESTMENT_HOUSE' | 'INSURANCE' },
) {
  const types = await settingsModel.listInstitutionTypes(db);
  const typeName = types.find((item) => item.id === input.institutionTypeId)?.nameHe ?? null;
  if (input.institutionTypeId && !typeName) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  const id = await settingsModel.insertInstitution(db, tenantId, {
    nameHe: input.nameHe,
    institutionTypeId: input.institutionTypeId,
    manufacturerType: manufacturerTypeFor(typeName) ?? input.manufacturerType ?? null,
  });
  const institutions = await settingsModel.listInstitutions(db);
  const created = institutions.find((item) => item.id === id);
  if (!created) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  return created;
}

export async function updateInstitution(
  tenantId: string,
  id: string,
  input: { nameHe?: string; institutionTypeId?: string | null },
) {
  return withTenantTransaction(tenantId, async (db) => {
    const types = await settingsModel.listInstitutionTypes(db);
    const typeProvided = input.institutionTypeId !== undefined;
    const typeName =
      input.institutionTypeId == null ? null : (types.find((item) => item.id === input.institutionTypeId)?.nameHe ?? null);
    if (input.institutionTypeId && !typeName) {
      throw new DomainError('SETTINGS_NOT_FOUND');
    }
    const updated = await settingsModel.updateInstitution(db, id, {
      nameHe: input.nameHe ?? null,
      institutionTypeId: input.institutionTypeId ?? null,
      manufacturerType: typeProvided ? manufacturerTypeFor(typeName) : null,
      typeProvided,
    });
    if (!updated) {
      throw new DomainError('SETTINGS_NOT_FOUND');
    }
    const institutions = await settingsModel.listInstitutions(db);
    const row = institutions.find((item) => item.id === id);
    if (!row) {
      throw new DomainError('SETTINGS_NOT_FOUND');
    }
    return row;
  });
}

export async function listSources(tenantId: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.listSources(db));
}

export async function createSource(tenantId: string, nameHe: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.insertSource(db, tenantId, nameHe));
}

export async function updateSource(tenantId: string, id: string, nameHe: string) {
  const row = await withTenantTransaction(tenantId, (db) => settingsModel.updateSource(db, id, nameHe));
  if (!row) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  return row;
}

export async function listStatuses(tenantId: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.listStatuses(db));
}

export async function createStatus(tenantId: string, nameHe: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.insertStatus(db, tenantId, nameHe));
}

export async function updateStatus(tenantId: string, id: string, nameHe: string) {
  const row = await withTenantTransaction(tenantId, (db) => settingsModel.updateStatus(db, id, nameHe));
  if (!row) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  return row;
}

export async function listDealKinds(tenantId: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.listDealKinds(db));
}

export async function createDealKind(tenantId: string, input: { nameHe: string; countsAsRaise: boolean }) {
  return withTenantTransaction(tenantId, (db) => settingsModel.insertDealKind(db, tenantId, input));
}

export async function updateDealKind(
  tenantId: string,
  id: string,
  input: { nameHe?: string; countsAsRaise?: boolean },
) {
  const row = await withTenantTransaction(tenantId, (db) => settingsModel.updateDealKind(db, id, input));
  if (!row) {
    throw new DomainError('SETTINGS_NOT_FOUND');
  }
  return row;
}

export async function listInvestmentTracks(tenantId: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.listInvestmentTracks(db));
}

export async function createInvestmentTrack(tenantId: string, nameHe: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.insertInvestmentTrack(db, tenantId, nameHe));
}

export async function renameInvestmentTrack(tenantId: string, id: string, nameHe: string) {
  const row = await withTenantTransaction(tenantId, (db) => settingsModel.updateInvestmentTrack(db, id, nameHe));
  if (!row) throw new DomainError('SETTINGS_NOT_FOUND');
  return row;
}

export async function listVersions(tenantId: string) {
  return withTenantTransaction(tenantId, (db) => settingsModel.listVersions(db));
}

export async function getVersion(tenantId: string, versionId: string) {
  return withTenantTransaction(tenantId, (db) => presentVersion(db, versionId));
}

export async function openVersion(tenantId: string, validFrom: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const current = await agreementsModel.findOpenVersion(db);
    if (!current) {
      throw new DomainError('NO_AGREEMENT');
    }
    if (validFrom <= current.validFrom) {
      throw new DomainError('VERSION_CONFLICT');
    }
    await agreementsModel.closeVersion(db, current.id, dayBefore(validFrom));
    const created = await agreementsModel.insertVersion(db, tenantId, {
      validFrom,
      validTo: null,
      vatRate: current.vatRate,
      hqOverheadRate: current.hqOverheadRate,
      partnerSplitRate: current.partnerSplitRate,
      meetingQuota: current.meetingQuota,
      meetingCost: current.meetingCost,
      vehicleCredit: current.vehicleCredit,
    });
    await agreementsModel.copyRules(db, tenantId, current.id, created.id);
    await settingsModel.copySettingsVersion(db, current.id, created.id);
    return presentVersion(db, created.id);
  });
}

async function rateOnToday(db: Parameters<typeof settingsModel.findRateById>[0], tenantId: string, ruleId: string) {
  const source = await settingsModel.findRateById(db, ruleId);
  if (!source) throw new DomainError('SETTINGS_NOT_FOUND');
  const placed = await ensureTodayVersion(db, tenantId);
  if (source.versionId === placed.version.id) {
    return { versionId: placed.version.id, ruleId: source.id, opened: placed.opened };
  }
  const copied = await settingsModel.findCopiedRate(db, placed.version.id, source);
  if (!copied) throw new DomainError('SETTINGS_NOT_FOUND', 'התעריף לא נמצא בגרסת ההסכם של היום');
  return { versionId: placed.version.id, ruleId: copied.id, opened: placed.opened };
}

export async function replaceRate(tenantId: string, versionId: string, ruleId: string, rateValue: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const placed = await rateOnToday(db, tenantId, ruleId);
    const source = await settingsModel.findRateById(db, placed.ruleId);
    if (!source) throw new DomainError('SETTINGS_NOT_FOUND');
    const updated = await settingsModel.updateRate(db, placed.ruleId, placed.versionId, {
      productId: source.productId,
      variantId: source.variantId,
      institutionTypeId: source.institutionTypeId,
      institutionId: source.institutionId,
      kind: source.kind,
      rateType: source.rateType,
      rateValue,
      capShekels: source.capShekels,
      calculationBase: source.calculationBase,
      paymentFrequency: source.paymentFrequency,
      requiresManualAmount: source.requiresManualAmount,
    });
    if (!updated) throw new DomainError('SETTINGS_NOT_FOUND');
    return presentVersion(db, placed.versionId);
  });
}

export async function saveRate(tenantId: string, ruleId: string | null, input: settingsModel.RateWrite) {
  return withTenantTransaction(tenantId, async (db) => {
    if (input.kind === 'trailing') {
      const products = await settingsModel.listProducts(db);
      const product = products.find((item) => item.id === input.productId);
      if (product?.nameHe === 'מוצר מובנה') {
        throw new DomainError('STRUCTURED_TRAILING', 'למוצר מובנה אין שכר בסיס. עמלת ההיקף מחושבת מעמלת ההנפקה.');
      }
    }
    if (ruleId == null) {
      const placed = await ensureTodayVersion(db, tenantId);
      await settingsModel.insertRate(db, tenantId, placed.version.id, input);
      return presentVersion(db, placed.version.id);
    }
    const placed = await rateOnToday(db, tenantId, ruleId);
    const updated = await settingsModel.updateRate(db, placed.ruleId, placed.versionId, input);
    if (!updated) throw new DomainError('SETTINGS_NOT_FOUND');
    return presentVersion(db, placed.versionId);
  });
}

export async function removeRate(tenantId: string, ruleId: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const placed = await rateOnToday(db, tenantId, ruleId);
    const removed = placed.opened
      ? await settingsModel.deleteCopiedRate(db, placed.ruleId, placed.versionId)
      : await settingsModel.hideRate(db, placed.ruleId, placed.versionId);
    if (!removed) throw new DomainError('SETTINGS_NOT_FOUND');
    return presentVersion(db, placed.versionId);
  });
}

export async function replaceSplit(tenantId: string, versionId: string, rate: string, productId: string | null = null) {
  return withTenantTransaction(tenantId, async (db) => {
    const placed = await ensureTodayVersion(db, tenantId);
    await settingsModel.upsertSplit(db, tenantId, placed.version.id, productId, rate);
    if (productId == null) {
      await db.query(`UPDATE agreement_versions SET partner_split_rate = $2 WHERE id = $1`, [placed.version.id, rate]);
    }
    return presentVersion(db, placed.version.id);
  });
}

export async function replaceClawback(tenantId: string, versionId: string, input: { withinMonths: number; percent: string }) {
  return withTenantTransaction(tenantId, async (db) => {
    const placed = await ensureTodayVersion(db, tenantId);
    const updated = await settingsModel.updateClawback(db, placed.version.id, input);
    if (!updated) {
      throw new DomainError('SETTINGS_NOT_FOUND');
    }
    return presentVersion(db, placed.version.id);
  });
}

export async function saveClawbackTiers(
  tenantId: string,
  tiers: Array<{ fromMonth: number; toMonth: number | null; percent: string; productScope: string; institutionId: string | null }>,
) {
  return withTenantTransaction(tenantId, async (db) => {
    const placed = await ensureTodayVersion(db, tenantId);
    await settingsModel.replaceClawbackTiers(db, tenantId, placed.version.id, tiers);
    return presentVersion(db, placed.version.id);
  });
}

export async function replaceDecision(
  tenantId: string,
  versionId: string,
  input: { key: string; status: 'open' | 'decided'; value: string | null },
) {
  return withTenantTransaction(tenantId, async (db) => {
    const placed = await ensureTodayVersion(db, tenantId);
    const updated = await settingsModel.updateDecision(db, placed.version.id, input);
    if (!updated) {
      throw new DomainError('SETTINGS_NOT_FOUND');
    }
    return presentVersion(db, placed.version.id);
  });
}

export async function quote(
  tenantId: string,
  input: {
    productId: string;
    variantId: string | null;
    institutionId: string;
    kind: CommissionKind;
    dealDate: string;
    baseAgorot: string;
  },
) {
  return withTenantTransaction(tenantId, async (db) => {
    const institutions = await settingsModel.listInstitutions(db);
    const institution = institutions.find((item) => item.id === input.institutionId);
    if (!institution) {
      throw new DomainError('MANUFACTURER_NOT_FOUND');
    }
    const context = await settingsModel.loadQuoteContext(db);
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
    const result = quoteSettings({
      productId: input.productId,
      variantId: input.variantId,
      institutionId: input.institutionId,
      institutionTypeId: institution.institutionTypeId,
      kind: input.kind,
      dealDate: input.dealDate,
      baseAgorot: BigInt(input.baseAgorot),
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
      decisions: context.decisions.flatMap((decision) =>
        DECISIONS.has(decision.key as DecisionKey)
          ? [
              {
                versionId: decision.versionId,
                key: decision.key as DecisionKey,
                status: decision.status === 'decided' ? ('decided' as const) : ('open' as const),
                value: decision.value,
              },
            ]
          : [],
      ),
    });
    if (result.versionId == null) {
      throw new DomainError('NO_AGREEMENT');
    }
    return {
      ...result,
      splitLabel: labels.splitAllProducts,
      trailingLabel: labels.trailingVatOnly,
      precedenceLabel: labels.precedenceDecided,
      sourceLabel: labels.sourceReportingOnly,
      risksLabel: labels.risksNoRules,
      splitPercent: formatRatePercent('0.50'),
    };
  });
}
