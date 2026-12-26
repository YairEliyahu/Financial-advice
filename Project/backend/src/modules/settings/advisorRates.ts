import { fromCanonicalAnnualGross, toCanonicalAnnualGross } from '../../../../shared/rateBasis.js';
import { labels } from '../../../../shared/labels.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { DomainError } from '../../domain/errors.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { formatRatePercent } from '../commission/money.js';
import * as agreementsModel from '../agreements/agreements.model.js';
import { productScopeForName } from '../clawback/clawback.rules.js';
import { copySettingsVersion } from './settings.model.js';

export const PILOT_TENANT_ID = '11111111-1111-4111-8111-111111111111';

export const COMBINED_GEMEL_STUDY = 'גמל והשתלמות';
export const INVESTMENT_GEMEL = 'גמל להשקעה';
export const SPLIT_GEMEL_STUDY = ['קופת גמל', 'קרן השתלמות'] as const;

const VAT = '0.18';
const HQ = '0.10';

export interface RateLine {
  id: string;
  productName: string;
  variantName: string | null;
  institutionName: string | null;
  typeName: string | null;
  kind: string;
  rateType: string;
  rateValue: string | null;
  calculationBase: string | null;
  requiresManual: boolean;
}

export interface RateChange {
  rule: string;
  before: string;
  after: string;
}

export interface InstitutionTypeChange {
  institution: string;
  before: string;
  after: string;
}

export interface AdvisorRateReport {
  openVersionId: string | null;
  openVersionStart: string | null;
  newVersion: boolean;
  dealsOnCurrentVersion: number;
  hqBefore: string | null;
  hqAfter: string | null;
  untypedInstitutions: string[];
  institutionTypes: InstitutionTypeChange[];
  rules: RateChange[];
  splitGemelStudy: SplitGemelStudyReport;
}

export interface SplitGemelStudyReport {
  /** New types that are not in the catalog yet (migration 026 not applied); nothing is copied for them. */
  missingProducts: string[];
  rateRules: number;
  partnerSplits: number;
  clawbackTiers: number;
}

interface OpenVersion {
  id: string;
  validFrom: string;
  vat: string;
  hq: string;
  partner: string;
  meetingQuota: number;
  meetingCost: string;
  vehicleCredit: string;
}

function canonical(points: string): string {
  return toCanonicalAnnualGross({
    percentPoints: points,
    period: 'monthly',
    basis: 'net',
    vatRate: VAT,
    hqRate: HQ,
  });
}

function dayBefore(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) - 1));
  return date.toISOString().slice(0, 10);
}

function tenantSql(): string {
  return `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;
}

const RATE_SQL = `
  SELECT r.id::text AS id,
         p.name_he AS product_name,
         v.name_he AS variant_name,
         m.name_he AS institution_name,
         t.name_he AS type_name,
         r.kind,
         r.rate_type,
         r.rate_value::text AS rate_value,
         r.calculation_base,
         r.requires_manual_amount
  FROM rate_rules r
  JOIN products p ON p.id = r.product_id AND p.tenant_id = r.tenant_id
  LEFT JOIN product_variants v ON v.id = r.variant_id AND v.tenant_id = r.tenant_id
  LEFT JOIN manufacturers m ON m.id = r.institution_id AND m.tenant_id = r.tenant_id
  LEFT JOIN institution_types t ON t.id = r.institution_type_id AND t.tenant_id = r.tenant_id
  WHERE r.agreement_version_id = $1
    AND r.tenant_id = ${tenantSql()}
    AND r.active
  ORDER BY p.name_he, r.kind, v.name_he NULLS FIRST, m.name_he NULLS FIRST
`;

function mapLine(row: {
  id: string;
  product_name: string;
  variant_name: string | null;
  institution_name: string | null;
  type_name: string | null;
  kind: string;
  rate_type: string;
  rate_value: string | null;
  calculation_base: string | null;
  requires_manual_amount: boolean;
}): RateLine {
  return {
    id: row.id,
    productName: row.product_name,
    variantName: row.variant_name,
    institutionName: row.institution_name,
    typeName: row.type_name,
    kind: row.kind,
    rateType: row.rate_type,
    rateValue: row.rate_value,
    calculationBase: row.calculation_base,
    requiresManual: row.requires_manual_amount,
  };
}

async function readRates(db: Db, versionId: string): Promise<RateLine[]> {
  const rows = await queryRows<{
    id: string;
    product_name: string;
    variant_name: string | null;
    institution_name: string | null;
    type_name: string | null;
    kind: string;
    rate_type: string;
    rate_value: string | null;
    calculation_base: string | null;
    requires_manual_amount: boolean;
  }>(db, RATE_SQL, [versionId]);
  return rows.map(mapLine);
}

function lineKey(line: RateLine): string {
  return [line.productName, line.variantName ?? '', line.institutionName ?? '', line.typeName ?? '', line.kind].join('|');
}

function kindLabel(kind: string): string {
  const known = labels.kind[kind as keyof typeof labels.kind];
  return typeof known === 'string' ? known : kind;
}

function ruleLabel(line: RateLine): string {
  const kind = kindLabel(line.kind);
  const parts = [line.productName, line.variantName, line.institutionName, line.typeName].filter(
    (part): part is string => part != null && part !== '',
  );
  if (kind !== line.variantName) parts.push(kind);
  return parts.join(' · ');
}

const BASE_LABEL: Record<string, string> = {
  aum: 'צבירה',
  annual_deposits: 'הפקדות שנתיות',
  deposit: 'הפקדה',
  premium: 'פרמיה',
};

function shownRate(line: RateLine | undefined, vat: string, hq: string, other: RateLine | undefined): string {
  if (!line) return '—';
  const rate = humanRate(line, vat, hq);
  if (!other) return rate;
  const notes: string[] = [];
  if (line.calculationBase !== other.calculationBase && line.calculationBase) {
    notes.push(BASE_LABEL[line.calculationBase] ?? line.calculationBase);
  }
  if (line.requiresManual !== other.requiresManual && line.requiresManual) notes.push('סכום ידני');
  return notes.length > 0 ? `${rate} · ${notes.join(', ')}` : rate;
}

function shekelAmount(value: string): string {
  const numeric = Number(value);
  const formatted = Number.isFinite(numeric)
    ? numeric.toLocaleString('he-IL', { maximumFractionDigits: 2 })
    : value;
  return `₪${formatted}`;
}

export function humanRate(line: Pick<RateLine, 'kind' | 'rateType' | 'rateValue'>, vat: string, hq: string): string {
  if (line.rateType === 'none' || line.rateValue == null || line.rateValue === '') return 'ללא תעריף';
  if (line.kind === 'trailing' && line.rateType === 'percent') {
    const points = fromCanonicalAnnualGross({
      canonical: line.rateValue,
      period: 'monthly',
      basis: 'net',
      vatRate: vat,
      hqRate: hq,
    });
    return `${points}% חודשי נטו`;
  }
  if (line.rateType === 'per_million') return `${shekelAmount(line.rateValue)} למיליון`;
  if (line.rateType === 'percent') return formatRatePercent(line.rateValue);
  if (line.rateType === 'fixed') return shekelAmount(line.rateValue);
  return line.rateValue;
}

function rateChanges(before: RateLine[], after: RateLine[], vat: string, hqBefore: string, hqAfter: string): RateChange[] {
  const beforeByKey = new Map(before.map((line) => [lineKey(line), line]));
  const afterByKey = new Map(after.map((line) => [lineKey(line), line]));
  const keys = new Set([...beforeByKey.keys(), ...afterByKey.keys()]);
  const changes: RateChange[] = [];
  for (const key of keys) {
    const previous = beforeByKey.get(key);
    const next = afterByKey.get(key);
    const line = next ?? previous;
    if (!line) continue;
    changes.push({
      rule: ruleLabel(line),
      before: shownRate(previous, vat, hqBefore, next),
      after: shownRate(next, vat, hqAfter, previous),
    });
  }
  changes.sort((left, right) => left.rule.localeCompare(right.rule, 'he'));
  return changes;
}

async function currentTenantId(db: Db): Promise<string> {
  const rows = await queryRows<{ id: string | null }>(
    db,
    `SELECT NULLIF(current_setting('app.tenant_id', true), '') AS id`,
  );
  const tenantId = rows[0]?.id;
  if (!tenantId) throw new Error('TENANT_REQUIRED');
  return tenantId;
}

async function openVersion(db: Db): Promise<OpenVersion | null> {
  const rows = await queryRows<{
    id: string;
    valid_from: string;
    vat: string;
    hq: string;
    partner: string;
    meeting_quota: number;
    meeting_cost: string;
    vehicle_credit: string;
  }>(
    db,
    `SELECT id::text,
            valid_from::text AS valid_from,
            vat_rate::text AS vat,
            hq_overhead_rate::text AS hq,
            partner_split_rate::text AS partner,
            meeting_quota,
            meeting_cost::text AS meeting_cost,
            vehicle_credit::text AS vehicle_credit
     FROM agreement_versions
     WHERE valid_to IS NULL
       AND tenant_id = ${tenantSql()}
     ORDER BY valid_from DESC
     LIMIT 1`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    validFrom: row.valid_from.slice(0, 10),
    vat: row.vat,
    hq: row.hq,
    partner: row.partner,
    meetingQuota: Number(row.meeting_quota),
    meetingCost: row.meeting_cost,
    vehicleCredit: row.vehicle_credit,
  };
}

async function dealsOnVersion(db: Db, versionId: string): Promise<number> {
  const rows = await queryRows<{ count: number }>(
    db,
    `SELECT count(*)::int AS count
     FROM deals
     WHERE agreement_version_id = $1
       AND tenant_id = ${tenantSql()}`,
    [versionId],
  );
  return Number(rows[0]?.count ?? 0);
}

async function writeRates(db: Db, versionId: string, savings: string, gemel: string): Promise<void> {
  const tenant = tenantSql();
  await db.query(
    `UPDATE agreement_versions
     SET hq_overhead_rate = $2
     WHERE id = $1
       AND tenant_id = ${tenant}
       AND hq_overhead_rate IS DISTINCT FROM $2::numeric`,
    [versionId, HQ],
  );

  await db.query(
    `UPDATE rate_rules r
     SET rate_value = seed.rate_value::numeric, rate_type = 'percent', calculation_base = 'aum',
         requires_manual_amount = false, payment_frequency = 'monthly'
     FROM products p
     JOIN (VALUES
       ('חיסכון', $2::numeric),
       ('גמל והשתלמות', $3::numeric),
       ('גמל', $3::numeric),
       ('השתלמות', $3::numeric),
       ('קופת גמל', $3::numeric),
       ('קרן השתלמות', $3::numeric),
       ('גמל להשקעה', $3::numeric)
     ) AS seed(name_he, rate_value) ON p.name_he = seed.name_he
     WHERE r.agreement_version_id = $1
       AND r.tenant_id = ${tenant}
       AND p.tenant_id = r.tenant_id
       AND r.product_id = p.id
       AND r.kind = 'trailing'
       AND r.active
       AND r.institution_id IS NULL
       AND r.institution_type_id IS NULL
       AND (
         r.rate_value IS DISTINCT FROM seed.rate_value
         OR r.rate_type IS DISTINCT FROM 'percent'
         OR r.calculation_base IS DISTINCT FROM 'aum'
         OR r.requires_manual_amount
         OR r.payment_frequency IS DISTINCT FROM 'monthly'
       )`,
    [versionId, savings, gemel],
  );

  await db.query(
    `INSERT INTO rate_rules (
       tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
       kind, rate_type, rate_value, calculation_base, payment_frequency
     )
     SELECT p.tenant_id, $1, p.id, NULL, NULL, NULL, 'trailing', 'percent', seed.rate_value, 'aum', 'monthly'
     FROM products p
     JOIN (VALUES
       ('חיסכון', $2::numeric),
       ('גמל והשתלמות', $3::numeric),
       ('גמל', $3::numeric),
       ('השתלמות', $3::numeric),
       ('קופת גמל', $3::numeric),
       ('קרן השתלמות', $3::numeric),
       ('גמל להשקעה', $3::numeric)
     ) AS seed(name_he, rate_value) ON p.name_he = seed.name_he
     WHERE p.tenant_id = ${tenant}
       AND NOT EXISTS (
         SELECT 1 FROM rate_rules existing
         WHERE existing.agreement_version_id = $1
           AND existing.tenant_id = p.tenant_id
           AND existing.product_id = p.id
           AND existing.kind = 'trailing'
           AND existing.variant_id IS NULL
           AND existing.institution_id IS NULL
           AND existing.institution_type_id IS NULL
       )`,
    [versionId, savings, gemel],
  );

  await db.query(
    `UPDATE rate_rules r
     SET rate_type = 'per_million', rate_value = 0, requires_manual_amount = false, calculation_base = 'aum'
     FROM products p
     JOIN product_variants v ON v.product_id = p.id AND v.tenant_id = p.tenant_id AND v.name_he = 'ניוד צבירה'
     JOIN manufacturers m ON m.tenant_id = p.tenant_id AND m.name_he IN ('כלל', 'הפניקס')
     WHERE r.agreement_version_id = $1
       AND r.tenant_id = ${tenant}
       AND p.tenant_id = r.tenant_id
       AND r.product_id = p.id
       AND r.institution_id = m.id
       AND p.name_he = 'פנסיה'
       AND r.variant_id = v.id
       AND r.kind = 'scope'
       AND (
         r.rate_type IS DISTINCT FROM 'per_million'
         OR r.rate_value IS DISTINCT FROM 0
         OR r.requires_manual_amount
         OR r.calculation_base IS DISTINCT FROM 'aum'
       )`,
    [versionId],
  );

  await db.query(
    `UPDATE rate_rules r
     SET rate_value = seed.rate_value::numeric, rate_type = 'percent', calculation_base = 'deposit',
         payment_frequency = 'one_time', requires_manual_amount = false
     FROM products p
     JOIN product_variants v ON v.product_id = p.id AND v.tenant_id = p.tenant_id
     JOIN institution_types t ON t.tenant_id = p.tenant_id
     JOIN (VALUES
       ('הפקדות שוטפות', 'בתי השקעות', 0.07),
       ('הפקדות שוטפות', 'חברות ביטוח', 0.10),
       ('קרן פנסיה מקיפה', 'בתי השקעות', 0.07),
       ('קרן פנסיה מקיפה', 'חברות ביטוח', 0.10),
       ('קרן פנסיה משלימה', 'בתי השקעות', 0.07),
       ('קרן פנסיה משלימה', 'חברות ביטוח', 0.10)
     ) AS seed(variant_name, type_name, rate_value)
       ON v.name_he = seed.variant_name AND t.name_he = seed.type_name
     WHERE r.agreement_version_id = $1
       AND r.tenant_id = ${tenant}
       AND p.tenant_id = r.tenant_id
       AND r.institution_type_id = t.id
       AND r.product_id = p.id
       AND p.name_he = 'פנסיה'
       AND r.variant_id = v.id
       AND r.kind = 'ongoing_deposits'
       AND r.institution_id IS NULL
       AND (
         r.rate_value IS DISTINCT FROM seed.rate_value::numeric
         OR r.rate_type IS DISTINCT FROM 'percent'
         OR r.calculation_base IS DISTINCT FROM 'deposit'
         OR r.payment_frequency IS DISTINCT FROM 'one_time'
         OR r.requires_manual_amount
       )`,
    [versionId],
  );

  await db.query(
    `INSERT INTO rate_rules (
       tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
       kind, rate_type, rate_value, calculation_base, payment_frequency
     )
     SELECT p.tenant_id, $1, p.id, v.id, t.id, NULL,
       'ongoing_deposits', 'percent', seed.rate_value::numeric, 'deposit', 'one_time'
     FROM products p
     JOIN product_variants v ON v.product_id = p.id AND v.tenant_id = p.tenant_id
     JOIN institution_types t ON t.tenant_id = p.tenant_id
     JOIN (VALUES
       ('הפקדות שוטפות', 'בתי השקעות', 0.07),
       ('הפקדות שוטפות', 'חברות ביטוח', 0.10),
       ('קרן פנסיה מקיפה', 'בתי השקעות', 0.07),
       ('קרן פנסיה מקיפה', 'חברות ביטוח', 0.10),
       ('קרן פנסיה משלימה', 'בתי השקעות', 0.07),
       ('קרן פנסיה משלימה', 'חברות ביטוח', 0.10)
     ) AS seed(variant_name, type_name, rate_value)
       ON v.name_he = seed.variant_name AND t.name_he = seed.type_name
     WHERE p.tenant_id = ${tenant}
       AND p.name_he = 'פנסיה'
       AND NOT EXISTS (
         SELECT 1 FROM rate_rules existing
         WHERE existing.agreement_version_id = $1
           AND existing.tenant_id = p.tenant_id
           AND existing.product_id = p.id
           AND existing.kind = 'ongoing_deposits'
           AND existing.variant_id = v.id
           AND existing.institution_type_id = t.id
           AND existing.institution_id IS NULL
       )`,
    [versionId],
  );

  await db.query(
    `UPDATE rate_rules r
     SET rate_value = 0
     FROM products p
     WHERE r.agreement_version_id = $1
       AND r.tenant_id = ${tenant}
       AND p.tenant_id = r.tenant_id
       AND r.product_id = p.id
       AND p.name_he = 'פנסיה'
       AND r.kind = 'trailing'
       AND r.rate_value IS DISTINCT FROM 0`,
    [versionId],
  );

  await db.query(
    `INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
     SELECT tenant_id, id, 'pension_ongoing_base', 'decided', 'annualized_monthly'
     FROM agreement_versions
     WHERE id = $1
       AND tenant_id = ${tenant}
     ON CONFLICT (agreement_version_id, decision_key) DO UPDATE
       SET status = EXCLUDED.status, value = EXCLUDED.value
       WHERE rule_decisions.status IS DISTINCT FROM EXCLUDED.status
          OR rule_decisions.value IS DISTINCT FROM EXCLUDED.value`,
    [versionId],
  );
}

const PENSION_BASE_DECIDED = 'הפקדה חודשית × 12';
const UNTYPED_INSTITUTION = 'ללא סוג';

const INSTITUTION_TYPE_ASSIGNMENTS = [
  { name: 'מגדל', typeName: 'חברות ביטוח', manufacturerType: 'INSURANCE' },
  { name: 'איביאי', typeName: 'בתי השקעות', manufacturerType: 'INVESTMENT_HOUSE' },
  { name: 'מגדל שוקי הון', typeName: 'בתי השקעות', manufacturerType: 'INVESTMENT_HOUSE' },
] as const;

async function readAssignedInstitutionTypes(db: Db): Promise<Map<string, string>> {
  const rows = await queryRows<{ name_he: string; type_name: string | null }>(
    db,
    `SELECT m.name_he, t.name_he AS type_name
     FROM manufacturers m
     LEFT JOIN institution_types t ON t.id = m.institution_type_id
     WHERE m.tenant_id = ${tenantSql()}
       AND m.name_he = ANY($1::text[])`,
    [INSTITUTION_TYPE_ASSIGNMENTS.map((row) => row.name)],
  );
  return new Map(rows.map((row) => [row.name_he, row.type_name ?? UNTYPED_INSTITUTION]));
}

async function assignInstitutionTypes(db: Db): Promise<void> {
  await db.query(
    `UPDATE manufacturers AS maker
     SET institution_type_id = institution.id,
         manufacturer_type = seed.manufacturer_type
     FROM institution_types AS institution
     JOIN (VALUES
       ('מגדל', 'חברות ביטוח', 'INSURANCE'),
       ('איביאי', 'בתי השקעות', 'INVESTMENT_HOUSE'),
       ('מגדל שוקי הון', 'בתי השקעות', 'INVESTMENT_HOUSE')
     ) AS seed(name_he, type_name, manufacturer_type) ON institution.name_he = seed.type_name
     WHERE maker.tenant_id = ${tenantSql()}
       AND institution.tenant_id = maker.tenant_id
       AND maker.name_he = seed.name_he
       AND (
         maker.institution_type_id IS DISTINCT FROM institution.id
         OR maker.manufacturer_type IS DISTINCT FROM seed.manufacturer_type
       )`,
  );
}

function institutionTypeChanges(before: Map<string, string>, after: Map<string, string>): InstitutionTypeChange[] {
  return INSTITUTION_TYPE_ASSIGNMENTS.flatMap((row) => {
    const previous = before.get(row.name);
    const next = after.get(row.name);
    if (previous == null && next == null) return [];
    return [{ institution: row.name, before: previous ?? UNTYPED_INSTITUTION, after: next ?? UNTYPED_INSTITUTION }];
  });
}

async function pensionBaseLabel(db: Db, versionId: string): Promise<string> {
  const rows = await queryRows<{ status: string; value: string | null }>(
    db,
    `SELECT status, value
     FROM rule_decisions
     WHERE agreement_version_id = $1
       AND tenant_id = ${tenantSql()}
       AND decision_key = 'pension_ongoing_base'`,
    [versionId],
  );
  const row = rows[0];
  if (row?.status === 'decided' && row.value === 'annualized_monthly') return PENSION_BASE_DECIDED;
  return labels.waiting;
}

/**
 * Gives "קופת גמל" and "קרן השתלמות" every rate row, partner split, and clawback tier that
 * "גמל והשתלמות" has on the version (null = every version, so a deal dated in an older version
 * prices too). Each version gets copies of its own rows only. Adds only what is missing, so a
 * second run changes nothing.
 */
export async function copySplitGemelStudy(db: Db, versionId: string | null): Promise<SplitGemelStudyReport> {
  const tenant = tenantSql();
  const present = await queryRows<{ name_he: string }>(
    db,
    `SELECT name_he FROM products WHERE tenant_id = ${tenant} AND name_he = ANY($1::text[])`,
    [[...SPLIT_GEMEL_STUDY]],
  );
  const targets = SPLIT_GEMEL_STUDY.filter((name) => present.some((row) => row.name_he === name));
  const report: SplitGemelStudyReport = {
    missingProducts: SPLIT_GEMEL_STUDY.filter((name) => !targets.includes(name)),
    rateRules: 0,
    partnerSplits: 0,
    clawbackTiers: 0,
  };
  if (targets.length === 0) return report;

  await db.query(
    `INSERT INTO product_variants (tenant_id, product_id, name_he, active)
     SELECT target.tenant_id, target.id, variant.name_he, variant.active
     FROM products source
     JOIN product_variants variant ON variant.product_id = source.id AND variant.tenant_id = source.tenant_id
     JOIN products target ON target.tenant_id = source.tenant_id AND target.name_he = ANY($2::text[])
     WHERE source.tenant_id = ${tenant}
       AND source.name_he = $1
       AND NOT EXISTS (
         SELECT 1 FROM product_variants existing
         WHERE existing.tenant_id = target.tenant_id
           AND existing.product_id = target.id
           AND existing.name_he = variant.name_he
       )`,
    [COMBINED_GEMEL_STUDY, targets],
  );

  const rules = await db.query(
    `INSERT INTO rate_rules (
       tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
       kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
       is_exception, requires_manual_amount, pending_confirmation, active, trailing_partner_split
     )
     SELECT r.tenant_id, r.agreement_version_id, target.id, target_variant.id, r.institution_type_id, r.institution_id,
            r.kind, r.rate_type, r.rate_value, r.cap_shekels, r.calculation_base, r.payment_frequency,
            r.is_exception, r.requires_manual_amount, r.pending_confirmation, r.active, r.trailing_partner_split
     FROM rate_rules r
     JOIN products source ON source.id = r.product_id AND source.tenant_id = r.tenant_id AND source.name_he = $2
     JOIN products target ON target.tenant_id = r.tenant_id AND target.name_he = ANY($3::text[])
     LEFT JOIN product_variants source_variant ON source_variant.id = r.variant_id
     LEFT JOIN product_variants target_variant
       ON target_variant.tenant_id = r.tenant_id
      AND target_variant.product_id = target.id
      AND target_variant.name_he = source_variant.name_he
     WHERE ($1::uuid IS NULL OR r.agreement_version_id = $1::uuid)
       AND r.tenant_id = ${tenant}
       AND r.active
       AND (r.variant_id IS NULL OR target_variant.id IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1 FROM rate_rules existing
         WHERE existing.agreement_version_id = r.agreement_version_id
           AND existing.product_id = target.id
           AND existing.kind = r.kind
           AND existing.variant_id IS NOT DISTINCT FROM target_variant.id
           AND existing.institution_type_id IS NOT DISTINCT FROM r.institution_type_id
           AND existing.institution_id IS NOT DISTINCT FROM r.institution_id
       )`,
    [versionId, COMBINED_GEMEL_STUDY, targets],
  );
  report.rateRules = rules.rowCount ?? 0;

  const splits = await db.query(
    `INSERT INTO partner_split_rules (tenant_id, agreement_version_id, product_id, rate)
     SELECT s.tenant_id, s.agreement_version_id, target.id, s.rate
     FROM partner_split_rules s
     JOIN products source ON source.id = s.product_id AND source.tenant_id = s.tenant_id AND source.name_he = $2
     JOIN products target ON target.tenant_id = s.tenant_id AND target.name_he = ANY($3::text[])
     WHERE ($1::uuid IS NULL OR s.agreement_version_id = $1::uuid)
       AND s.tenant_id = ${tenant}
       AND NOT EXISTS (
         SELECT 1 FROM partner_split_rules existing
         WHERE existing.agreement_version_id = s.agreement_version_id
           AND existing.product_id = target.id
       )`,
    [versionId, COMBINED_GEMEL_STUDY, targets],
  );
  report.partnerSplits = splits.rowCount ?? 0;

  const sourceScope = productScopeForName(COMBINED_GEMEL_STUDY);
  const targetScopes = [...new Set(targets.map((name) => productScopeForName(name)))].filter(
    (scope): scope is NonNullable<typeof scope> => scope != null && scope !== sourceScope,
  );
  if (sourceScope && targetScopes.length > 0) {
    const tiers = await db.query(
      `INSERT INTO clawback_rules (
         tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope, institution_id
       )
       SELECT c.tenant_id, c.agreement_version_id, c.within_months, c.percent, c.from_month, c.to_month, scope.name, c.institution_id
       FROM clawback_rules c
       CROSS JOIN unnest($3::text[]) AS scope(name)
       WHERE ($1::uuid IS NULL OR c.agreement_version_id = $1::uuid)
         AND c.tenant_id = ${tenant}
         AND c.product_scope = $2
         AND NOT EXISTS (
           SELECT 1 FROM clawback_rules existing
           WHERE existing.agreement_version_id = c.agreement_version_id
             AND existing.product_scope = scope.name
             AND existing.institution_id IS NOT DISTINCT FROM c.institution_id
             AND existing.from_month = c.from_month
         )`,
      [versionId, sourceScope, targetScopes],
    );
    report.clawbackTiers = tiers.rowCount ?? 0;
  }
  return report;
}

/**
 * Gives "גמל להשקעה" the one-time scope rows "גמל והשתלמות" has (7,000 per million at
 * investment houses, 9,000 at insurers). null = every agreement version. Adds only missing
 * rows, so a second run changes nothing. Trailing is not copied.
 */
export async function copyInvestmentGemelScope(db: Db, versionId: string | null): Promise<number> {
  const tenant = tenantSql();
  const inserted = await db.query(
    `INSERT INTO rate_rules (
       tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
       kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
       is_exception, requires_manual_amount, pending_confirmation, active, trailing_partner_split
     )
     SELECT r.tenant_id, r.agreement_version_id, target.id, target_variant.id, r.institution_type_id, r.institution_id,
            r.kind, r.rate_type, r.rate_value, r.cap_shekels, r.calculation_base, r.payment_frequency,
            r.is_exception, r.requires_manual_amount, r.pending_confirmation, r.active, r.trailing_partner_split
     FROM rate_rules r
     JOIN products source ON source.id = r.product_id AND source.tenant_id = r.tenant_id AND source.name_he = $2
     JOIN products target ON target.tenant_id = r.tenant_id AND target.name_he = $3
     LEFT JOIN product_variants source_variant ON source_variant.id = r.variant_id
     LEFT JOIN product_variants target_variant
       ON target_variant.tenant_id = r.tenant_id
      AND target_variant.product_id = target.id
      AND target_variant.name_he = source_variant.name_he
     WHERE ($1::uuid IS NULL OR r.agreement_version_id = $1::uuid)
       AND r.tenant_id = ${tenant}
       AND r.kind = 'scope'
       AND r.active
       AND (r.variant_id IS NULL OR target_variant.id IS NOT NULL)
       AND NOT EXISTS (
         SELECT 1 FROM rate_rules existing
         WHERE existing.agreement_version_id = r.agreement_version_id
           AND existing.product_id = target.id
           AND existing.kind = r.kind
           AND existing.variant_id IS NOT DISTINCT FROM target_variant.id
           AND existing.institution_type_id IS NOT DISTINCT FROM r.institution_type_id
           AND existing.institution_id IS NOT DISTINCT FROM r.institution_id
       )`,
    [versionId, COMBINED_GEMEL_STUDY, INVESTMENT_GEMEL],
  );
  return inserted.rowCount ?? 0;
}

export async function applyAdvisorRates(db: Db, today = jerusalemToday()): Promise<AdvisorRateReport> {
  await currentTenantId(db);
  const open = await openVersion(db);
  if (!open) {
    return {
      openVersionId: null,
      openVersionStart: null,
      newVersion: false,
      dealsOnCurrentVersion: 0,
      hqBefore: null,
      hqAfter: null,
      untypedInstitutions: [],
      institutionTypes: [],
      rules: [],
      splitGemelStudy: { missingProducts: [], rateRules: 0, partnerSplits: 0, clawbackTiers: 0 },
    };
  }

  const before = await readRates(db, open.id);
  const typesBefore = await readAssignedInstitutionTypes(db);
  const decisionBefore = await pensionBaseLabel(db, open.id);
  const deals = await dealsOnVersion(db, open.id);
  const savings = canonical('0.018');
  const gemel = canonical('0.0135');

  let targetId = open.id;
  let created = false;
  if (open.validFrom !== today) {
    if (open.validFrom > today) throw new DomainError('VERSION_CONFLICT');
    const tenantId = await currentTenantId(db);
    await agreementsModel.closeVersion(db, open.id, dayBefore(today));
    const inserted = await agreementsModel.insertVersion(db, tenantId, {
      validFrom: today,
      validTo: null,
      vatRate: Number(open.vat),
      hqOverheadRate: Number(open.hq),
      partnerSplitRate: Number(open.partner),
      meetingQuota: open.meetingQuota,
      meetingCost: Number(open.meetingCost),
      vehicleCredit: Number(open.vehicleCredit),
    });
    await agreementsModel.copyRules(db, tenantId, open.id, inserted.id);
    await copySettingsVersion(db, open.id, inserted.id);
    targetId = inserted.id;
    created = true;
  }

  await writeRates(db, targetId, savings, gemel);
  const splitGemelStudy = await copySplitGemelStudy(db, null);
  await copyInvestmentGemelScope(db, null);
  await assignInstitutionTypes(db);
  const after = await readRates(db, targetId);
  const typesAfter = await readAssignedInstitutionTypes(db);
  const decisionAfter = await pensionBaseLabel(db, targetId);
  const hqUnchanged = Number(open.hq) === Number(HQ);
  const untyped = await queryRows<{ name_he: string }>(
    db,
    `SELECT name_he
     FROM manufacturers
     WHERE tenant_id = ${tenantSql()}
       AND institution_type_id IS NULL
       AND NOT outside_system
     ORDER BY name_he`,
  );
  return {
    openVersionId: open.id,
    openVersionStart: open.validFrom,
    newVersion: created,
    dealsOnCurrentVersion: deals,
    hqBefore: open.hq,
    hqAfter: hqUnchanged ? open.hq : HQ,
    untypedInstitutions: untyped.map((row) => row.name_he),
    institutionTypes: institutionTypeChanges(typesBefore, typesAfter),
    rules: [
      ...rateChanges(before, after, open.vat, open.hq, hqUnchanged ? open.hq : HQ),
      { rule: labels.decision.pension_ongoing_base, before: decisionBefore, after: decisionAfter },
    ],
    splitGemelStudy,
  };
}
