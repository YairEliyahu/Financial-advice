import { queryRows, type Db } from '../../db/transaction.js';
import { toNumber } from '../../db/numbers.js';
import { memoKeys, memoized } from './dashboard.memo.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

export const COUNTS_AS_RAISE = `
  COALESCE(
    CASE
      WHEN jsonb_exists(d.calculation_snapshot, 'countsAsRaise')
        THEN (d.calculation_snapshot->>'countsAsRaise')::boolean
      ELSE NULL
    END,
    dk.counts_as_raise,
    true
  )
`;

export async function loadScopeNet(
  db: Db,
  start: string,
  end: string,
): Promise<{ scopeNet: number; clawback: number }> {
  return memoized(memoKeys.scope(start, end), async () => {
  const rows = await queryRows<{ scope_month: string; clawback_month: string }>(
    db,
    `SELECT
       (
         SELECT COALESCE(SUM(income.scope_agorot), 0)::numeric / 100
         FROM (
           SELECT
             CASE
               WHEN scope_line.net_agorot IS NOT NULL THEN scope_line.net_agorot
               ELSE ROUND(COALESCE(d.recognized_net_scope, 0) * 100)::bigint
             END AS scope_agorot
           FROM deals d
           JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
           LEFT JOIN LATERAL (
             SELECT SUM(cl.net_agorot)::bigint AS net_agorot
             FROM commission_lines cl
             WHERE cl.deal_id = d.id
               AND cl.tenant_id = ${TENANT}
               AND cl.kind = 'scope'
               AND cl.voided_at IS NULL
           ) scope_line ON true
           WHERE d.tenant_id = ${TENANT}
             AND d.deal_status = 'ABSORBED'
             AND d.absorbed_on >= $1::date
             AND d.absorbed_on < $2::date
             AND c.archive_reason IS DISTINCT FROM 'mistake'
         ) income
       )::text AS scope_month,
       (
         SELECT COALESCE(SUM(cl.net_agorot), 0)::numeric / 100
         FROM commission_lines cl
         JOIN deals d ON d.id = cl.deal_id
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         WHERE cl.tenant_id = ${TENANT}
           AND cl.kind = 'clawback'
           AND cl.voided_at IS NULL
           AND cl.left_on >= $1::date
           AND cl.left_on < $2::date
           AND c.archive_reason IS DISTINCT FROM 'mistake'
       )::text AS clawback_month`,
    [start, end],
  );
  const row = rows[0];
  if (!row) return { scopeNet: 0, clawback: 0 };
  return { scopeNet: toNumber(row.scope_month), clawback: toNumber(row.clawback_month) };
  });
}

export interface NewDealTrailingLine {
  id: string;
  clientName: string;
  productName: string | null;
  bucket: 'absorbed' | 'pending';
  onDate: string;
  amount: number;
  formula: string | null;
}

/**
 * Monthly net trailing on deals absorbed in the period.
 * `recognized_net_monthly_ongoing` is the quote's trailing pocket (legacy.netMonthly),
 * not pension ongoing deposits — those are one-time scope. Expected is the same field
 * on deals still SUBMITTED. Bank-managed manufacturers stay out of both sums.
 */
export async function loadNewDealsTrailing(
  db: Db,
  start: string,
  end: string,
): Promise<{ trailingNet: number; expectedCount: number; expectedQuoted: number; expectedTrailing: number }> {
  return memoized(memoKeys.newDeals(start, end), async () => {
  const rows = await queryRows<{
    recognized: string;
    expected_count: string;
    expected_quoted: string;
    expected_sum: string;
  }>(
    db,
    `SELECT
       (
         SELECT COALESCE(SUM(d.recognized_net_monthly_ongoing), 0)::text
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
         WHERE d.tenant_id = ${TENANT}
           AND d.deal_status = 'ABSORBED'
           AND d.absorbed_on >= $1::date
           AND d.absorbed_on < $2::date
           AND c.archive_reason IS DISTINCT FROM 'mistake'
           AND NOT m.outside_system
       ) AS recognized,
       (
         SELECT count(*)::text
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
         WHERE d.tenant_id = ${TENANT}
           AND d.deal_status = 'SUBMITTED'
           AND d.deal_date >= $1::date
           AND d.deal_date < $2::date
           AND c.archived_at IS NULL
           AND c.merged_into_client_id IS NULL
           AND c.archive_reason IS DISTINCT FROM 'mistake'
           AND NOT m.outside_system
       ) AS expected_count,
       (
         SELECT count(*)::text
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
         WHERE d.tenant_id = ${TENANT}
           AND d.deal_status = 'SUBMITTED'
           AND d.deal_date >= $1::date
           AND d.deal_date < $2::date
           AND d.expected_net_monthly_ongoing IS NOT NULL
           AND c.archived_at IS NULL
           AND c.merged_into_client_id IS NULL
           AND c.archive_reason IS DISTINCT FROM 'mistake'
           AND NOT m.outside_system
       ) AS expected_quoted,
       (
         SELECT COALESCE(SUM(d.expected_net_monthly_ongoing), 0)::text
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
         WHERE d.tenant_id = ${TENANT}
           AND d.deal_status = 'SUBMITTED'
           AND d.deal_date >= $1::date
           AND d.deal_date < $2::date
           AND d.expected_net_monthly_ongoing IS NOT NULL
           AND c.archived_at IS NULL
           AND c.merged_into_client_id IS NULL
           AND c.archive_reason IS DISTINCT FROM 'mistake'
           AND NOT m.outside_system
       ) AS expected_sum`,
    [start, end],
  );
  const row = rows[0];
  if (!row) return { trailingNet: 0, expectedCount: 0, expectedQuoted: 0, expectedTrailing: 0 };
  return {
    trailingNet: toNumber(row.recognized),
    expectedCount: Number(row.expected_count),
    expectedQuoted: Number(row.expected_quoted),
    expectedTrailing: toNumber(row.expected_sum),
  };
  });
}

/** Non-zero rows behind עמלת נפרעים, so the card can show how the two totals are reached. */
export async function loadNewDealsTrailingLines(db: Db, start: string, end: string): Promise<NewDealTrailingLine[]> {
  return memoized(memoKeys.lines(start, end), async () => {
  const rows = await queryRows<{
    id: string;
    client_name: string;
    product_name: string | null;
    bucket: 'absorbed' | 'pending';
    on_date: string;
    amount: string;
    formula: string | null;
  }>(
    db,
    `SELECT id, client_name, product_name, bucket, on_date, amount, formula
     FROM (
       SELECT d.id::text AS id,
              c.full_name AS client_name,
              p.name_he AS product_name,
              'absorbed' AS bucket,
              d.absorbed_on::text AS on_date,
              d.recognized_net_monthly_ongoing::text AS amount,
              d.calculation_snapshot->'explanations'->>'trailingNet' AS formula
       FROM deals d
       JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
       JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
       LEFT JOIN products p ON p.id = d.product_id AND p.tenant_id = ${TENANT}
       WHERE d.tenant_id = ${TENANT}
         AND d.deal_status = 'ABSORBED'
         AND d.absorbed_on >= $1::date
         AND d.absorbed_on < $2::date
         AND d.recognized_net_monthly_ongoing IS NOT NULL
         AND d.recognized_net_monthly_ongoing <> 0
         AND c.archive_reason IS DISTINCT FROM 'mistake'
         AND NOT m.outside_system
       UNION ALL
       SELECT d.id::text,
              c.full_name,
              p.name_he,
              'pending',
              d.deal_date::text,
              d.expected_net_monthly_ongoing::text,
              d.calculation_snapshot->'explanations'->>'trailingNet'
       FROM deals d
       JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
       JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
       LEFT JOIN products p ON p.id = d.product_id AND p.tenant_id = ${TENANT}
       WHERE d.tenant_id = ${TENANT}
         AND d.deal_status = 'SUBMITTED'
         AND d.deal_date >= $1::date
         AND d.deal_date < $2::date
         AND d.expected_net_monthly_ongoing IS NOT NULL
         AND d.expected_net_monthly_ongoing <> 0
         AND c.archived_at IS NULL
         AND c.merged_into_client_id IS NULL
         AND c.archive_reason IS DISTINCT FROM 'mistake'
         AND NOT m.outside_system
     ) lines
     ORDER BY amount::numeric DESC, client_name, id`,
    [start, end],
  );
  return rows.map((row) => ({
    id: row.id,
    clientName: row.client_name,
    productName: row.product_name,
    bucket: row.bucket,
    onDate: row.on_date.slice(0, 10),
    amount: toNumber(row.amount),
    formula: row.formula,
  }));
  });
}

export async function loadRaises(db: Db, start: string, end: string): Promise<number> {
  return memoized(memoKeys.raises(start, end), async () => {
  const rows = await queryRows<{ amount: string }>(
    db,
    `SELECT COALESCE(SUM(picked.amount), 0)::text AS amount
     FROM (
       SELECT DISTINCT ON (d.id) d.id, COALESCE(d.actual_amount, d.expected_amount, 0) AS amount
       FROM deals d
       JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
       LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
       WHERE d.tenant_id = ${TENANT}
         AND d.deal_date >= $1::date
         AND d.deal_date < $2::date
         AND d.deal_status <> 'CHURNED'
         AND c.merged_into_client_id IS NULL
         AND c.archive_reason IS DISTINCT FROM 'mistake'
         AND ${COUNTS_AS_RAISE}
       ORDER BY d.id
     ) picked`,
    [start, end],
  );
  return toNumber(rows[0]?.amount ?? '0');
  });
}
