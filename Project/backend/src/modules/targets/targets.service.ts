import {
  recruitmentCardExplanation,
  targetMetricExplanation,
} from '../../../../shared/explanations.js';
import { labels } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { memoKeys, memoized } from '../dashboard/dashboard.memo.js';
import { isProductType, listProducts, PRODUCT_LABELS, type ProductType } from '../commission/catalog.js';
import { agorotToNumeric, formatAgorotWords, shekelsToAgorot } from '../commission/money.js';
import { hebrewMonthLabel, jerusalemToday, monthBounds } from '../dashboard/dates.js';
import { estimateOn } from '../expected/expected.service.js';
import { loadGroupProgress, totalGroup, type TargetGroupView } from './targets.groups.js';
import type { DepositKind } from '../expected/expected.rules.js';
import { previousMonth, progress, sumActuals, sumPipeline, type ActualSlice, type PipelineSlice } from './targets.math.js';

const text = labels.monthlyTargets;

export interface TargetInput {
  month: string;
  productType: ProductType | null;
  oneTimeShekels: string;
  monthlyShekels: string;
  commissionShekels: string;
}

export interface MetricView {
  targetAgorot: number;
  actualAgorot: number;
  pipelineAgorot: number;
  targetLabel: string;
  actualLabel: string;
  pipelineLabel: string;
  percent: number;
  bar: number;
  defined: boolean;
  explanation: string;
}

export interface TargetRowView {
  productType: ProductType | null;
  productLabel: string;
  oneTime: MetricView;
  monthly: MetricView;
  commission: MetricView;
}

export interface TargetsView {
  month: string;
  monthKey: string;
  monthLabel: string;
  isCurrentMonth: boolean;
  products: Array<{ productType: ProductType; label: string }>;
  rows: TargetRowView[];
  groups: TargetGroupView[];
  total: TargetGroupView;
}

interface TargetDb {
  product_type: string | null;
  one_time_target_agorot: string;
  monthly_target_agorot: string;
  commission_target_agorot: string;
}

interface ActualDb {
  product_type: string | null;
  absorbed_on: string;
  archived: boolean;
  one_time: string;
  monthly: string;
  commission: string;
}

interface PipelineDb {
  product_type: string;
  deposit_kind: DepositKind;
  expected_amount_agorot: string;
  expected_date: string;
  status: 'expected' | 'in_progress';
  company_id: string;
  client_id: string;
  deal_kind_id: string | null;
  inheritance_origin: string | null;
  archived: boolean;
}

function monthStart(month: string): string {
  if (/^\d{4}-\d{2}$/.test(month)) return `${month}-01`;
  if (/^\d{4}-\d{2}-01$/.test(month)) return month;
  throw new DomainError('BAD_MONTH', 'חודש לא תקין');
}

function monthEnd(start: string): string {
  const bounds = monthBounds(Number(start.slice(0, 4)), Number(start.slice(5, 7)));
  return bounds.end;
}

function agorot(value: string | number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function words(value: number): string {
  return formatAgorotWords(BigInt(value));
}

function nonNegative(shekels: string): string {
  const amount = shekelsToAgorot(shekels);
  if (amount < 0n) throw new DomainError('DEPOSIT_REQUIRED');
  return amount.toString();
}

function metric(name: string, actual: number, target: number, pipeline: number, period: string): MetricView {
  const state = progress(actual, target);
  const actualLabel = words(actual);
  const targetLabel = words(target);
  const pipelineLabel = words(pipeline);
  return {
    targetAgorot: target,
    actualAgorot: actual,
    pipelineAgorot: pipeline,
    targetLabel,
    actualLabel,
    pipelineLabel,
    percent: state.percent,
    bar: state.bar,
    defined: state.defined,
    explanation: targetMetricExplanation({
      name,
      actual: actualLabel,
      target: targetLabel,
      pipeline: pipelineLabel,
      defined: state.defined,
      period,
    }),
  };
}

async function slices(db: Db, start: string, end: string): Promise<{ actuals: ActualSlice[]; pipeline: PipelineSlice[] }> {
  const actuals = await memoized(memoKeys.recruitActuals(start, end), () => queryRows<ActualDb>(
    db,
    `SELECT
       d.product_type,
       d.absorbed_on::text AS absorbed_on,
       (c.archived_at IS NOT NULL) AS archived,
       COALESCE(NULLIF(d.calculation_snapshot #>> '{deposit,oneTimeAgorot}', '')::bigint, 0)::text AS one_time,
       COALESCE(NULLIF(d.calculation_snapshot #>> '{deposit,monthlyAgorot}', '')::bigint, 0)::text AS monthly,
       (
         COALESCE(NULLIF(d.calculation_snapshot #>> '{amounts,scopeNetAgorot}', '')::bigint, 0)
         + COALESCE(NULLIF(d.calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}', '')::bigint, 0)
       )::text AS commission
     FROM deals d
     JOIN clients c ON c.id = d.client_id
     WHERE d.deal_status = 'ABSORBED'
       AND d.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND d.absorbed_on >= $1::date
       AND d.absorbed_on < $2::date`,
    [start, end],
  ));
  const open = await memoized(memoKeys.recruitOpen(start, end), () => queryRows<PipelineDb>(
    db,
    `SELECT
       e.product_type,
       e.deposit_kind,
       e.expected_amount_agorot::text,
       e.expected_date::text AS expected_date,
       e.status,
       e.company_id,
       e.client_id,
       e.deal_kind_id,
       e.inheritance_origin,
       (c.archived_at IS NOT NULL) AS archived
     FROM expected_deals e
     JOIN clients c ON c.id = e.client_id
     WHERE e.status IN ('expected', 'in_progress')
       AND e.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND e.expected_date >= $1::date
       AND e.expected_date < $2::date`,
    [start, end],
  ));
  const pipeline: PipelineSlice[] = [];
  for (const row of open) {
    let commissionAgorot = 0;
    if (!row.archived && isProductType(row.product_type)) {
      try {
        const estimate = await estimateOn(db, {
          companyId: row.company_id,
          productType: row.product_type,
          depositKind: row.deposit_kind,
          amountShekels: agorotToNumeric(BigInt(row.expected_amount_agorot)),
          expectedDate: row.expected_date,
          clientId: row.client_id,
          ...(row.deal_kind_id ? { dealKindId: row.deal_kind_id } : {}),
          ...(row.inheritance_origin ? { inheritanceOrigin: row.inheritance_origin } : {}),
        });
        commissionAgorot = estimate.commissionAgorot;
      } catch {
        commissionAgorot = 0;
      }
    }
    pipeline.push({
      expectedDate: row.expected_date,
      status: row.status,
      archived: row.archived,
      productType: row.product_type,
      depositKind: row.deposit_kind,
      amountAgorot: agorot(row.expected_amount_agorot),
      commissionAgorot,
    });
  }
  return {
    actuals: actuals.map((row) => ({
      absorbedOn: row.absorbed_on,
      archived: row.archived,
      productType: row.product_type,
      oneTimeAgorot: agorot(row.one_time),
      monthlyAgorot: agorot(row.monthly),
      commissionAgorot: agorot(row.commission),
    })),
    pipeline,
  };
}

function rowView(
  productType: ProductType | null,
  saved: TargetDb | undefined,
  data: { actuals: ActualSlice[]; pipeline: PipelineSlice[] },
  start: string,
  end: string,
  period: string,
  showPipeline: boolean,
): TargetRowView {
  const actual = sumActuals(data.actuals, start, end, productType);
  const pipeline = sumPipeline(data.pipeline, start, end, productType);
  const pipe = (value: number) => (showPipeline ? value : 0);
  return {
    productType,
    productLabel: productType ? PRODUCT_LABELS[productType] : text.overall,
    oneTime: metric(text.oneTime, actual.oneTimeAgorot, agorot(saved?.one_time_target_agorot ?? 0), pipe(pipeline.oneTimeAgorot), period),
    monthly: metric(text.monthly, actual.monthlyAgorot, agorot(saved?.monthly_target_agorot ?? 0), pipe(pipeline.monthlyAgorot), period),
    commission: metric(
      text.commission,
      actual.commissionAgorot,
      agorot(saved?.commission_target_agorot ?? 0),
      pipe(pipeline.commissionAgorot),
      period,
    ),
  };
}

async function buildView(db: Db, start: string): Promise<TargetsView> {
  const end = monthEnd(start);
  const today = jerusalemToday();
  const current = `${today.slice(0, 7)}-01`;
  const saved = await queryRows<TargetDb>(
    db,
    `SELECT product_type, one_time_target_agorot::text, monthly_target_agorot::text, commission_target_agorot::text
     FROM monthly_targets
     WHERE month = $1::date
       AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
    [start],
  );
  const data = await slices(db, start, end);
  const period = hebrewMonthLabel(Number(start.slice(0, 4)), Number(start.slice(5, 7)));
  const showPipeline = start === current;
  const products = new Set<ProductType>();
  for (const row of saved) if (row.product_type && isProductType(row.product_type)) products.add(row.product_type);
  for (const row of data.actuals) if (!row.archived && row.productType && isProductType(row.productType)) products.add(row.productType);
  for (const row of data.pipeline) if (!row.archived && row.productType && isProductType(row.productType)) products.add(row.productType);
  const overall = saved.find((row) => row.product_type == null);
  const rows = [
    rowView(null, overall, data, start, end, period, showPipeline),
    ...[...products].sort().map((productType) =>
      rowView(
        productType,
        saved.find((row) => row.product_type === productType),
        data,
        start,
        end,
        period,
        showPipeline,
      ),
    ),
  ];
  const groups = await loadGroupProgress(db, start, end);
  return {
    month: start,
    monthKey: start.slice(0, 7),
    monthLabel: period,
    isCurrentMonth: showPipeline,
    products: listProducts(),
    rows,
    groups,
    total: totalGroup(groups),
  };
}

export async function getTargets(tenantId: string, month: string): Promise<TargetsView> {
  const start = monthStart(month);
  return withTenantTransaction(tenantId, (db) => buildView(db, start));
}

async function upsert(db: Db, tenantId: string, start: string, productType: string | null, amounts: [string, string, string]) {
  const existing = await queryRows<{ id: string }>(
    db,
    `SELECT id FROM monthly_targets
     WHERE month = $1::date AND product_type IS NOT DISTINCT FROM $2
       AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
    [start, productType],
  );
  if (existing[0]) {
    await db.query(
      `UPDATE monthly_targets
       SET one_time_target_agorot = $2, monthly_target_agorot = $3, commission_target_agorot = $4, updated_at = now()
       WHERE id = $1`,
      [existing[0].id, amounts[0], amounts[1], amounts[2]],
    );
    return;
  }
  await db.query(
    `INSERT INTO monthly_targets (
       tenant_id, month, product_type, one_time_target_agorot, monthly_target_agorot, commission_target_agorot
     ) VALUES ($1, $2::date, $3, $4, $5, $6)`,
    [tenantId, start, productType, amounts[0], amounts[1], amounts[2]],
  );
}

export async function saveTargets(tenantId: string, input: TargetInput): Promise<TargetsView> {
  const start = monthStart(input.month);
  if (input.productType != null && !isProductType(input.productType)) throw new DomainError('PRODUCT_NOT_FOUND');
  const amounts: [string, string, string] = [
    nonNegative(input.oneTimeShekels),
    nonNegative(input.monthlyShekels),
    nonNegative(input.commissionShekels),
  ];
  return withTenantTransaction(tenantId, async (db) => {
    await upsert(db, tenantId, start, input.productType, amounts);
    return buildView(db, start);
  });
}

export async function copyPreviousTargets(tenantId: string, month: string): Promise<TargetsView & { copied: number; message: string }> {
  const start = monthStart(month);
  const previous = previousMonth(start);
  return withTenantTransaction(tenantId, async (db) => {
    const rows = await queryRows<TargetDb>(
      db,
      `SELECT product_type, one_time_target_agorot::text, monthly_target_agorot::text, commission_target_agorot::text
       FROM monthly_targets
       WHERE month = $1::date
         AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
      [previous],
    );
    for (const row of rows) {
      await upsert(db, tenantId, start, row.product_type, [
        row.one_time_target_agorot,
        row.monthly_target_agorot,
        row.commission_target_agorot,
      ]);
    }
    const view = await buildView(db, start);
    return {
      ...view,
      copied: rows.length,
      message: rows.length > 0 ? text.copied : text.nothingToCopy,
    };
  });
}

export async function recruitmentSummary(db: Db, monthStartDate: string, monthEndDate: string) {
  const groups = await loadGroupProgress(db, monthStartDate, monthEndDate);
  const total = totalGroup(groups);
  const data = await slices(db, monthStartDate, monthEndDate);
  const pipeline = sumPipeline(data.pipeline, monthStartDate, monthEndDate, null);
  const actualAgorot = Math.round(total.actual * 100);
  const target = Math.round(total.target * 100);
  const actualLabel = words(actualAgorot);
  const targetLabel = words(target);
  const pipelineLabel = words(pipeline.oneTimeAgorot);
  return {
    valueShekels: total.actual,
    targetShekels: total.target,
    remainingShekels: total.remaining,
    percent: total.percent,
    defined: total.defined,
    note: total.defined ? `${total.percent}% · יעד ${targetLabel}` : text.undefined,
    explanation: recruitmentCardExplanation({
      actual: actualLabel,
      target: targetLabel,
      pipeline: pipelineLabel,
      defined: total.defined,
    }),
    groups,
  };
}

export async function saveRevenueTarget(tenantId: string, month: string, shekels: string): Promise<{ month: string; targetShekels: number }> {
  const start = monthStart(month);
  const target = nonNegative(shekels);
  return withTenantTransaction(tenantId, async (db) => {
    await db.query(
      `INSERT INTO monthly_revenue_targets (tenant_id, month, target_agorot)
       VALUES ($1, $2::date, $3)
       ON CONFLICT (tenant_id, month)
       DO UPDATE SET target_agorot = EXCLUDED.target_agorot, updated_at = now()`,
      [tenantId, start, target],
    );
    return { month: start.slice(0, 7), targetShekels: Number(target) / 100 };
  });
}

export async function saveQuietDays(tenantId: string, days: number): Promise<{ quietDays: number }> {
  return withTenantTransaction(tenantId, async (db) => {
    await db.query(
      `UPDATE tenants SET quiet_contact_days = $2 WHERE id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
      [tenantId, days],
    );
    return { quietDays: days };
  });
}
