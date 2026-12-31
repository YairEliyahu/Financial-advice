import { asDateString, asNullableDateString, toNullableNumber, toNumber } from '../../db/numbers.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { memoKeys, memoized } from '../dashboard/dashboard.memo.js';
import { likePattern } from '../pagination.js';
import {
  isCalculationBase,
  isProductType,
  type CalculationBase,
  type ProductType,
} from '../commission/catalog.js';

export type DealStatus = 'SUBMITTED' | 'ABSORBED' | 'CHURNED';
export type ReconciliationStatus = 'PENDING_INTAKE' | 'PENDING_REVIEW' | 'MATCHED' | 'DISCREPANCY';

export interface DealRecord {
  id: string;
  clientId: string;
  clientName: string;
  isBasePortfolio: boolean;
  manufacturerId: string;
  manufacturerName: string;
  productType: ProductType;
  dealDate: string;
  absorbedOn: string | null;
  expectedAmount: number;
  actualAmount: number | null;
  calculationBaseAmount: number | null;
  manualAmount: number | null;
  expectedGrossScope: number | null;
  expectedNetScope: number | null;
  expectedGrossMonthlyOngoing: number | null;
  expectedNetMonthlyOngoing: number | null;
  expectedAnnualPaceGross: number | null;
  expectedAnnualPaceNet: number | null;
  recognizedGrossScope: number | null;
  recognizedNetScope: number | null;
  recognizedGrossMonthlyOngoing: number | null;
  recognizedNetMonthlyOngoing: number | null;
  recognizedAnnualPaceGross: number | null;
  recognizedAnnualPaceNet: number | null;
  entersAum: boolean;
  showSeparateBase: boolean;
  requiresManualAmount: boolean;
  calculationBase: CalculationBase | null;
  agreementVersionId: string | null;
  dealStatus: DealStatus;
  reconciliationStatus: ReconciliationStatus;
  note: string | null;
  productId: string | null;
  variantId: string | null;
  dealKindId: string | null;
  dealKindName: string | null;
  inheritanceOrigin: string | null;
  countsAsRaise: boolean | null;
  assetId: string | null;
  productName: string | null;
  variantName: string | null;
  receivedAgorot: string;
  expectedGrossScopeText: string | null;
  expectedNetScopeText: string | null;
  expectedGrossMonthlyText: string | null;
  recognizedGrossScopeText: string | null;
  recognizedNetScopeText: string | null;
  recognizedGrossMonthlyText: string | null;
  calculationSnapshot: unknown;
}

interface DealRow {
  id: string;
  client_id: string;
  client_name: string;
  is_base_portfolio: boolean;
  manufacturer_id: string;
  manufacturer_name: string;
  product_type: string;
  deal_date: string;
  absorbed_on: string | null;
  expected_amount: string;
  actual_amount: string | null;
  calculation_base_amount: string | null;
  manual_amount: string | null;
  expected_gross_scope: string | null;
  expected_net_scope: string | null;
  expected_gross_monthly_ongoing: string | null;
  expected_net_monthly_ongoing: string | null;
  expected_annual_pace_gross: string | null;
  expected_annual_pace_net: string | null;
  recognized_gross_scope: string | null;
  recognized_net_scope: string | null;
  recognized_gross_monthly_ongoing: string | null;
  recognized_net_monthly_ongoing: string | null;
  recognized_annual_pace_gross: string | null;
  recognized_annual_pace_net: string | null;
  enters_aum: boolean;
  show_separate_base: boolean;
  requires_manual_amount: boolean;
  calculation_base: string | null;
  agreement_version_id: string | null;
  deal_status: DealStatus;
  reconciliation_status: ReconciliationStatus;
  note: string | null;
  product_id: string | null;
  variant_id: string | null;
  deal_kind_id: string | null;
  deal_kind_name: string | null;
  inheritance_origin: string | null;
  counts_as_raise: boolean | null;
  asset_id: string | null;
  product_name: string | null;
  variant_name: string | null;
  received_agorot: string | null;
  calculation_snapshot: unknown;
}

const DEAL_SELECT = `
  SELECT d.id, d.client_id, c.full_name AS client_name, c.is_base_portfolio,
         d.manufacturer_id, m.name_he AS manufacturer_name, d.product_type,
         d.deal_date, d.absorbed_on, d.expected_amount, d.actual_amount,
         d.calculation_base_amount, d.manual_amount,
         d.expected_gross_scope, d.expected_net_scope,
         d.expected_gross_monthly_ongoing, d.expected_net_monthly_ongoing,
         d.expected_annual_pace_gross, d.expected_annual_pace_net,
         d.recognized_gross_scope, d.recognized_net_scope,
         d.recognized_gross_monthly_ongoing, d.recognized_net_monthly_ongoing,
         d.recognized_annual_pace_gross, d.recognized_annual_pace_net,
         d.enters_aum, d.show_separate_base, d.requires_manual_amount, d.calculation_base,
         d.agreement_version_id, d.deal_status, d.reconciliation_status, d.note,
         d.product_id, d.variant_id, d.deal_kind_id, d.inheritance_origin, d.asset_id, d.received_agorot,
         d.calculation_snapshot,
         dk.name_he AS deal_kind_name, dk.counts_as_raise,
         p.name_he AS product_name, v.name_he AS variant_name
  FROM deals d
  JOIN clients c ON c.id = d.client_id
  JOIN manufacturers m ON m.id = d.manufacturer_id
  LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
  LEFT JOIN products p ON p.id = d.product_id
  LEFT JOIN product_variants v ON v.id = d.variant_id
`;

function mapDeal(row: DealRow): DealRecord {
  if (!isProductType(row.product_type)) {
    throw new Error('UNKNOWN_PRODUCT');
  }
  if (row.calculation_base != null && !isCalculationBase(row.calculation_base)) {
    throw new Error('UNKNOWN_BASE');
  }
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    isBasePortfolio: row.is_base_portfolio,
    manufacturerId: row.manufacturer_id,
    manufacturerName: row.manufacturer_name,
    productType: row.product_type,
    dealDate: asDateString(row.deal_date),
    absorbedOn: asNullableDateString(row.absorbed_on),
    expectedAmount: toNumber(row.expected_amount),
    actualAmount: toNullableNumber(row.actual_amount),
    calculationBaseAmount: toNullableNumber(row.calculation_base_amount),
    manualAmount: toNullableNumber(row.manual_amount),
    expectedGrossScope: toNullableNumber(row.expected_gross_scope),
    expectedNetScope: toNullableNumber(row.expected_net_scope),
    expectedGrossMonthlyOngoing: toNullableNumber(row.expected_gross_monthly_ongoing),
    expectedNetMonthlyOngoing: toNullableNumber(row.expected_net_monthly_ongoing),
    expectedAnnualPaceGross: toNullableNumber(row.expected_annual_pace_gross),
    expectedAnnualPaceNet: toNullableNumber(row.expected_annual_pace_net),
    recognizedGrossScope: toNullableNumber(row.recognized_gross_scope),
    recognizedNetScope: toNullableNumber(row.recognized_net_scope),
    recognizedGrossMonthlyOngoing: toNullableNumber(row.recognized_gross_monthly_ongoing),
    recognizedNetMonthlyOngoing: toNullableNumber(row.recognized_net_monthly_ongoing),
    recognizedAnnualPaceGross: toNullableNumber(row.recognized_annual_pace_gross),
    recognizedAnnualPaceNet: toNullableNumber(row.recognized_annual_pace_net),
    entersAum: row.enters_aum,
    showSeparateBase: row.show_separate_base,
    requiresManualAmount: row.requires_manual_amount,
    calculationBase: row.calculation_base,
    agreementVersionId: row.agreement_version_id,
    dealStatus: row.deal_status,
    reconciliationStatus: row.reconciliation_status,
    note: row.note,
    productId: row.product_id,
    variantId: row.variant_id,
    dealKindId: row.deal_kind_id,
    dealKindName: row.deal_kind_name,
    inheritanceOrigin: row.inheritance_origin,
    countsAsRaise: row.counts_as_raise,
    assetId: row.asset_id,
    productName: row.product_name,
    variantName: row.variant_name,
    receivedAgorot: row.received_agorot ?? '0',
    expectedGrossScopeText: row.expected_gross_scope,
    expectedNetScopeText: row.expected_net_scope,
    expectedGrossMonthlyText: row.expected_gross_monthly_ongoing,
    recognizedGrossScopeText: row.recognized_gross_scope,
    recognizedNetScopeText: row.recognized_net_scope,
    recognizedGrossMonthlyText: row.recognized_gross_monthly_ongoing,
    calculationSnapshot: row.calculation_snapshot,
  };
}

export interface DealListFilter {
  range?: { start: string; end: string };
  q?: string;
  manufacturerId?: string;
  dealStatus?: DealStatus;
  clientIds?: string[];
  limit: number | null;
  offset: number;
}

export interface DealIntakeSummary {
  all: number;
  submitted: number;
  absorbed: number;
  pendingAmount: number;
  pendingNetScope: number;
  pendingNetMonthly: number;
}

function dealFilterSql(
  filter: {
    range?: { start: string; end: string };
    q?: string;
    manufacturerId?: string;
    dealStatus?: DealStatus;
    clientIds?: string[];
  },
  options: { status: boolean },
): { whereSql: string; params: unknown[] } {
  const params: unknown[] = [];
  const where = [`d.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`];
  if (filter.range) {
    params.push(filter.range.start, filter.range.end);
    const start = `$${params.length - 1}`;
    const end = `$${params.length}`;
    where.push(`(
      (d.deal_date >= ${start}::date AND d.deal_date < ${end}::date)
      OR (d.absorbed_on IS NOT NULL AND d.absorbed_on >= ${start}::date AND d.absorbed_on < ${end}::date)
    )`);
  }
  if (filter.q) {
    params.push(likePattern(filter.q));
    const pattern = `$${params.length}`;
    where.push(`(c.full_name ILIKE ${pattern} ESCAPE '\\' OR m.name_he ILIKE ${pattern} ESCAPE '\\')`);
  }
  if (filter.manufacturerId) {
    params.push(filter.manufacturerId);
    where.push(`d.manufacturer_id = $${params.length}`);
  }
  if (filter.clientIds && filter.clientIds.length > 0) {
    params.push(filter.clientIds);
    where.push(`d.client_id = ANY($${params.length}::uuid[])`);
  }
  if (options.status && filter.dealStatus) {
    params.push(filter.dealStatus);
    where.push(`d.deal_status = $${params.length}`);
  }
  return { whereSql: where.join(' AND '), params };
}

export async function listDealsPage(db: Db, filter: DealListFilter): Promise<{ deals: DealRecord[]; total: number }> {
  const { whereSql, params } = dealFilterSql(filter, { status: true });
  const listParams = [...params];
  let limitSql = '';
  if (filter.limit != null) {
    listParams.push(filter.limit, filter.offset);
    limitSql = ` LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`;
  }
  const rows = await queryRows<DealRow>(
    db,
    `${DEAL_SELECT} WHERE ${whereSql}
     ORDER BY (d.reconciliation_status = 'DISCREPANCY') DESC, d.deal_date DESC, d.created_at DESC, d.id DESC${limitSql}`,
    listParams,
  );
  const deals = rows.map(mapDeal);
  if (filter.limit == null) return { deals, total: deals.length };
  const totals = await queryRows<{ count: number }>(
    db,
    `SELECT count(*)::int AS count FROM (${DEAL_SELECT} WHERE ${whereSql}) listed`,
    params,
  );
  return { deals, total: totals[0]?.count ?? 0 };
}

/** Counts ignore the status tab so the tabs and the pending strip describe the whole filtered book, not one page. */
export async function summarizeDeals(
  db: Db,
  filter: { range?: { start: string; end: string }; q?: string; manufacturerId?: string; clientIds?: string[] },
): Promise<DealIntakeSummary> {
  const load = () => summarizeDealsQuery(db, filter);
  if (!filter.range || filter.q || filter.manufacturerId || (filter.clientIds && filter.clientIds.length > 0)) return load();
  return memoized(memoKeys.intake(filter.range.start, filter.range.end), load);
}

export async function listDealClients(
  db: Db,
  filter: { range?: { start: string; end: string } } = {},
): Promise<Array<{ id: string; fullName: string }>> {
  const { whereSql, params } = dealFilterSql(filter, { status: false });
  const rows = await queryRows<{ id: string; full_name: string }>(
    db,
    `SELECT DISTINCT c.id, c.full_name
     FROM deals d
     JOIN clients c ON c.id = d.client_id
     JOIN manufacturers m ON m.id = d.manufacturer_id
     WHERE ${whereSql}
     ORDER BY c.full_name, c.id`,
    params,
  );
  return rows.map((row) => ({ id: row.id, fullName: row.full_name }));
}

async function summarizeDealsQuery(
  db: Db,
  filter: { range?: { start: string; end: string }; q?: string; manufacturerId?: string; clientIds?: string[] },
): Promise<DealIntakeSummary> {
  const { whereSql, params } = dealFilterSql(filter, { status: false });
  const rows = await queryRows<{
    all_count: number;
    submitted_count: number;
    absorbed_count: number;
    pending_amount: string;
    pending_net_scope: string;
    pending_net_monthly: string;
  }>(
    db,
    `SELECT count(*)::int AS all_count,
            count(*) FILTER (WHERE d.deal_status = 'SUBMITTED')::int AS submitted_count,
            count(*) FILTER (WHERE d.deal_status = 'ABSORBED')::int AS absorbed_count,
            COALESCE(SUM(d.expected_amount) FILTER (WHERE d.deal_status = 'SUBMITTED'), 0)::text AS pending_amount,
            COALESCE(SUM(d.expected_net_scope) FILTER (WHERE d.deal_status = 'SUBMITTED'), 0)::text AS pending_net_scope,
            COALESCE(SUM(d.expected_net_monthly_ongoing) FILTER (WHERE d.deal_status = 'SUBMITTED'), 0)::text AS pending_net_monthly
     FROM deals d
     JOIN clients c ON c.id = d.client_id
     JOIN manufacturers m ON m.id = d.manufacturer_id
     WHERE ${whereSql}`,
    params,
  );
  const row = rows[0];
  return {
    all: Number(row?.all_count ?? 0),
    submitted: Number(row?.submitted_count ?? 0),
    absorbed: Number(row?.absorbed_count ?? 0),
    pendingAmount: toNumber(row?.pending_amount ?? '0'),
    pendingNetScope: toNumber(row?.pending_net_scope ?? '0'),
    pendingNetMonthly: toNumber(row?.pending_net_monthly ?? '0'),
  };
}

export async function listDeals(db: Db, range?: { start: string; end: string }): Promise<DealRecord[]> {
  return memoized(memoKeys.deals(range?.start, range?.end), async () => {
    const page = await listDealsPage(db, { ...(range ? { range } : {}), limit: null, offset: 0 });
    return page.deals;
  });
}

export async function findDealForUpdate(db: Db, dealId: string): Promise<DealRecord | null> {
  const rows = await queryRows<DealRow>(db, `${DEAL_SELECT} WHERE d.id = $1 FOR UPDATE OF d`, [dealId]);
  const row = rows[0];
  return row ? mapDeal(row) : null;
}

export interface NewDealInput {
  tenantId: string;
  clientId: string;
  manufacturerId: string;
  productType: ProductType;
  dealDate: string;
  expectedAmount: string;
  calculationBaseAmount: string | null;
  manualAmount: string | null;
  expectedGrossScope: string;
  expectedNetScope: string;
  expectedGrossMonthlyOngoing: string;
  expectedNetMonthlyOngoing: string;
  expectedAnnualPaceGross: string;
  expectedAnnualPaceNet: string;
  entersAum: boolean;
  showSeparateBase: boolean;
  requiresManualAmount: boolean;
  calculationBase: CalculationBase;
  agreementVersionId: string;
  ruleSnapshot: unknown;
}

export async function insertDeal(db: Db, input: NewDealInput): Promise<DealRecord> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO deals (
       tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
       calculation_base_amount, manual_amount,
       expected_gross_scope, expected_net_scope, expected_gross_monthly_ongoing,
       expected_net_monthly_ongoing, expected_annual_pace_gross, expected_annual_pace_net,
       enters_aum, show_separate_base, requires_manual_amount, calculation_base,
       agreement_version_id, rule_snapshot, deal_status, reconciliation_status
     ) VALUES (
       $1, $2, $3, $4, $5::date, $6,
       $7, $8,
       $9, $10, $11,
       $12, $13, $14,
       $15, $16, $17, $18,
       $19, $20::jsonb, 'SUBMITTED', 'PENDING_INTAKE'
     )
     RETURNING id`,
    [
      input.tenantId,
      input.clientId,
      input.manufacturerId,
      input.productType,
      input.dealDate,
      input.expectedAmount,
      input.calculationBaseAmount,
      input.manualAmount,
      input.expectedGrossScope,
      input.expectedNetScope,
      input.expectedGrossMonthlyOngoing,
      input.expectedNetMonthlyOngoing,
      input.expectedAnnualPaceGross,
      input.expectedAnnualPaceNet,
      input.entersAum,
      input.showSeparateBase,
      input.requiresManualAmount,
      input.calculationBase,
      input.agreementVersionId,
      JSON.stringify(input.ruleSnapshot),
    ],
  );
  const created = rows[0];
  if (!created) {
    throw new Error('DEAL_INSERT_FAILED');
  }
  const deal = await findDealForUpdate(db, created.id);
  if (!deal) {
    throw new Error('DEAL_INSERT_FAILED');
  }
  return deal;
}

export async function markAbsorbed(
  db: Db,
  input: {
    dealId: string;
    absorbedOn: string;
    actualAmount: string;
    calculationBaseAmount: string | null;
    manualAmount: string | null;
    recognizedGrossScope: string;
    recognizedNetScope: string;
    recognizedGrossMonthlyOngoing: string;
    recognizedNetMonthlyOngoing: string;
    recognizedAnnualPaceGross: string;
    recognizedAnnualPaceNet: string;
    entersAum: boolean;
    showSeparateBase: boolean;
    requiresManualAmount: boolean;
    calculationBase: CalculationBase;
    agreementVersionId: string;
    ruleSnapshot: unknown;
  },
): Promise<DealRecord> {
  await db.query(
    `UPDATE deals SET
       absorbed_on = $2::date,
       actual_amount = $3,
       calculation_base_amount = $4,
       manual_amount = $5,
       recognized_gross_scope = $6,
       recognized_net_scope = $7,
       recognized_gross_monthly_ongoing = $8,
       recognized_net_monthly_ongoing = $9,
       recognized_annual_pace_gross = $10,
       recognized_annual_pace_net = $11,
       enters_aum = $12,
       show_separate_base = $13,
       requires_manual_amount = $14,
       calculation_base = $15,
       agreement_version_id = $16,
       rule_snapshot = $17::jsonb,
       deal_status = 'ABSORBED',
       reconciliation_status = 'PENDING_REVIEW',
       updated_at = now()
     WHERE id = $1`,
    [
      input.dealId,
      input.absorbedOn,
      input.actualAmount,
      input.calculationBaseAmount,
      input.manualAmount,
      input.recognizedGrossScope,
      input.recognizedNetScope,
      input.recognizedGrossMonthlyOngoing,
      input.recognizedNetMonthlyOngoing,
      input.recognizedAnnualPaceGross,
      input.recognizedAnnualPaceNet,
      input.entersAum,
      input.showSeparateBase,
      input.requiresManualAmount,
      input.calculationBase,
      input.agreementVersionId,
      JSON.stringify(input.ruleSnapshot),
    ],
  );
  const deal = await findDealForUpdate(db, input.dealId);
  if (!deal) {
    throw new Error('DEAL_UPDATE_FAILED');
  }
  return deal;
}

export async function updateSubmittedDeal(
  db: Db,
  input: {
    dealId: string;
    clientId: string;
    manufacturerId: string;
    productType: ProductType;
    dealDate: string;
    expectedAmount: string;
    calculationBaseAmount: string | null;
    manualAmount: string | null;
    expectedGrossScope: string;
    expectedNetScope: string;
    expectedGrossMonthlyOngoing: string;
    expectedNetMonthlyOngoing: string;
    expectedAnnualPaceGross: string;
    expectedAnnualPaceNet: string;
    entersAum: boolean;
    showSeparateBase: boolean;
    requiresManualAmount: boolean;
    calculationBase: CalculationBase;
    agreementVersionId: string;
    ruleSnapshot: unknown;
    note: string | null;
  },
): Promise<DealRecord> {
  await db.query(
    `UPDATE deals SET
       client_id = $2,
       manufacturer_id = $3,
       product_type = $4,
       deal_date = $5::date,
       expected_amount = $6,
       calculation_base_amount = $7,
       manual_amount = $8,
       expected_gross_scope = $9,
       expected_net_scope = $10,
       expected_gross_monthly_ongoing = $11,
       expected_net_monthly_ongoing = $12,
       expected_annual_pace_gross = $13,
       expected_annual_pace_net = $14,
       enters_aum = $15,
       show_separate_base = $16,
       requires_manual_amount = $17,
       calculation_base = $18,
       agreement_version_id = $19,
       rule_snapshot = $20::jsonb,
       note = $21,
       updated_at = now()
     WHERE id = $1`,
    [
      input.dealId,
      input.clientId,
      input.manufacturerId,
      input.productType,
      input.dealDate,
      input.expectedAmount,
      input.calculationBaseAmount,
      input.manualAmount,
      input.expectedGrossScope,
      input.expectedNetScope,
      input.expectedGrossMonthlyOngoing,
      input.expectedNetMonthlyOngoing,
      input.expectedAnnualPaceGross,
      input.expectedAnnualPaceNet,
      input.entersAum,
      input.showSeparateBase,
      input.requiresManualAmount,
      input.calculationBase,
      input.agreementVersionId,
      JSON.stringify(input.ruleSnapshot),
      input.note,
    ],
  );
  const deal = await findDealForUpdate(db, input.dealId);
  if (!deal) {
    throw new Error('DEAL_UPDATE_FAILED');
  }
  return deal;
}

export async function updateSubmittedIdentity(
  db: Db,
  dealId: string,
  clientId: string,
  note: string | null,
): Promise<DealRecord> {
  await db.query(
    `UPDATE deals SET client_id = $2, note = $3, updated_at = now() WHERE id = $1`,
    [dealId, clientId, note],
  );
  const deal = await findDealForUpdate(db, dealId);
  if (!deal) {
    throw new Error('DEAL_UPDATE_FAILED');
  }
  return deal;
}

export async function correctAbsorbedSnapshot(
  db: Db,
  input: {
    dealId: string;
    actualAmount: string;
    calculationBaseAmount: string | null;
    manualAmount: string | null;
    recognizedGrossScope: string;
    recognizedNetScope: string;
    recognizedGrossMonthlyOngoing: string;
    recognizedNetMonthlyOngoing: string;
    recognizedAnnualPaceGross: string;
    recognizedAnnualPaceNet: string;
    entersAum: boolean;
    showSeparateBase: boolean;
    requiresManualAmount: boolean;
    calculationBase: CalculationBase;
    agreementVersionId: string;
    ruleSnapshot: unknown;
  },
): Promise<DealRecord> {
  await db.query(
    `UPDATE deals SET
       actual_amount = $2,
       calculation_base_amount = $3,
       manual_amount = $4,
       recognized_gross_scope = $5,
       recognized_net_scope = $6,
       recognized_gross_monthly_ongoing = $7,
       recognized_net_monthly_ongoing = $8,
       recognized_annual_pace_gross = $9,
       recognized_annual_pace_net = $10,
       enters_aum = $11,
       show_separate_base = $12,
       requires_manual_amount = $13,
       calculation_base = $14,
       agreement_version_id = $15,
       rule_snapshot = $16::jsonb,
       updated_at = now()
     WHERE id = $1`,
    [
      input.dealId,
      input.actualAmount,
      input.calculationBaseAmount,
      input.manualAmount,
      input.recognizedGrossScope,
      input.recognizedNetScope,
      input.recognizedGrossMonthlyOngoing,
      input.recognizedNetMonthlyOngoing,
      input.recognizedAnnualPaceGross,
      input.recognizedAnnualPaceNet,
      input.entersAum,
      input.showSeparateBase,
      input.requiresManualAmount,
      input.calculationBase,
      input.agreementVersionId,
      JSON.stringify(input.ruleSnapshot),
    ],
  );
  const deal = await findDealForUpdate(db, input.dealId);
  if (!deal) {
    throw new Error('DEAL_UPDATE_FAILED');
  }
  return deal;
}

export interface Phase4Columns {
  productId: string | null;
  variantId: string | null;
  dealKindId: string | null;
  assetId: string | null;
  investmentTrackId?: string | null;
  inheritanceOrigin?: string | null;
  calculationSnapshot: unknown;
}

export async function savePhase4(db: Db, dealId: string, input: Phase4Columns): Promise<void> {
  await db.query(
    `UPDATE deals SET
       product_id = $2,
       variant_id = $3,
       deal_kind_id = $4,
       asset_id = $5,
       investment_track_id = COALESCE($6, investment_track_id),
       inheritance_origin = $7,
       calculation_snapshot = $8::jsonb,
       updated_at = now()
     WHERE id = $1`,
    [
      dealId,
      input.productId,
      input.variantId,
      input.dealKindId,
      input.assetId,
      input.investmentTrackId ?? null,
      input.inheritanceOrigin ?? null,
      JSON.stringify(input.calculationSnapshot),
    ],
  );
}

export async function setReceivedAgorot(db: Db, dealId: string, receivedAgorot: string): Promise<void> {
  await db.query(`UPDATE deals SET received_agorot = $2, updated_at = now() WHERE id = $1`, [dealId, receivedAgorot]);
}

export async function markClientLeft(db: Db, dealId: string): Promise<void> {
  await db.query(`UPDATE deals SET deal_status = 'CHURNED', updated_at = now() WHERE id = $1`, [dealId]);
}

export interface CommissionLineRecord {
  id: string;
  dealId: string;
  kind: 'scope' | 'trailing' | 'clawback';
  amountAgorot: string;
  netAgorot: string;
  sourceLineId: string | null;
  leftOn: string | null;
  clawbackSnapshot: unknown;
}

export async function listCommissionLines(db: Db, dealId?: string): Promise<CommissionLineRecord[]> {
  const rows = await queryRows<{
    id: string;
    deal_id: string;
    kind: 'scope' | 'trailing' | 'clawback';
    amount_agorot: string;
    net_agorot: string;
    source_line_id: string | null;
    left_on: string | null;
    clawback_snapshot: unknown;
  }>(
    db,
    `SELECT id, deal_id, kind, amount_agorot::text, net_agorot::text, source_line_id, left_on, clawback_snapshot
     FROM commission_lines
     ${dealId ? 'WHERE deal_id = $1' : ''}
     ORDER BY created_at, id`,
    dealId ? [dealId] : [],
  );
  return rows.map((row) => ({
    id: row.id,
    dealId: row.deal_id,
    kind: row.kind,
    amountAgorot: row.amount_agorot,
    netAgorot: row.net_agorot,
    sourceLineId: row.source_line_id,
    leftOn: row.left_on == null ? null : String(row.left_on).slice(0, 10),
    clawbackSnapshot: row.clawback_snapshot,
  }));
}

export async function upsertEarnedLine(
  db: Db,
  input: { tenantId: string; dealId: string; kind: 'scope' | 'trailing'; amountAgorot: bigint; netAgorot: bigint },
): Promise<string> {
  const existing = await queryRows<{ id: string }>(
    db,
    `SELECT id FROM commission_lines WHERE deal_id = $1 AND kind = $2`,
    [input.dealId, input.kind],
  );
  if (existing[0]) {
    await db.query(`UPDATE commission_lines SET amount_agorot = $2, net_agorot = $3 WHERE id = $1`, [
      existing[0].id,
      input.amountAgorot.toString(),
      input.netAgorot.toString(),
    ]);
    return existing[0].id;
  }
  const inserted = await queryRows<{ id: string }>(
    db,
    `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [input.tenantId, input.dealId, input.kind, input.amountAgorot.toString(), input.netAgorot.toString()],
  );
  const row = inserted[0];
  if (!row) throw new Error('LINE_INSERT_FAILED');
  return row.id;
}

export async function insertClawbackLine(
  db: Db,
  input: {
    tenantId: string;
    dealId: string;
    amountAgorot: bigint;
    netAgorot: bigint;
    sourceLineId: string;
    leftOn: string;
    clawbackSnapshot: unknown;
  },
): Promise<CommissionLineRecord> {
  const inserted = await queryRows<{ id: string }>(
    db,
    `INSERT INTO commission_lines (
       tenant_id, deal_id, kind, amount_agorot, net_agorot, source_line_id, left_on, clawback_snapshot
     ) VALUES ($1, $2, 'clawback', $3, $4, $5, $6::date, $7::jsonb)
     RETURNING id`,
    [
      input.tenantId,
      input.dealId,
      input.amountAgorot.toString(),
      input.netAgorot.toString(),
      input.sourceLineId,
      input.leftOn,
      JSON.stringify(input.clawbackSnapshot),
    ],
  );
  const id = inserted[0]?.id;
  if (!id) throw new Error('LINE_INSERT_FAILED');
  const lines = await listCommissionLines(db, input.dealId);
  const line = lines.find((item) => item.id === id);
  if (!line) throw new Error('LINE_INSERT_FAILED');
  return line;
}

export async function updateReconciliation(
  db: Db,
  dealId: string,
  status: 'PENDING_REVIEW' | 'MATCHED' | 'DISCREPANCY',
  note: string | null,
): Promise<DealRecord> {
  await db.query(
    `UPDATE deals
     SET reconciliation_status = $2, note = $3, updated_at = now()
     WHERE id = $1`,
    [dealId, status, note],
  );
  const deal = await findDealForUpdate(db, dealId);
  if (!deal) {
    throw new Error('DEAL_UPDATE_FAILED');
  }
  return deal;
}
