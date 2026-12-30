import {
  pipelineAmountExplanation,
  pipelineCommissionExplanation,
  pipelineTotalAmountExplanation,
  pipelineTotalCommissionExplanation,
} from '../../../../shared/explanations.js';
import { labels } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { isProductType, PRODUCT_LABELS, type ProductType } from '../commission/catalog.js';
import { agorotToNumeric, formatAgorotWords, shekelsToAgorot } from '../commission/money.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { priceDeal } from '../deals/deals.pricing.js';
import { issuanceFeeProblem } from '../deals/deals.quote.js';
import { absorbDealOn, createDealOn } from '../deals/deals.service.js';
import * as clientsModel from '../clients/clients.model.js';
import * as assetsModel from '../assets/assets.model.js';
import { createAssetDraft } from '../assets/assets.rules.js';
import { DEFAULT_PAGE_LIMIT } from '../pagination.js';
import { chooseLegacyCode, totalsByStatus, type DepositKind, type ExpectedStatus } from './expected.rules.js';

const text = labels.expectedDeals;

export interface EstimateInput {
  companyId: string;
  productId?: string | undefined;
  productType?: ProductType | undefined;
  depositKind: DepositKind;
  amountShekels: string;
  expectedDate: string;
  clientId?: string | undefined;
  issuanceFeePct?: string | number | null | undefined;
  dealKindId?: string | undefined;
  inheritanceOrigin?: string | null | undefined;
}

export interface EstimateView {
  ready: boolean;
  warning: string | null;
  productType: ProductType;
  productLabel: string;
  scopeGrossAgorot: number | null;
  scopeNetAgorot: number | null;
  ongoingAgorot: number | null;
  commissionAgorot: number;
  scopeLabel: string | null;
  ongoingLabel: string | null;
  commissionLabel: string;
  scopeExplanation: string;
  ongoingExplanation: string | null;
  commissionExplanation: string;
  trailingLabel: string | null;
  trailingExplanation: string | null;
}

export interface ExpectedDealView {
  id: string;
  clientId: string;
  clientName: string;
  companyId: string;
  companyName: string;
  fromCompanyId: string | null;
  fromCompanyName: string | null;
  productType: ProductType;
  productLabel: string;
  depositKind: DepositKind;
  depositLabel: string;
  expectedDate: string;
  expectedAmountAgorot: number;
  expectedAmountLabel: string;
  amountExplanation: string;
  status: ExpectedStatus;
  statusLabel: string;
  readOnly: boolean;
  actualAmountAgorot: number | null;
  actualAmountLabel: string | null;
  scopeNetAgorot: number | null;
  ongoingAgorot: number | null;
  commissionAgorot: number;
  scopeLabel: string | null;
  ongoingLabel: string | null;
  commissionLabel: string;
  scopeExplanation: string;
  ongoingExplanation: string | null;
  commissionExplanation: string;
  warning: string | null;
  linkedDealId: string | null;
  notes: string | null;
}

export interface StatusTotal {
  status: ExpectedStatus;
  label: string;
  count: number;
  amountAgorot: number;
  amountLabel: string;
  amountExplanation: string;
  commissionAgorot: number;
  commissionLabel: string;
  commissionExplanation: string;
}

interface DbRow {
  id: string;
  client_id: string;
  client_name: string;
  archived_at: string | null;
  company_id: string;
  company_name: string;
  from_company_id: string | null;
  from_company_name: string | null;
  product_type: string;
  deposit_kind: DepositKind;
  expected_amount_agorot: string;
  expected_date: string;
  status: ExpectedStatus;
  actual_amount_agorot: string | null;
  linked_deal_id: string | null;
  notes: string | null;
  issuance_fee_pct: string | null;
  deal_kind_id: string | null;
  inheritance_origin: string | null;
  calculation_snapshot: unknown;
}

function agorotNumber(value: string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) return null;
  return parsed;
}

function moneyLabel(agorot: number | null): string | null {
  return agorot == null ? null : formatAgorotWords(BigInt(agorot));
}

function depositFields(kind: DepositKind, amount: string) {
  if (kind === 'one_time') {
    return { depositType: 'one_time' as const, oneTimeAmount: amount, aumAmount: amount };
  }
  return { depositType: 'monthly' as const, monthlyDeposit: amount, aumAmount: '0' };
}

async function legacyCodesForProduct(db: Db, productId: string): Promise<string[]> {
  const rows = await queryRows<{ legacy_code: string }>(
    db,
    `SELECT legacy_code FROM product_legacy_codes WHERE product_id = $1`,
    [productId],
  );
  return rows.map((row) => row.legacy_code);
}

async function resolveProductType(db: Db, input: EstimateInput): Promise<ProductType> {
  if (input.productType && isProductType(input.productType)) return input.productType;
  if (!input.productId) throw new DomainError('PRODUCT_NOT_FOUND');
  const chosen = chooseLegacyCode(await legacyCodesForProduct(db, input.productId), input.depositKind);
  if (!chosen) throw new DomainError('PRODUCT_NOT_FOUND');
  return chosen;
}

function snapshotMoney(snapshot: unknown, path: 'scopeNetAgorot' | 'ongoingAnnualGrossAgorot' | 'scopeGrossAgorot'): number | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const amounts = (snapshot as { amounts?: Record<string, string | null> }).amounts;
  return agorotNumber(amounts?.[path] ?? null);
}

export async function estimateOn(db: Db, input: EstimateInput): Promise<EstimateView> {
  const productType = await resolveProductType(db, input);
  const amount = agorotToNumeric(shekelsToAgorot(input.amountShekels));
  const priced = await priceDeal(db, {
    productType,
    manufacturerId: input.companyId,
    dealDate: input.expectedDate,
    ...(input.clientId ? { clientId: input.clientId } : {}),
    ...depositFields(input.depositKind, amount),
    ...(input.issuanceFeePct != null && input.issuanceFeePct !== '' ? { issuanceFeePct: input.issuanceFeePct } : {}),
    ...(input.dealKindId ? { dealKindId: input.dealKindId } : {}),
    ...(input.inheritanceOrigin ? { inheritanceOrigin: input.inheritanceOrigin } : {}),
  });
  const figures = priced.quote.figures;
  const scopeGrossAgorot = agorotNumber(figures.scopeGrossAgorot);
  const scopeNetAgorot = agorotNumber(figures.scopeNetAgorot);
  const ongoingAgorot = agorotNumber(figures.ongoingAnnualGrossAgorot);
  const warning =
    priced.quote.ready && (scopeNetAgorot != null || ongoingAgorot != null)
      ? null
      : (priced.quote.message ??
        (input.depositKind === 'monthly' ? labels.deposits.noMonthlyRule : labels.deposits.noOneTimeRule));
  const scopeLabel = moneyLabel(scopeNetAgorot);
  const ongoingLabel = moneyLabel(ongoingAgorot);
  const commissionAgorot = (scopeNetAgorot ?? 0) + (ongoingAgorot ?? 0);
  const commissionLabel = moneyLabel(commissionAgorot) ?? formatAgorotWords(0n);
  const scopeExplanation = priced.quote.explanations.scope ?? warning ?? labels.noRule;
  // Pension contribution and non-pension monthly deposits are paid once as scope.
  // Null means there is no separate ongoing line to show (avoid double counting).
  const ongoingExplanation: string | null =
    priced.quote.figures.pensionOneTime || ongoingAgorot == null
      ? null
      : priced.quote.explanations.ongoingAnnual ?? warning ?? labels.deposits.noMonthlyRule;
  return {
    ready: warning == null || (priced.quote.ready && priced.quote.appointmentRule != null),
    warning,
    productType,
    productLabel: PRODUCT_LABELS[productType],
    scopeGrossAgorot,
    scopeNetAgorot,
    ongoingAgorot,
    commissionAgorot,
    scopeLabel,
    ongoingLabel,
    commissionLabel,
    scopeExplanation,
    ongoingExplanation,
    commissionExplanation: pipelineCommissionExplanation({ scope: scopeLabel, ongoing: ongoingLabel, warning }),
    trailingLabel: moneyLabel(agorotNumber(figures.trailingMonthlyNetAgorot)),
    trailingExplanation: priced.quote.appointmentRule ?? priced.quote.explanations.trailingMonthly,
  };
}

export async function estimateExpected(tenantId: string, input: EstimateInput): Promise<EstimateView> {
  return withTenantTransaction(tenantId, (db) => estimateOn(db, input));
}

const LIST_SQL = `
  SELECT
    e.id,
    e.client_id,
    c.full_name AS client_name,
    c.archived_at::text AS archived_at,
    e.company_id,
    target.name_he AS company_name,
    e.from_company_id,
    source.name_he AS from_company_name,
    e.product_type,
    e.deposit_kind,
    e.expected_amount_agorot::text,
    e.expected_date::text AS expected_date,
    e.status,
    e.actual_amount_agorot::text,
    e.linked_deal_id,
    e.notes,
    e.issuance_fee_pct::text AS issuance_fee_pct,
    e.deal_kind_id,
    e.inheritance_origin,
    d.calculation_snapshot
  FROM expected_deals e
  JOIN clients c ON c.id = e.client_id
  JOIN manufacturers target ON target.id = e.company_id
  LEFT JOIN manufacturers source ON source.id = e.from_company_id
  LEFT JOIN deals d ON d.id = e.linked_deal_id
  WHERE e.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
`;

async function loadRows(db: Db): Promise<DbRow[]> {
  return queryRows<DbRow>(db, `${LIST_SQL} ORDER BY e.expected_date, c.full_name, e.id`);
}

async function presentRow(db: Db, row: DbRow): Promise<ExpectedDealView> {
  const expectedAmountAgorot = agorotNumber(row.expected_amount_agorot) ?? 0;
  const actualAmountAgorot = agorotNumber(row.actual_amount_agorot);
  let scopeNetAgorot: number | null = null;
  let ongoingAgorot: number | null = null;
  let scopeExplanation: string = labels.noRule;
  let ongoingExplanation: string | null = labels.deposits.noMonthlyRule;
  let warning: string | null = null;
  if (row.status === 'executed') {
    scopeNetAgorot = snapshotMoney(row.calculation_snapshot, 'scopeNetAgorot');
    ongoingAgorot = snapshotMoney(row.calculation_snapshot, 'ongoingAnnualGrossAgorot');
    scopeExplanation = pipelineCommissionExplanation({
      scope: moneyLabel(scopeNetAgorot),
      ongoing: null,
      warning: null,
    });
    ongoingExplanation = pipelineCommissionExplanation({
      scope: null,
      ongoing: moneyLabel(ongoingAgorot),
      warning: null,
    });
  } else if (isProductType(row.product_type)) {
    try {
      const estimate = await estimateOn(db, {
        companyId: row.company_id,
        productType: row.product_type,
        depositKind: row.deposit_kind,
        amountShekels: agorotToNumeric(BigInt(expectedAmountAgorot)),
        expectedDate: row.expected_date,
        clientId: row.client_id,
        ...(row.issuance_fee_pct ? { issuanceFeePct: row.issuance_fee_pct } : {}),
        ...(row.deal_kind_id ? { dealKindId: row.deal_kind_id } : {}),
        ...(row.inheritance_origin ? { inheritanceOrigin: row.inheritance_origin } : {}),
      });
      scopeNetAgorot = estimate.scopeNetAgorot;
      ongoingAgorot = estimate.ongoingAgorot;
      scopeExplanation = estimate.scopeExplanation;
      ongoingExplanation = estimate.ongoingExplanation;
      warning = estimate.warning;
    } catch (error) {
      warning = error instanceof DomainError ? hebrewQuoteError(error) : labels.noRule;
    }
  }
  const commissionAgorot = (scopeNetAgorot ?? 0) + (ongoingAgorot ?? 0);
  const expectedAmountLabel = moneyLabel(expectedAmountAgorot) ?? formatAgorotWords(0n);
  const commissionLabel = moneyLabel(commissionAgorot) ?? formatAgorotWords(0n);
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    companyId: row.company_id,
    companyName: row.company_name,
    fromCompanyId: row.from_company_id,
    fromCompanyName: row.from_company_name,
    productType: isProductType(row.product_type) ? row.product_type : 'SAVINGS',
    productLabel: isProductType(row.product_type) ? PRODUCT_LABELS[row.product_type] : row.product_type,
    depositKind: row.deposit_kind,
    depositLabel: row.deposit_kind === 'monthly' ? labels.deposits.typeMonthly : labels.deposits.typeOneTime,
    expectedDate: row.expected_date,
    expectedAmountAgorot,
    expectedAmountLabel,
    amountExplanation: pipelineAmountExplanation(expectedAmountLabel),
    status: row.status,
    statusLabel: text.status[row.status],
    readOnly: row.status === 'executed' || row.status === 'cancelled',
    actualAmountAgorot,
    actualAmountLabel: moneyLabel(actualAmountAgorot),
    scopeNetAgorot,
    ongoingAgorot,
    commissionAgorot,
    scopeLabel: moneyLabel(scopeNetAgorot),
    ongoingLabel: moneyLabel(ongoingAgorot),
    commissionLabel,
    scopeExplanation,
    ongoingExplanation,
    commissionExplanation: pipelineCommissionExplanation({
      scope: moneyLabel(scopeNetAgorot),
      ongoing: moneyLabel(ongoingAgorot),
      warning,
    }),
    warning,
    linkedDealId: row.linked_deal_id,
    notes: row.notes,
  };
}

function hebrewQuoteError(error: DomainError): string {
  if (error.message !== error.code) return error.message;
  if (error.code === 'NO_AGREEMENT') return 'אין גרסת הסכם בתוקף לתאריך שנבחר';
  if (error.code === 'QUOTE_BLOCKED') return labels.quoteBlocked;
  return labels.noRule;
}

function buildTotals(rows: DbRow[], views: ExpectedDealView[]): StatusTotal[] {
  const byId = new Map(views.map((view) => [view.id, view]));
  const totals = totalsByStatus(
    rows.map((row) => ({
      status: row.status,
      archived: row.archived_at != null,
      amountAgorot: agorotNumber(row.expected_amount_agorot) ?? 0,
      commissionAgorot: row.archived_at != null ? 0 : (byId.get(row.id)?.commissionAgorot ?? 0),
    })),
  );
  return (Object.keys(totals) as ExpectedStatus[]).map((status) => {
    const bucket = totals[status];
    const amountLabel = formatAgorotWords(BigInt(bucket.amountAgorot));
    const commissionLabel = formatAgorotWords(BigInt(bucket.commissionAgorot));
    return {
      status,
      label: text.status[status],
      count: bucket.count,
      amountAgorot: bucket.amountAgorot,
      amountLabel,
      amountExplanation: pipelineTotalAmountExplanation(amountLabel, text.status[status]),
      commissionAgorot: bucket.commissionAgorot,
      commissionLabel,
      commissionExplanation: pipelineTotalCommissionExplanation(commissionLabel, text.status[status]),
    };
  });
}

export async function listExpectedDeals(
  tenantId: string,
  query: { q?: string; status?: ExpectedStatus; limit?: number; offset?: number } = {},
): Promise<{ deals: ExpectedDealView[]; totals: StatusTotal[]; total: number; limit: number; offset: number }> {
  const limit = query.limit ?? DEFAULT_PAGE_LIMIT;
  const offset = query.offset ?? 0;
  return withTenantTransaction(tenantId, async (db) => {
    const rows = await loadRows(db);
    const needle = query.q?.trim().toLowerCase() ?? '';
    const searched = rows.filter((row) => {
      if (needle === '') return true;
      return [row.client_name, row.company_name, row.from_company_name, row.notes]
        .filter((value): value is string => value != null)
        .some((value) => value.toLowerCase().includes(needle));
    });
    const visible = searched.filter((row) => row.archived_at == null);
    const deals = [];
    for (const row of visible) deals.push(await presentRow(db, row));
    const filtered = query.status ? deals.filter((deal) => deal.status === query.status) : deals;
    return {
      deals: filtered.slice(offset, offset + limit),
      totals: buildTotals(searched, deals),
      total: filtered.length,
      limit,
      offset,
    };
  });
}

async function requireCompany(db: Db, id: string): Promise<void> {
  const rows = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE id = $1`, [id]);
  if (!rows[0]) throw new DomainError('MANUFACTURER_NOT_FOUND');
}

export interface NewExpectedDeal {
  clientId: string;
  companyId: string;
  fromCompanyId?: string | null | undefined;
  productId?: string | undefined;
  productType?: ProductType | undefined;
  depositKind: DepositKind;
  amountShekels: string;
  expectedDate: string;
  notes?: string | null | undefined;
  issuanceFeePct?: string | number | null | undefined;
  dealKindId?: string | undefined;
  inheritanceOrigin?: string | null | undefined;
}

export async function createExpectedDeal(tenantId: string, input: NewExpectedDeal): Promise<ExpectedDealView> {
  return withTenantTransaction(tenantId, async (db) => {
    const client = await clientsModel.findClient(db, input.clientId);
    if (!client || client.archivedAt) throw new DomainError(client ? 'CLIENT_ARCHIVED' : 'CLIENT_NOT_FOUND');
    await requireCompany(db, input.companyId);
    if (input.fromCompanyId) await requireCompany(db, input.fromCompanyId);
    const productType = await resolveProductType(db, input);
    if (productType === 'STRUCTURED') {
      const problem = issuanceFeeProblem(input.issuanceFeePct);
      if (problem) throw new DomainError('ISSUANCE_FEE', problem);
    }
    const amount = shekelsToAgorot(input.amountShekels);
    if (amount <= 0n) throw new DomainError('DEPOSIT_REQUIRED');
    const inserted = await queryRows<{ id: string }>(
      db,
      `INSERT INTO expected_deals (
         tenant_id, client_id, company_id, from_company_id, product_type, deposit_kind,
         expected_amount_agorot, expected_date, status, notes, issuance_fee_pct, deal_kind_id, inheritance_origin
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, 'expected', $9, $10, $11, $12)
       RETURNING id`,
      [
        tenantId,
        input.clientId,
        input.companyId,
        input.fromCompanyId ?? null,
        productType,
        input.depositKind,
        amount.toString(),
        input.expectedDate,
        input.notes?.trim() || null,
        input.issuanceFeePct == null || input.issuanceFeePct === '' ? null : String(input.issuanceFeePct),
        input.dealKindId ?? null,
        input.inheritanceOrigin ?? null,
      ],
    );
    const id = inserted[0]?.id;
    if (!id) throw new DomainError('EXPECTED_NOT_FOUND');
    const rows = await queryRows<DbRow>(db, `${LIST_SQL} AND e.id = $1`, [id]);
    const row = rows[0];
    if (!row) throw new DomainError('EXPECTED_NOT_FOUND');
    return presentRow(db, row);
  });
}

async function lockDeal(db: Db, id: string): Promise<DbRow> {
  const locked = await queryRows<{ id: string }>(db, `SELECT id FROM expected_deals WHERE id = $1 FOR UPDATE`, [id]);
  if (!locked[0]) throw new DomainError('EXPECTED_NOT_FOUND');
  const rows = await queryRows<DbRow>(db, `${LIST_SQL} AND e.id = $1`, [id]);
  const row = rows[0];
  if (!row) throw new DomainError('EXPECTED_NOT_FOUND');
  return row;
}

async function insertHolding(db: Db, tenantId: string, row: DbRow, amountAgorot: bigint): Promise<string> {
  const today = jerusalemToday();
  const openedOn = row.expected_date <= today ? row.expected_date : today;
  const products = await queryRows<{ id: string; name_he: string; active: boolean }>(
    db,
    `SELECT p.id, p.name_he, p.active
     FROM product_legacy_codes c
     JOIN products p ON p.id = c.product_id
     WHERE c.legacy_code = $1
       AND c.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND p.tenant_id = c.tenant_id
     ORDER BY p.id`,
    [row.product_type],
  );
  const product = products[0];
  if (!product) throw new DomainError('PRODUCT_NOT_FOUND');
  const variants =
    row.deposit_kind === 'monthly'
      ? await queryRows<{ id: string }>(
          db,
          `SELECT id FROM product_variants WHERE product_id = $1 AND name_he = 'הפקדות שוטפות'`,
          [product.id],
        )
      : [];
  const variantId = variants[0]?.id ?? null;
  const drafted = createAssetDraft({
    clientId: row.client_id,
    product: { id: product.id, nameHe: product.name_he, active: product.active },
    institution: { id: row.company_id },
    variant: variantId ? { id: variantId, productId: product.id } : null,
    variantId,
    trackName: null,
    managedByMe: true,
    openedOn,
    today,
    opening: {
      asOf: openedOn,
      balanceAgorot: Number(amountAgorot),
      ...(row.deposit_kind === 'monthly' ? { monthlyDepositAgorot: Number(amountAgorot) } : {}),
    },
  });
  const assetId = await assetsModel.insertAsset(db, tenantId, {
    ...drafted.asset,
    ...(row.deal_kind_id ? { dealKindId: row.deal_kind_id, inheritanceOrigin: row.inheritance_origin } : {}),
  });
  if (drafted.opening) await assetsModel.insertReading(db, tenantId, assetId, drafted.opening);
  return assetId;
}

export async function executeExpectedDeal(tenantId: string, id: string, actualShekels: string): Promise<ExpectedDealView> {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await lockDeal(db, id);
    if (row.status === 'executed' && row.linked_deal_id) return presentRow(db, row);
    if (row.status === 'cancelled') throw new DomainError('EXPECTED_CANCELLED', 'העסקה הצפויה בוטלה');
    if (row.status === 'executed') throw new DomainError('EXPECTED_LOCKED', text.readOnly);
    if (!isProductType(row.product_type)) throw new DomainError('PRODUCT_NOT_FOUND');
    const amount = shekelsToAgorot(actualShekels);
    if (amount <= 0n) throw new DomainError('DEPOSIT_REQUIRED');
    const amountText = agorotToNumeric(amount);
    const assetId = await insertHolding(db, tenantId, row, amount);
    const pricedInput = depositFields(row.deposit_kind, amountText);
    const created = await createDealOn(db, tenantId, {
      clientId: row.client_id,
      manufacturerId: row.company_id,
      productType: row.product_type,
      assetId,
      dealDate: row.expected_date,
      ...pricedInput,
      ...(row.issuance_fee_pct ? { issuanceFeePct: row.issuance_fee_pct } : {}),
      ...(row.deal_kind_id ? { dealKindId: row.deal_kind_id } : {}),
      ...(row.inheritance_origin ? { inheritanceOrigin: row.inheritance_origin } : {}),
    });
    await absorbDealOn(db, tenantId, created.id, {
      actualAmount: amountText,
      depositType: pricedInput.depositType,
      ...(pricedInput.depositType === 'one_time'
        ? { oneTimeAmount: amountText }
        : { monthlyDeposit: amountText }),
    });
    await db.query(
      `UPDATE expected_deals
       SET status = 'executed', actual_amount_agorot = $2, linked_deal_id = $3, updated_at = now()
       WHERE id = $1`,
      [id, amount.toString(), created.id],
    );
    const saved = await queryRows<DbRow>(db, `${LIST_SQL} AND e.id = $1`, [id]);
    const next = saved[0];
    if (!next) throw new DomainError('EXPECTED_NOT_FOUND');
    return presentRow(db, next);
  });
}

export async function cancelExpectedDeal(tenantId: string, id: string): Promise<ExpectedDealView> {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await lockDeal(db, id);
    if (row.status === 'cancelled') return presentRow(db, row);
    if (row.status === 'executed') throw new DomainError('EXPECTED_LOCKED', text.readOnly);
    const updated = await db.query(
      `UPDATE expected_deals
       SET status = 'cancelled', updated_at = now()
       WHERE id = $1
         AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
         AND status IN ('expected', 'in_progress')`,
      [id],
    );
    if ((updated.rowCount ?? 0) === 0) {
      const again = await lockDeal(db, id);
      if (again.status === 'cancelled') return presentRow(db, again);
      if (again.status === 'executed') throw new DomainError('EXPECTED_LOCKED', text.readOnly);
      throw new DomainError('EXPECTED_NOT_FOUND');
    }
    const saved = await queryRows<DbRow>(db, `${LIST_SQL} AND e.id = $1`, [id]);
    const next = saved[0];
    if (!next) throw new DomainError('EXPECTED_NOT_FOUND');
    return presentRow(db, next);
  });
}

export async function setExpectedStatus(
  tenantId: string,
  id: string,
  status: 'expected' | 'in_progress',
): Promise<ExpectedDealView> {
  return withTenantTransaction(tenantId, async (db) => {
    const row = await lockDeal(db, id);
    if (row.status === 'executed' || row.status === 'cancelled') {
      throw new DomainError('EXPECTED_LOCKED', text.readOnly);
    }
    await db.query(`UPDATE expected_deals SET status = $2, updated_at = now() WHERE id = $1`, [id, status]);
    const saved = await queryRows<DbRow>(db, `${LIST_SQL} AND e.id = $1`, [id]);
    const next = saved[0];
    if (!next) throw new DomainError('EXPECTED_NOT_FOUND');
    return presentRow(db, next);
  });
}
