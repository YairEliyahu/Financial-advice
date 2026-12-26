import { queryRows, type Db } from '../../db/transaction.js';

export interface NamedRow {
  id: string;
  nameHe: string;
}

export interface ProductRow extends NamedRow {
  active: boolean;
  sortOrder: number;
  ruleCount: number;
  allowsInvestmentTrack: boolean;
}

export interface InstitutionRow extends NamedRow {
  institutionTypeId: string | null;
  institutionTypeName: string | null;
  manufacturerType: string | null;
  outsideSystem: boolean;
}

export interface StatusRow extends NamedRow {
  legacyKey: string | null;
}

export interface DealKindRow extends NamedRow {
  countsAsRaise: boolean;
  paysScope: boolean;
  trailingPolicy: 'standard' | 'none' | 'insurer_only';
  clawbackApplies: boolean;
}

export interface VersionRow {
  id: string;
  validFrom: string;
  validTo: string | null;
  vatRate: string;
  hqOverheadRate: string;
  partnerSplitRate: string;
}

export interface RateRow {
  id: string;
  versionId: string;
  productId: string;
  productName: string;
  variantId: string | null;
  variantName: string | null;
  institutionTypeId: string | null;
  institutionTypeName: string | null;
  institutionId: string | null;
  institutionName: string | null;
  kind: string;
  rateType: string;
  rateValue: string | null;
  capShekels: string | null;
  calculationBase: string | null;
  paymentFrequency: string;
  isException: boolean;
  requiresManualAmount: boolean;
  pendingConfirmation: boolean;
  trailingPartnerSplit: boolean;
}

export interface SplitRow {
  id: string;
  versionId: string;
  productId: string | null;
  rate: string;
}

export interface ClawbackRow {
  id: string;
  versionId: string;
  withinMonths: number;
  percent: string;
  fromMonth: number;
  toMonth: number | null;
  productScope: string | null;
  institutionId: string | null;
}

export interface DecisionRow {
  id: string;
  versionId: string;
  key: string;
  status: string;
  value: string | null;
}

function dateOnly(value: unknown): string {
  return String(value).slice(0, 10);
}

export async function listProducts(db: Db): Promise<ProductRow[]> {
  const rows = await queryRows<{
    id: string;
    name_he: string;
    active: boolean;
    sort_order: number;
    rule_count: number;
    allows_investment_track: boolean;
  }>(
    db,
    `SELECT p.id, p.name_he, p.active, p.sort_order, p.allows_investment_track,
            count(r.id)::int AS rule_count
     FROM products p
     LEFT JOIN rate_rules r ON r.product_id = p.id
     GROUP BY p.id
     ORDER BY p.sort_order, p.name_he`,
  );
  return rows.map((row) => ({
    id: row.id,
    nameHe: row.name_he,
    active: row.active,
    sortOrder: row.sort_order,
    ruleCount: row.rule_count,
    allowsInvestmentTrack: row.allows_investment_track,
  }));
}

export async function insertProduct(db: Db, tenantId: string, nameHe: string): Promise<NamedRow> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `INSERT INTO products (tenant_id, name_he, sort_order)
     VALUES ($1, $2, (SELECT coalesce(max(sort_order), 0) + 1 FROM products))
     RETURNING id, name_he`,
    [tenantId, nameHe],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('PRODUCT_INSERT_FAILED');
  }
  return { id: row.id, nameHe: row.name_he };
}

export async function updateProduct(
  db: Db,
  id: string,
  input: { nameHe?: string; active?: boolean },
): Promise<NamedRow | null> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `UPDATE products
     SET name_he = COALESCE($2, name_he),
         active = COALESCE($3, active)
     WHERE id = $1
     RETURNING id, name_he`,
    [id, input.nameHe ?? null, input.active ?? null],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he } : null;
}

export async function listInstitutions(db: Db): Promise<InstitutionRow[]> {
  const rows = await queryRows<{
    id: string;
    name_he: string;
    institution_type_id: string | null;
    type_name: string | null;
    manufacturer_type: string | null;
    outside_system: boolean;
  }>(
    db,
    `SELECT m.id, m.name_he, m.institution_type_id, t.name_he AS type_name, m.manufacturer_type, m.outside_system
     FROM manufacturers m
     LEFT JOIN institution_types t ON t.id = m.institution_type_id
     WHERE m.merged_into_manufacturer_id IS NULL
     ORDER BY m.name_he`,
  );
  return rows.map((row) => ({
    id: row.id,
    nameHe: row.name_he,
    institutionTypeId: row.institution_type_id,
    institutionTypeName: row.type_name,
    manufacturerType: row.manufacturer_type,
    outsideSystem: row.outside_system,
  }));
}

export async function listInstitutionAliases(db: Db): Promise<NamedRow[]> {
  const rows = await queryRows<{ manufacturer_id: string; alias_he: string }>(
    db,
    `SELECT a.manufacturer_id, a.alias_he
     FROM manufacturer_aliases a
     JOIN manufacturers m ON m.id = a.manufacturer_id
     WHERE a.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND m.merged_into_manufacturer_id IS NULL`,
  );
  return rows.map((row) => ({ id: row.manufacturer_id, nameHe: row.alias_he }));
}

export async function listInstitutionTypes(db: Db): Promise<NamedRow[]> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `SELECT id, name_he FROM institution_types ORDER BY name_he`,
  );
  return rows.map((row) => ({ id: row.id, nameHe: row.name_he }));
}

export async function insertInstitution(
  db: Db,
  tenantId: string,
  input: { nameHe: string; institutionTypeId: string | null; manufacturerType: string | null },
): Promise<string> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type, institution_type_id)
     VALUES (gen_random_uuid(), $1, $2, $3, $4)
     RETURNING id`,
    [tenantId, input.nameHe, input.manufacturerType, input.institutionTypeId],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('INSTITUTION_INSERT_FAILED');
  }
  return row.id;
}

export async function updateInstitution(
  db: Db,
  id: string,
  input: { nameHe: string | null; institutionTypeId: string | null; manufacturerType: string | null; typeProvided: boolean },
): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE manufacturers
     SET name_he = COALESCE($2, name_he),
         institution_type_id = CASE WHEN $5 THEN $3 ELSE institution_type_id END,
         manufacturer_type = CASE WHEN $5 THEN $4 ELSE manufacturer_type END
     WHERE id = $1
     RETURNING id`,
    [id, input.nameHe, input.institutionTypeId, input.manufacturerType, input.typeProvided],
  );
  return rows.length > 0;
}

async function listNamed(db: Db, table: 'client_sources' | 'client_statuses' | 'deal_kinds'): Promise<NamedRow[]> {
  const rows = await queryRows<{ id: string; name_he: string }>(db, `SELECT id, name_he FROM ${table} ORDER BY name_he`);
  return rows.map((row) => ({ id: row.id, nameHe: row.name_he }));
}

export function listSources(db: Db): Promise<NamedRow[]> {
  return listNamed(db, 'client_sources');
}

export async function insertSource(db: Db, tenantId: string, nameHe: string): Promise<NamedRow> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `INSERT INTO client_sources (tenant_id, name_he) VALUES ($1, $2) RETURNING id, name_he`,
    [tenantId, nameHe],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('SOURCE_INSERT_FAILED');
  }
  return { id: row.id, nameHe: row.name_he };
}

export async function updateSource(db: Db, id: string, nameHe: string): Promise<NamedRow | null> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `UPDATE client_sources SET name_he = $2 WHERE id = $1 RETURNING id, name_he`,
    [id, nameHe],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he } : null;
}

export async function listStatuses(db: Db): Promise<StatusRow[]> {
  const rows = await queryRows<{ id: string; name_he: string; legacy_key: string | null }>(
    db,
    `SELECT id, name_he, legacy_key FROM client_statuses ORDER BY name_he`,
  );
  return rows.map((row) => ({ id: row.id, nameHe: row.name_he, legacyKey: row.legacy_key }));
}

export async function insertStatus(db: Db, tenantId: string, nameHe: string): Promise<NamedRow> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `INSERT INTO client_statuses (tenant_id, name_he) VALUES ($1, $2) RETURNING id, name_he`,
    [tenantId, nameHe],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('STATUS_INSERT_FAILED');
  }
  return { id: row.id, nameHe: row.name_he };
}

export async function updateStatus(db: Db, id: string, nameHe: string): Promise<NamedRow | null> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `UPDATE client_statuses SET name_he = $2 WHERE id = $1 RETURNING id, name_he`,
    [id, nameHe],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he } : null;
}

export async function listDealKinds(db: Db): Promise<DealKindRow[]> {
  const rows = await queryRows<{
    id: string;
    name_he: string;
    counts_as_raise: boolean;
    pays_scope: boolean;
    trailing_policy: string;
    clawback_applies: boolean;
  }>(
    db,
    `SELECT id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies
     FROM deal_kinds
     WHERE active
     ORDER BY name_he`,
  );
  return rows.map((row) => ({
    id: row.id,
    nameHe: row.name_he,
    countsAsRaise: row.counts_as_raise,
    paysScope: row.pays_scope,
    trailingPolicy: row.trailing_policy === 'none' || row.trailing_policy === 'insurer_only' ? row.trailing_policy : 'standard',
    clawbackApplies: row.clawback_applies,
  }));
}

export async function listInvestmentTracks(db: Db): Promise<Array<{ id: string; nameHe: string; active: boolean; sortOrder: number }>> {
  const rows = await queryRows<{ id: string; name_he: string; active: boolean; sort_order: number }>(
    db,
    `SELECT id, name_he, active, sort_order FROM investment_tracks ORDER BY sort_order, name_he`,
  );
  return rows.map((row) => ({ id: row.id, nameHe: row.name_he, active: row.active, sortOrder: row.sort_order }));
}

export async function insertInvestmentTrack(
  db: Db,
  tenantId: string,
  nameHe: string,
): Promise<{ id: string; nameHe: string }> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `INSERT INTO investment_tracks (tenant_id, name_he, sort_order)
     VALUES ($1, $2, (SELECT coalesce(max(sort_order), 0) + 1 FROM investment_tracks))
     RETURNING id, name_he`,
    [tenantId, nameHe],
  );
  const row = rows[0];
  if (!row) throw new Error('TRACK_INSERT_FAILED');
  return { id: row.id, nameHe: row.name_he };
}

export async function updateInvestmentTrack(db: Db, id: string, nameHe: string): Promise<{ id: string; nameHe: string } | null> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `UPDATE investment_tracks SET name_he = $2 WHERE id = $1 RETURNING id, name_he`,
    [id, nameHe],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he } : null;
}

export async function insertDealKind(
  db: Db,
  tenantId: string,
  input: { nameHe: string; countsAsRaise: boolean },
): Promise<DealKindRow> {
  const rows = await queryRows<{
    id: string;
    name_he: string;
    counts_as_raise: boolean;
    pays_scope: boolean;
    trailing_policy: string;
    clawback_applies: boolean;
  }>(
    db,
    `INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise)
     VALUES ($1, $2, $3)
     RETURNING id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies`,
    [tenantId, input.nameHe, input.countsAsRaise],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('DEAL_KIND_INSERT_FAILED');
  }
  return {
    id: row.id,
    nameHe: row.name_he,
    countsAsRaise: row.counts_as_raise,
    paysScope: row.pays_scope,
    trailingPolicy: row.trailing_policy === 'none' || row.trailing_policy === 'insurer_only' ? row.trailing_policy : 'standard',
    clawbackApplies: row.clawback_applies,
  };
}

export async function updateDealKind(
  db: Db,
  id: string,
  input: { nameHe?: string; countsAsRaise?: boolean },
): Promise<DealKindRow | null> {
  const rows = await queryRows<{
    id: string;
    name_he: string;
    counts_as_raise: boolean;
    pays_scope: boolean;
    trailing_policy: string;
    clawback_applies: boolean;
  }>(
    db,
    `UPDATE deal_kinds
     SET name_he = COALESCE($2, name_he),
         counts_as_raise = COALESCE($3, counts_as_raise)
     WHERE id = $1
     RETURNING id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies`,
    [id, input.nameHe ?? null, input.countsAsRaise ?? null],
  );
  const row = rows[0];
  return row
    ? {
        id: row.id,
        nameHe: row.name_he,
        countsAsRaise: row.counts_as_raise,
        paysScope: row.pays_scope,
        trailingPolicy: row.trailing_policy === 'none' || row.trailing_policy === 'insurer_only' ? row.trailing_policy : 'standard',
        clawbackApplies: row.clawback_applies,
      }
    : null;
}

export async function listVersions(db: Db): Promise<VersionRow[]> {
  const rows = await queryRows<{
    id: string;
    valid_from: string;
    valid_to: string | null;
    vat_rate: string;
    hq_overhead_rate: string;
    partner_split_rate: string;
  }>(
    db,
    `SELECT id, valid_from, valid_to, vat_rate, hq_overhead_rate, partner_split_rate
     FROM agreement_versions
     WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     ORDER BY valid_from DESC`,
  );
  return rows.map(mapVersion);
}

export async function findVersion(db: Db, id: string): Promise<VersionRow | null> {
  const rows = await queryRows<{
    id: string;
    valid_from: string;
    valid_to: string | null;
    vat_rate: string;
    hq_overhead_rate: string;
    partner_split_rate: string;
  }>(
    db,
    `SELECT id, valid_from, valid_to, vat_rate, hq_overhead_rate, partner_split_rate
     FROM agreement_versions WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  return row ? mapVersion(row) : null;
}

function mapVersion(row: {
  id: string;
  valid_from: string;
  valid_to: string | null;
  vat_rate: string;
  hq_overhead_rate: string;
  partner_split_rate: string;
}): VersionRow {
  return {
    id: row.id,
    validFrom: dateOnly(row.valid_from),
    validTo: row.valid_to == null ? null : dateOnly(row.valid_to),
    vatRate: row.vat_rate,
    hqOverheadRate: row.hq_overhead_rate,
    partnerSplitRate: row.partner_split_rate,
  };
}

export async function listRates(db: Db, versionId: string): Promise<RateRow[]> {
  const rows = await queryRows<{
    id: string;
    agreement_version_id: string;
    product_id: string;
    product_name: string;
    variant_id: string | null;
    variant_name: string | null;
    institution_type_id: string | null;
    type_name: string | null;
    institution_id: string | null;
    institution_name: string | null;
    kind: string;
    rate_type: string;
    rate_value: string | null;
    cap_shekels: string | null;
    calculation_base: string | null;
    payment_frequency: string;
    is_exception: boolean;
    requires_manual_amount: boolean;
    pending_confirmation: boolean;
    trailing_partner_split: boolean;
  }>(
    db,
    `SELECT r.id, r.agreement_version_id, r.product_id, p.name_he AS product_name,
            r.variant_id, v.name_he AS variant_name,
            r.institution_type_id, t.name_he AS type_name,
            r.institution_id, m.name_he AS institution_name,
            r.kind, r.rate_type, r.rate_value, r.cap_shekels, r.calculation_base, r.payment_frequency,
            r.is_exception, r.requires_manual_amount, r.pending_confirmation, r.trailing_partner_split
     FROM rate_rules r
     JOIN products p ON p.id = r.product_id
     LEFT JOIN product_variants v ON v.id = r.variant_id
     LEFT JOIN institution_types t ON t.id = r.institution_type_id
     LEFT JOIN manufacturers m ON m.id = r.institution_id
     WHERE r.agreement_version_id = $1
       AND r.active
     ORDER BY p.sort_order, p.name_he, r.kind, m.name_he NULLS FIRST`,
    [versionId],
  );
  return rows.map((row) => ({
    id: row.id,
    versionId: row.agreement_version_id,
    productId: row.product_id,
    productName: row.product_name,
    variantId: row.variant_id,
    variantName: row.variant_name,
    institutionTypeId: row.institution_type_id,
    institutionTypeName: row.type_name,
    institutionId: row.institution_id,
    institutionName: row.institution_name,
    kind: row.kind,
    rateType: row.rate_type,
    rateValue: row.rate_value,
    capShekels: row.cap_shekels,
    calculationBase: row.calculation_base,
    paymentFrequency: row.payment_frequency,
    isException: row.is_exception,
    requiresManualAmount: row.requires_manual_amount,
    pendingConfirmation: row.pending_confirmation,
    trailingPartnerSplit: row.trailing_partner_split === true,
  }));
}

export async function listSplits(db: Db, versionId: string): Promise<SplitRow[]> {
  const rows = await queryRows<{ id: string; agreement_version_id: string; product_id: string | null; rate: string }>(
    db,
    `SELECT id, agreement_version_id, product_id, rate FROM partner_split_rules WHERE agreement_version_id = $1`,
    [versionId],
  );
  return rows.map((row) => ({
    id: row.id,
    versionId: row.agreement_version_id,
    productId: row.product_id,
    rate: row.rate,
  }));
}

interface ClawbackSqlRow {
  id: string;
  agreement_version_id: string;
  within_months: number;
  percent: string;
  from_month: number | null;
  to_month: number | null;
  product_scope: string | null;
  institution_id: string | null;
}

function mapClawback(row: ClawbackSqlRow): ClawbackRow {
  return {
    id: row.id,
    versionId: row.agreement_version_id,
    withinMonths: row.within_months,
    percent: row.percent,
    fromMonth: row.from_month ?? 0,
    // A legacy row only stored within_months. An open-ended tier stores
    // within_months equal to from_month and leaves to_month empty.
    toMonth:
      row.to_month ??
      (row.within_months !== (row.from_month ?? 0) ? row.within_months : null),
    productScope: row.product_scope,
    institutionId: row.institution_id,
  };
}

export async function listClawbackTiers(db: Db, versionId: string): Promise<ClawbackRow[]> {
  const rows = await queryRows<ClawbackSqlRow>(
    db,
    `SELECT id, agreement_version_id, within_months, percent, from_month, to_month, product_scope, institution_id
     FROM clawback_rules
     WHERE agreement_version_id = $1
     ORDER BY product_scope NULLS FIRST, institution_id NULLS FIRST, from_month`,
    [versionId],
  );
  return rows.map(mapClawback);
}

export async function listClawback(db: Db, versionId: string): Promise<ClawbackRow | null> {
  const tiers = await listClawbackTiers(db, versionId);
  return tiers.find((tier) => tier.productScope == null) ?? null;
}

export async function listDecisions(db: Db, versionId: string): Promise<DecisionRow[]> {
  const rows = await queryRows<{
    id: string;
    agreement_version_id: string;
    decision_key: string;
    status: string;
    value: string | null;
  }>(
    db,
    `SELECT id, agreement_version_id, decision_key, status, value
     FROM rule_decisions WHERE agreement_version_id = $1 ORDER BY decision_key`,
    [versionId],
  );
  return rows.map((row) => ({
    id: row.id,
    versionId: row.agreement_version_id,
    key: row.decision_key,
    status: row.status,
    value: row.value,
  }));
}

export async function listVariants(db: Db): Promise<Array<{ id: string; productId: string; nameHe: string }>> {
  const rows = await queryRows<{ id: string; product_id: string; name_he: string }>(
    db,
    `SELECT id, product_id, name_he FROM product_variants WHERE active ORDER BY name_he`,
  );
  return rows.map((row) => ({ id: row.id, productId: row.product_id, nameHe: row.name_he }));
}

export async function versionHasDeals(db: Db, versionId: string): Promise<boolean> {
  const rows = await queryRows<{ count: number }>(
    db,
    `SELECT count(*)::int AS count FROM deals WHERE agreement_version_id = $1`,
    [versionId],
  );
  return (rows[0]?.count ?? 0) > 0;
}

export async function findRate(db: Db, id: string, versionId: string): Promise<RateRow | null> {
  const rates = await listRates(db, versionId);
  return rates.find((rate) => rate.id === id) ?? null;
}

export async function findRateById(db: Db, id: string): Promise<RateRow | null> {
  const rows = await queryRows<{ agreement_version_id: string }>(
    db,
    `SELECT agreement_version_id FROM rate_rules WHERE id = $1`,
    [id],
  );
  const versionId = rows[0]?.agreement_version_id;
  if (!versionId) return null;
  const rates = await queryRows<{ id: string }>(db, `SELECT id FROM rate_rules WHERE id = $1 AND active`, [id]);
  if (!rates[0]) return null;
  const listed = await listRates(db, versionId);
  return listed.find((rate) => rate.id === id) ?? null;
}

export async function findCopiedRate(db: Db, versionId: string, source: RateRow): Promise<RateRow | null> {
  const rates = await queryRows<{ id: string }>(
    db,
    `SELECT id FROM rate_rules
     WHERE agreement_version_id = $1
       AND product_id = $2
       AND variant_id IS NOT DISTINCT FROM $3
       AND institution_type_id IS NOT DISTINCT FROM $4
       AND institution_id IS NOT DISTINCT FROM $5
       AND kind = $6
     LIMIT 1`,
    [versionId, source.productId, source.variantId, source.institutionTypeId, source.institutionId, source.kind],
  );
  const id = rates[0]?.id;
  if (!id) return null;
  const listed = await listRates(db, versionId);
  return listed.find((rate) => rate.id === id) ?? null;
}

export interface RateWrite {
  productId: string;
  variantId: string | null;
  institutionTypeId: string | null;
  institutionId: string | null;
  kind: string;
  rateType: string;
  rateValue: string | null;
  capShekels: string | null;
  calculationBase: string | null;
  paymentFrequency: string;
  requiresManualAmount: boolean;
}

export async function insertRate(db: Db, tenantId: string, versionId: string, input: RateWrite): Promise<string> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO rate_rules (
       tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
       kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
       is_exception, requires_manual_amount, pending_confirmation, active, trailing_partner_split
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, false, true,
       ($7 = 'trailing' AND EXISTS (
         SELECT 1 FROM products p WHERE p.id = $3 AND p.name_he = 'ניהול תיקים'
       ))
     )
     RETURNING id`,
    [
      tenantId,
      versionId,
      input.productId,
      input.variantId,
      input.institutionTypeId,
      input.institutionId,
      input.kind,
      input.rateType,
      input.rateValue,
      input.capShekels,
      input.calculationBase,
      input.paymentFrequency,
      input.institutionId != null,
      input.requiresManualAmount,
    ],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('RATE_INSERT_FAILED');
  return id;
}

export async function updateRate(db: Db, id: string, versionId: string, input: RateWrite): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE rate_rules
     SET rate_type = $3, rate_value = $4, cap_shekels = $5, calculation_base = $6,
         payment_frequency = $7, requires_manual_amount = $8, institution_id = $9,
         institution_type_id = $10, variant_id = $11
     WHERE id = $1 AND agreement_version_id = $2
     RETURNING id`,
    [
      id,
      versionId,
      input.rateType,
      input.rateValue,
      input.capShekels,
      input.calculationBase,
      input.paymentFrequency,
      input.requiresManualAmount,
      input.institutionId,
      input.institutionTypeId,
      input.variantId,
    ],
  );
  return rows.length > 0;
}

export async function hideRate(db: Db, id: string, versionId: string): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE rate_rules SET active = false WHERE id = $1 AND agreement_version_id = $2 RETURNING id`,
    [id, versionId],
  );
  return rows.length > 0;
}

export async function deleteCopiedRate(db: Db, id: string, versionId: string): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `DELETE FROM rate_rules WHERE id = $1 AND agreement_version_id = $2 RETURNING id`,
    [id, versionId],
  );
  return rows.length > 0;
}

export async function replaceClawbackTiers(
  db: Db,
  tenantId: string,
  versionId: string,
  tiers: Array<{ fromMonth: number; toMonth: number | null; percent: string; productScope: string; institutionId: string | null }>,
): Promise<void> {
  await db.query(`DELETE FROM clawback_rules WHERE agreement_version_id = $1`, [versionId]);
  for (const tier of tiers) {
    await db.query(
      `INSERT INTO clawback_rules (
         tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope, institution_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        tenantId,
        versionId,
        tier.toMonth ?? tier.fromMonth,
        tier.percent,
        tier.fromMonth,
        tier.toMonth,
        tier.productScope,
        tier.institutionId,
      ],
    );
  }
}

export async function upsertSplit(db: Db, tenantId: string, versionId: string, productId: string | null, rate: string): Promise<void> {
  if (productId == null) {
    const updated = await updateSplitRate(db, versionId, rate);
    if (!updated) {
      await db.query(
        `INSERT INTO partner_split_rules (tenant_id, agreement_version_id, product_id, rate) VALUES ($1, $2, NULL, $3)`,
        [tenantId, versionId, rate],
      );
    }
    return;
  }
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE partner_split_rules SET rate = $3
     WHERE agreement_version_id = $1 AND product_id = $2
     RETURNING id`,
    [versionId, productId, rate],
  );
  if (rows.length === 0) {
    await db.query(
      `INSERT INTO partner_split_rules (tenant_id, agreement_version_id, product_id, rate) VALUES ($1, $2, $3, $4)`,
      [tenantId, versionId, productId, rate],
    );
  }
}

export async function updateRateValue(db: Db, id: string, versionId: string, rateValue: string): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE rate_rules SET rate_value = $3 WHERE id = $1 AND agreement_version_id = $2 RETURNING id`,
    [id, versionId, rateValue],
  );
  return rows.length > 0;
}

export async function updateSplitRate(db: Db, versionId: string, rate: string): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE partner_split_rules SET rate = $2 WHERE agreement_version_id = $1 AND product_id IS NULL RETURNING id`,
    [versionId, rate],
  );
  return rows.length > 0;
}

export async function updateClawback(
  db: Db,
  versionId: string,
  input: { withinMonths: number; percent: string },
): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE clawback_rules
     SET within_months = $2, percent = $3, to_month = $2
     WHERE agreement_version_id = $1 AND product_scope IS NULL
     RETURNING id`,
    [versionId, input.withinMonths, input.percent],
  );
  return rows.length > 0;
}

export async function updateDecision(
  db: Db,
  versionId: string,
  input: { key: string; status: string; value: string | null },
): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE rule_decisions SET status = $3, value = $4
     WHERE agreement_version_id = $1 AND decision_key = $2
     RETURNING id`,
    [versionId, input.key, input.status, input.value],
  );
  return rows.length > 0;
}

export async function copySettingsVersion(db: Db, fromVersionId: string, toVersionId: string): Promise<void> {
  await db.query(
    `INSERT INTO rate_rules (
       tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
       kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
       is_exception, requires_manual_amount, pending_confirmation, active, trailing_partner_split
     )
     SELECT tenant_id, $2, product_id, variant_id, institution_type_id, institution_id,
            kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
            is_exception, requires_manual_amount, pending_confirmation, active, trailing_partner_split
     FROM rate_rules WHERE agreement_version_id = $1`,
    [fromVersionId, toVersionId],
  );
  await db.query(
    `INSERT INTO partner_split_rules (tenant_id, agreement_version_id, product_id, rate)
     SELECT tenant_id, $2, product_id, rate FROM partner_split_rules WHERE agreement_version_id = $1`,
    [fromVersionId, toVersionId],
  );
  await db.query(
    `INSERT INTO clawback_rules (
       tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope, institution_id
     )
     SELECT tenant_id, $2, within_months, percent, COALESCE(from_month, 0), COALESCE(to_month, within_months),
            product_scope, institution_id
     FROM clawback_rules WHERE agreement_version_id = $1`,
    [fromVersionId, toVersionId],
  );
  await db.query(
    `INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
     SELECT tenant_id, $2, decision_key, status, value FROM rule_decisions WHERE agreement_version_id = $1`,
    [fromVersionId, toVersionId],
  );
}

export async function loadQuoteContext(db: Db): Promise<{
  versions: VersionRow[];
  rates: RateRow[];
  splits: SplitRow[];
  decisions: DecisionRow[];
}> {
  const versions = await listVersions(db);
  const rates: RateRow[] = [];
  const splits: SplitRow[] = [];
  const decisions: DecisionRow[] = [];
  for (const version of versions) {
    rates.push(...(await listRates(db, version.id)));
    splits.push(...(await listSplits(db, version.id)));
    decisions.push(...(await listDecisions(db, version.id)));
  }
  return { versions, rates, splits, decisions };
}
