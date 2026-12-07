import { DomainError } from '../../domain/errors.js';
import { withTenantTransaction } from '../../db/transaction.js';
import { describeCommissionRule, ruleLabels } from '../commission/commission.service.js';
import type { CommissionRuleRecord } from '../commission/rule.types.js';
import * as agreementsModel from './agreements.model.js';
import * as manufacturersModel from '../manufacturers/manufacturers.model.js';
import { copySettingsVersion, upsertSplit } from '../settings/settings.model.js';
import { jerusalemToday } from '../dashboard/dates.js';

export interface AgreementRuleView {
  id: string;
  productType: CommissionRuleRecord['productType'];
  productLabel: string;
  manufacturerType: CommissionRuleRecord['manufacturerType'];
  manufacturerTypeLabel: string;
  manufacturerId: string | null;
  manufacturerName: string | null;
  summary: string;
  requiresManualAmount: boolean;
  entersAum: boolean;
  calculationBase: CommissionRuleRecord['calculationBase'];
}

function dayBefore(isoDate: string): string {
  const [yearText, monthText, dayText] = isoDate.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

async function presentRules(db: Parameters<typeof manufacturersModel.listManufacturers>[0], rules: CommissionRuleRecord[]) {
  const manufacturers = await manufacturersModel.listManufacturers(db);
  return rules.map((rule) => {
    const labels = ruleLabels(rule);
    const manufacturer = manufacturers.find((item) => item.id === rule.manufacturerId);
    const view: AgreementRuleView = {
      id: rule.id,
      productType: rule.productType,
      productLabel: labels.productLabel,
      manufacturerType: rule.manufacturerType,
      manufacturerTypeLabel: labels.manufacturerTypeLabel,
      manufacturerId: rule.manufacturerId,
      manufacturerName: manufacturer?.nameHe ?? null,
      summary: describeCommissionRule(rule),
      requiresManualAmount: rule.requiresManualAmount,
      entersAum: rule.entersAum,
      calculationBase: rule.calculationBase,
    };
    return view;
  });
}

export async function currentAgreement(tenantId: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const version = await agreementsModel.findVersionForDate(db, jerusalemToday());
    if (!version) {
      throw new DomainError('NO_AGREEMENT');
    }
    const rules = await agreementsModel.listRules(db, version.id);
    const targets = await agreementsModel.getTargets(db);
    return {
      version,
      targets,
      rules: await presentRules(db, rules),
    };
  });
}

export async function updateTargets(
  tenantId: string,
  targets: agreementsModel.TenantTargets,
): Promise<agreementsModel.TenantTargets> {
  return withTenantTransaction(tenantId, (db) => agreementsModel.updateTargets(db, targets));
}

export async function ensureTodayVersion(db: Parameters<typeof agreementsModel.findOpenVersion>[0], tenantId: string) {
  const current = await agreementsModel.findOpenVersion(db);
  if (!current) {
    throw new DomainError('NO_AGREEMENT');
  }
  const today = jerusalemToday();
  if (current.validFrom === today) {
    return { version: current, opened: false };
  }
  if (current.validFrom > today) {
    throw new DomainError('VERSION_CONFLICT');
  }
  await agreementsModel.closeVersion(db, current.id, dayBefore(today));
  const created = await agreementsModel.insertVersion(db, tenantId, {
    validFrom: today,
    validTo: null,
    vatRate: current.vatRate,
    hqOverheadRate: current.hqOverheadRate,
    partnerSplitRate: current.partnerSplitRate,
    meetingQuota: current.meetingQuota,
    meetingCost: current.meetingCost,
    vehicleCredit: current.vehicleCredit,
  });
  await agreementsModel.copyRules(db, tenantId, current.id, created.id);
  await copySettingsVersion(db, current.id, created.id);
  return { version: created, opened: true };
}

export async function saveCurrentTerms(
  tenantId: string,
  input: {
    vatRate: number;
    hqOverheadRate: number;
    partnerSplitRate: number;
    meetingQuota: number;
    meetingCost: number;
    vehicleCredit: number;
  },
) {
  return withTenantTransaction(tenantId, async (db) => {
    const { version } = await ensureTodayVersion(db, tenantId);
    await db.query(
      `UPDATE agreement_versions
       SET vat_rate = $2, hq_overhead_rate = $3, partner_split_rate = $4,
           meeting_quota = $5, meeting_cost = $6, vehicle_credit = $7
       WHERE id = $1`,
      [version.id, input.vatRate, input.hqOverheadRate, input.partnerSplitRate, input.meetingQuota, input.meetingCost, input.vehicleCredit],
    );
    await upsertSplit(db, tenantId, version.id, null, input.partnerSplitRate.toString());
    const saved = await agreementsModel.findOpenVersion(db);
    if (!saved) throw new DomainError('NO_AGREEMENT');
    return saved;
  });
}

export async function openNewVersion(
  tenantId: string,
  input: {
    validFrom: string;
    vatRate: number;
    hqOverheadRate: number;
    partnerSplitRate: number;
    meetingQuota: number;
    meetingCost: number;
    vehicleCredit: number;
  },
) {
  return withTenantTransaction(tenantId, async (db) => {
    const current = await agreementsModel.findOpenVersion(db);
    if (!current) {
      throw new DomainError('NO_AGREEMENT');
    }
    if (input.validFrom <= current.validFrom) {
      throw new DomainError('VERSION_CONFLICT');
    }
    await agreementsModel.closeVersion(db, current.id, dayBefore(input.validFrom));
    const created = await agreementsModel.insertVersion(db, tenantId, { ...input, validTo: null });
    await agreementsModel.copyRules(db, tenantId, current.id, created.id);
    await copySettingsVersion(db, current.id, created.id);
    const rules = await agreementsModel.listRules(db, created.id);
    return {
      version: created,
      rules: await presentRules(db, rules),
    };
  });
}
