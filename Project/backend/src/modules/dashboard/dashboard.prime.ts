import { toNumber } from '../../db/numbers.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { syncPortfolioTask } from '../balances/balances.model.js';
import { COUNTS_AS_RAISE } from './dashboard.income.js';
import { aumFigure } from './dashboard.metrics.js';
import { memoKeys, primeMemo } from './dashboard.memo.js';
import { loadQuoteBundle } from './dashboard.quote.js';
import {
  jerusalemToday,
  monthBounds,
  previousPeriod,
  rangeBounds,
  trailingMonthKeys,
  yearBounds,
  type DashboardRange,
} from './dates.js';
import { trailingSnapshotBounds } from '../forecast/forecast.js';
import { primeTrailingCuts } from './trailingBook.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

function bindRange(sql: string): string {
  return sql
    .replaceAll('$1::timestamptz', 'ranges.start_on')
    .replaceAll('$2::timestamptz', 'ranges.end_on')
    .replaceAll('$1::date', 'ranges.start_on')
    .replaceAll('$2::date', 'ranges.end_on');
}

function bindEnd(sql: string): string {
  return sql.replaceAll('$1::date', 'ranges.end_on').replaceAll('$2::uuid', '$3::uuid');
}

function previousMonthStart(monthStart: string): string {
  const [year, month] = monthStart.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 2, 1));
  return date.toISOString().slice(0, 10);
}

function trailMonth(end: string): { start: string; end: string } {
  const lastDay = new Date(`${end}T00:00:00Z`);
  lastDay.setUTCDate(lastDay.getUTCDate() - 1);
  return monthBounds(lastDay.getUTCFullYear(), lastDay.getUTCMonth() + 1);
}

function uniqueRanges(ranges: Array<{ start: string; end: string }>): Array<{ start: string; end: string }> {
  return [...new Map(ranges.map((range) => [`${range.start}|${range.end}`, range])).values()];
}

const SCOPE_SQL = bindRange(`
  (
    SELECT COALESCE(SUM(income.scope_agorot), 0)::numeric / 100
    FROM (
      SELECT CASE
        WHEN scope_line.net_agorot IS NOT NULL THEN scope_line.net_agorot
        ELSE ROUND(COALESCE(d.recognized_net_scope, 0) * 100)::bigint
      END AS scope_agorot
      FROM deals d
      JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
      LEFT JOIN LATERAL (
        SELECT SUM(cl.net_agorot)::bigint AS net_agorot
        FROM commission_lines cl
        WHERE cl.deal_id = d.id AND cl.tenant_id = ${TENANT} AND cl.kind = 'scope' AND cl.voided_at IS NULL
      ) scope_line ON true
      WHERE d.tenant_id = ${TENANT}
        AND d.deal_status = 'ABSORBED'
        AND d.absorbed_on >= $1::date AND d.absorbed_on < $2::date
        AND c.archive_reason IS DISTINCT FROM 'mistake'
    ) income
  )::text
`);

const CLAWBACK_SQL = bindRange(`
  (
    SELECT COALESCE(SUM(cl.net_agorot), 0)::numeric / 100
    FROM commission_lines cl
    JOIN deals d ON d.id = cl.deal_id
    JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
    WHERE cl.tenant_id = ${TENANT}
      AND cl.kind = 'clawback' AND cl.voided_at IS NULL
      AND cl.left_on >= $1::date AND cl.left_on < $2::date
      AND c.archive_reason IS DISTINCT FROM 'mistake'
  )::text
`);

const RAISES_SQL = bindRange(`
  (
    SELECT COALESCE(SUM(picked.amount), 0)
    FROM (
      SELECT DISTINCT ON (d.id) d.id, COALESCE(d.actual_amount, d.expected_amount, 0) AS amount
      FROM deals d
      JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
      LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
      WHERE d.tenant_id = ${TENANT}
        AND d.deal_date >= $1::date AND d.deal_date < $2::date
        AND d.deal_status <> 'CHURNED'
        AND c.merged_into_client_id IS NULL
        AND c.archive_reason IS DISTINCT FROM 'mistake'
        AND ${COUNTS_AS_RAISE}
      ORDER BY d.id
    ) picked
  )::text
`);

const REDEMPTIONS_SQL = bindRange(`
  (
    SELECT COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100
    FROM client_assets a
    JOIN clients c ON c.id = a.client_id AND c.tenant_id = ${TENANT}
    JOIN LATERAL (
      SELECT b.balance_agorot
      FROM client_asset_balances b
      WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT}
        AND b.as_of <= COALESCE(a.closed_on, c.archived_at::date)
      ORDER BY b.as_of DESC, b.created_at DESC
      LIMIT 1
    ) latest ON true
    WHERE a.tenant_id = ${TENANT}
      AND a.managed_by_me
      AND (
        (a.status = 'closed' AND a.closed_on >= $1::date AND a.closed_on < $2::date)
        OR (
          c.archive_reason = 'left'
          AND c.archived_at >= $1::timestamptz AND c.archived_at < $2::timestamptz
          AND (a.closed_on IS NULL OR a.closed_on >= c.archived_at::date)
        )
      )
  )::text
`);

const AUM_SQL = bindEnd(`
  SELECT count(*)::text AS active,
         count(latest.balance_agorot)::text AS with_reading,
         (COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100)::text AS total
  FROM client_assets a
  JOIN clients c ON c.id = a.client_id
  LEFT JOIN LATERAL (
    SELECT b.balance_agorot
    FROM client_asset_balances b
    WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $1::date
    ORDER BY b.as_of DESC, b.created_at DESC
    LIMIT 1
  ) latest ON true
  WHERE a.tenant_id = ${TENANT}
    AND a.managed_by_me
    AND a.status <> 'transferred'
    AND a.opened_on < $1::date
    AND (a.closed_on IS NULL OR a.closed_on >= $1::date)
    AND c.tenant_id = ${TENANT}
    AND c.merged_into_client_id IS NULL
    AND c.archive_reason IS DISTINCT FROM 'mistake'
    AND ($2::uuid IS NULL OR a.investment_track_id = $2::uuid)
`);

const OUTSIDE_SQL = bindEnd(`
  SELECT (COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100)::text AS total
  FROM client_assets a
  JOIN clients c ON c.id = a.client_id
  JOIN manufacturers m ON m.id = a.institution_id AND m.outside_system
  JOIN LATERAL (
    SELECT b.balance_agorot
    FROM client_asset_balances b
    WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $1::date
    ORDER BY b.as_of DESC, b.created_at DESC
    LIMIT 1
  ) latest ON true
  WHERE a.tenant_id = ${TENANT}
    AND a.status <> 'transferred'
    AND a.opened_on < $1::date
    AND (a.closed_on IS NULL OR a.closed_on >= $1::date)
    AND c.tenant_id = ${TENANT}
    AND c.merged_into_client_id IS NULL
    AND c.archive_reason IS DISTINCT FROM 'mistake'
`);

const CLIENTS_SQL = bindRange(`
  SELECT
    count(*) FILTER (WHERE c.merged_into_client_id IS NULL AND c.archived_at IS NULL)::text AS active,
    count(*) FILTER (
      WHERE c.merged_into_client_id IS NULL AND c.archived_at IS NULL
        AND (
          (c.created_at >= $1::timestamptz AND c.created_at < $2::timestamptz)
          OR (
            (SELECT min(d.deal_date) FROM deals d WHERE d.client_id = c.id AND d.tenant_id = ${TENANT}) >= $1::date
            AND (SELECT min(d.deal_date) FROM deals d WHERE d.client_id = c.id AND d.tenant_id = ${TENANT}) < $2::date
          )
        )
    )::text AS fresh
  FROM clients c
  WHERE c.tenant_id = ${TENANT}
`);

const NEW_DEALS_SQL = bindRange(`
  SELECT
    (SELECT COALESCE(SUM(d.recognized_net_monthly_ongoing), 0)::text
     FROM deals d
     JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
     JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
     WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'ABSORBED'
       AND d.absorbed_on >= $1::date AND d.absorbed_on < $2::date
       AND c.archive_reason IS DISTINCT FROM 'mistake' AND NOT m.outside_system) AS recognized,
    (SELECT count(*)::text
     FROM deals d
     JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
     JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
     WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'SUBMITTED'
       AND d.deal_date >= $1::date AND d.deal_date < $2::date
       AND c.archived_at IS NULL AND c.merged_into_client_id IS NULL
       AND c.archive_reason IS DISTINCT FROM 'mistake' AND NOT m.outside_system) AS expected_count,
    (SELECT count(*)::text
     FROM deals d
     JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
     JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
     WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'SUBMITTED'
       AND d.deal_date >= $1::date AND d.deal_date < $2::date
       AND d.expected_net_monthly_ongoing IS NOT NULL
       AND c.archived_at IS NULL AND c.merged_into_client_id IS NULL
       AND c.archive_reason IS DISTINCT FROM 'mistake' AND NOT m.outside_system) AS expected_quoted,
    (SELECT COALESCE(SUM(d.expected_net_monthly_ongoing), 0)::text
     FROM deals d
     JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
     JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
     WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'SUBMITTED'
       AND d.deal_date >= $1::date AND d.deal_date < $2::date
       AND d.expected_net_monthly_ongoing IS NOT NULL
       AND c.archived_at IS NULL AND c.merged_into_client_id IS NULL
       AND c.archive_reason IS DISTINCT FROM 'mistake' AND NOT m.outside_system) AS expected_sum
`);

const INTAKE_SQL = `
  SELECT count(*)::int AS all_count,
         count(*) FILTER (WHERE d.deal_status = 'SUBMITTED')::int AS submitted_count,
         count(*) FILTER (WHERE d.deal_status = 'ABSORBED')::int AS absorbed_count,
         COALESCE(SUM(d.expected_amount) FILTER (WHERE d.deal_status = 'SUBMITTED'), 0)::text AS pending_amount,
         COALESCE(SUM(d.expected_net_scope) FILTER (WHERE d.deal_status = 'SUBMITTED'), 0)::text AS pending_net_scope,
         COALESCE(SUM(d.expected_net_monthly_ongoing) FILTER (WHERE d.deal_status = 'SUBMITTED'), 0)::text AS pending_net_monthly
  FROM deals d
  JOIN clients c ON c.id = d.client_id
  JOIN manufacturers m ON m.id = d.manufacturer_id
  WHERE d.tenant_id = ${TENANT}
    AND (
      (d.deal_date >= ranges.start_on AND d.deal_date < ranges.end_on)
      OR (d.absorbed_on IS NOT NULL AND d.absorbed_on >= ranges.start_on AND d.absorbed_on < ranges.end_on)
    )
`;

interface RangeRow {
  start_on: string;
  end_on: string;
  scope_net: string;
  clawback: string;
  raises: string;
  redemptions: string;
  recognized: string;
  expected_count: string;
  expected_quoted: string;
  expected_sum: string;
  aum_active: string;
  aum_with: string;
  aum_total: string;
  outside: string;
  clients_active: string;
  clients_fresh: string;
  all_count: number;
  submitted_count: number;
  absorbed_count: number;
  pending_amount: string;
  pending_net_scope: string;
  pending_net_monthly: string;
}

async function primeRanges(db: Db, ranges: Array<{ start: string; end: string }>, trackId: string | null): Promise<void> {
  if (ranges.length === 0) return;
  const rows = await queryRows<RangeRow>(
    db,
    `WITH ranges AS (
       SELECT start_on, end_on FROM unnest($1::date[], $2::date[]) AS t(start_on, end_on)
     )
     SELECT ranges.start_on::text AS start_on, ranges.end_on::text AS end_on,
            ${SCOPE_SQL} AS scope_net,
            ${CLAWBACK_SQL} AS clawback,
            ${RAISES_SQL} AS raises,
            ${REDEMPTIONS_SQL} AS redemptions,
            new_deals.recognized, new_deals.expected_count, new_deals.expected_quoted, new_deals.expected_sum,
            aum.active AS aum_active, aum.with_reading AS aum_with, aum.total AS aum_total,
            outside.total AS outside,
            clients.active AS clients_active, clients.fresh AS clients_fresh,
            intake.all_count, intake.submitted_count, intake.absorbed_count,
            intake.pending_amount, intake.pending_net_scope, intake.pending_net_monthly
     FROM ranges
     CROSS JOIN LATERAL (${NEW_DEALS_SQL}) new_deals
     CROSS JOIN LATERAL (${AUM_SQL}) aum
     CROSS JOIN LATERAL (${OUTSIDE_SQL}) outside
     CROSS JOIN LATERAL (${CLIENTS_SQL}) clients
     CROSS JOIN LATERAL (${INTAKE_SQL}) intake`,
    [ranges.map((range) => range.start), ranges.map((range) => range.end), trackId],
  );
  for (const row of rows) {
    const start = row.start_on.slice(0, 10);
    const end = row.end_on.slice(0, 10);
    primeMemo(memoKeys.scope(start, end), { scopeNet: toNumber(row.scope_net), clawback: toNumber(row.clawback) });
    primeMemo(memoKeys.raises(start, end), toNumber(row.raises));
    primeMemo(memoKeys.redemptions(start, end), toNumber(row.redemptions));
    primeMemo(memoKeys.newDeals(start, end), {
      trailingNet: toNumber(row.recognized),
      expectedCount: Number(row.expected_count),
      expectedQuoted: Number(row.expected_quoted),
      expectedTrailing: toNumber(row.expected_sum),
    });
    primeMemo(
      memoKeys.aum(end, trackId),
      aumFigure(Number(row.aum_active), Number(row.aum_with), toNumber(row.aum_total)),
    );
    primeMemo(memoKeys.outside(end), toNumber(row.outside));
    primeMemo(memoKeys.clients(start, end), { active: Number(row.clients_active), fresh: Number(row.clients_fresh) });
    primeMemo(memoKeys.intake(start, end), {
      all: Number(row.all_count),
      submitted: Number(row.submitted_count),
      absorbed: Number(row.absorbed_count),
      pendingAmount: toNumber(row.pending_amount),
      pendingNetScope: toNumber(row.pending_net_scope),
      pendingNetMonthly: toNumber(row.pending_net_monthly),
    });
  }
}

function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function text(value: unknown): string {
  return value == null ? '' : String(value);
}

export async function primeDashboard(
  db: Db,
  input: {
    year: number;
    month: number;
    range: DashboardRange;
    custom?: { from: string; to: string };
    trackId: string | null;
  },
): Promise<void> {
  const today = jerusalemToday();
  const anchor = monthBounds(input.year, input.month);
  const yearRange = yearBounds(input.year);
  const priorYear = yearBounds(input.year - 1);
  const selected = rangeBounds(input.range, input.year, input.month, input.custom);
  const previous = previousPeriod(input.range, input.year, input.month, selected);
  const ytd = { start: `${input.year}-01-01`, end: anchor.end };
  const priorYtdEnd = monthBounds(input.year - 1, input.month).end;
  const priorYtd = { start: `${input.year - 1}-01-01`, end: priorYtdEnd };
  const chartMonths = trailingMonthKeys(selected.end).map((month) =>
    monthBounds(Number(month.slice(0, 4)), Number(month.slice(5, 7))),
  );
  const ranges = uniqueRanges([selected, previous, anchor, ytd, priorYtd, ...chartMonths]);

  await syncPortfolioTask(db, today);
  await loadQuoteBundle(db);

  const cuts = new Map<string, { monthStart: string; monthEnd: string }>();
  const addCut = (start: string, end: string) => {
    cuts.set(`${start}|${end}`, { monthStart: start, monthEnd: end });
  };
  for (const range of [selected, previous, anchor, ...chartMonths]) {
    const trail = trailMonth(range.end);
    addCut(trail.start, trail.end);
    addCut(previousMonthStart(trail.start), trail.start);
  }
  for (const year of [input.year, input.year - 1]) {
    const snapshot = trailingSnapshotBounds(year);
    addCut(snapshot.start, snapshot.end);
    addCut(previousMonthStart(snapshot.start), snapshot.start);
  }
  await primeTrailingCuts(db, [...cuts.values()]);
  await primeRanges(db, ranges, input.trackId);
  await primeLists(db, {
    today,
    selected,
    anchor,
    yearRange,
    priorYear,
    trackId: input.trackId,
  });
}

async function primeLists(
  db: Db,
  input: {
    today: string;
    selected: { start: string; end: string };
    anchor: { start: string; end: string };
    yearRange: { start: string; end: string };
    priorYear: { start: string; end: string };
    trackId: string | null;
  },
): Promise<void> {
  const rows = await queryRows<{ payload: Record<string, unknown> }>(
    db,
    `SELECT jsonb_build_object(
       'tenantName', (SELECT name FROM tenants WHERE id = ${TENANT}),
       'targets', (
         SELECT jsonb_build_object(
           'monthly', monthly_recruitment_target::text,
           'annual', annual_recruitment_target::text
         )
         FROM tenants WHERE id = ${TENANT}
       ),
       'quietDays', (SELECT quiet_contact_days FROM tenants WHERE id = ${TENANT}),
       'revenue', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('target', target_agorot::text))
         FROM monthly_revenue_targets
         WHERE month = $4::date AND tenant_id = ${TENANT}
       ), '[]'::jsonb),
       'updated', (
         SELECT max(ts)
         FROM (
           SELECT max(updated_at) AS ts FROM deals WHERE tenant_id = ${TENANT}
           UNION ALL SELECT max(created_at) FROM client_asset_balances WHERE tenant_id = ${TENANT}
           UNION ALL SELECT max(created_at) FROM client_assets WHERE tenant_id = ${TENANT}
           UNION ALL SELECT max(updated_at) FROM expected_deals WHERE tenant_id = ${TENANT}
         ) marks
       ),
       'followups', (
         SELECT jsonb_build_object(
           'visible', COUNT(*) FILTER (WHERE archived_at IS NULL)::text,
           'openCount', COUNT(*) FILTER (WHERE archived_at IS NULL AND status = 'open')::text,
           'lostCount', COUNT(*) FILTER (WHERE archived_at IS NULL AND status = 'lost')::text,
           'potential', COALESCE(SUM(potential_agorot) FILTER (WHERE archived_at IS NULL AND status = 'open'), 0)::text
         )
         FROM sales_follow_ups WHERE tenant_id = ${TENANT}
       ),
       'vat', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('vat_rate', vat_rate::text))
         FROM (
           SELECT vat_rate FROM agreement_versions
           WHERE tenant_id = ${TENANT} AND valid_to IS NULL
           ORDER BY valid_from DESC LIMIT 1
         ) current_version
       ), '[]'::jsonb),
       'forecast', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'institution_id', institution_id,
           'institution_name', institution_name,
           'scope_net', scope_net
         ))
         FROM (
           SELECT m.id::text AS institution_id,
                  m.name_he AS institution_name,
                  COALESCE(SUM(
                    CASE WHEN scope_line.net_agorot IS NOT NULL THEN scope_line.net_agorot
                         ELSE ROUND(COALESCE(d.recognized_net_scope, 0) * 100)::bigint END
                  ), 0)::text AS scope_net
           FROM deals d
           JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT} AND c.archive_reason IS DISTINCT FROM 'mistake'
           JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
             AND (NOT m.outside_system OR EXISTS (
               SELECT 1 FROM products structured_product
               WHERE structured_product.id = d.product_id AND structured_product.name_he = 'מוצר מובנה'
             ))
           LEFT JOIN LATERAL (
             SELECT SUM(cl.net_agorot)::bigint AS net_agorot
             FROM commission_lines cl
             WHERE cl.deal_id = d.id AND cl.tenant_id = ${TENANT} AND cl.kind = 'scope' AND cl.voided_at IS NULL
           ) scope_line ON true
           WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'ABSORBED'
             AND d.absorbed_on >= $6::date AND d.absorbed_on < $7::date
           GROUP BY m.id, m.name_he
         ) forecast_rows
       ), '[]'::jsonb),
       'forecastPrior', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'institution_id', institution_id,
           'institution_name', institution_name,
           'scope_net', scope_net
         ))
         FROM (
           SELECT m.id::text AS institution_id,
                  m.name_he AS institution_name,
                  COALESCE(SUM(
                    CASE WHEN scope_line.net_agorot IS NOT NULL THEN scope_line.net_agorot
                         ELSE ROUND(COALESCE(d.recognized_net_scope, 0) * 100)::bigint END
                  ), 0)::text AS scope_net
           FROM deals d
           JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT} AND c.archive_reason IS DISTINCT FROM 'mistake'
           JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
             AND (NOT m.outside_system OR EXISTS (
               SELECT 1 FROM products structured_product
               WHERE structured_product.id = d.product_id AND structured_product.name_he = 'מוצר מובנה'
             ))
           LEFT JOIN LATERAL (
             SELECT SUM(cl.net_agorot)::bigint AS net_agorot
             FROM commission_lines cl
             WHERE cl.deal_id = d.id AND cl.tenant_id = ${TENANT} AND cl.kind = 'scope' AND cl.voided_at IS NULL
           ) scope_line ON true
           WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'ABSORBED'
             AND d.absorbed_on >= $9::date AND d.absorbed_on < $10::date
           GROUP BY m.id, m.name_he
         ) forecast_prior_rows
       ), '[]'::jsonb),
       'openExpected', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('status', status, 'count', count, 'amount', amount))
         FROM (
           SELECT e.status, count(*)::text AS count, COALESCE(SUM(e.expected_amount_agorot), 0)::text AS amount
           FROM expected_deals e
           JOIN clients c ON c.id = e.client_id AND c.tenant_id = ${TENANT}
           WHERE e.tenant_id = ${TENANT}
             AND e.status IN ('expected', 'in_progress')
             AND c.archived_at IS NULL AND c.merged_into_client_id IS NULL
           GROUP BY e.status
         ) open_rows
       ), '[]'::jsonb),
       'submitted', (
         SELECT jsonb_build_object(
           'count', count(*)::text,
           'amount', COALESCE(SUM(d.expected_amount), 0)::text
         )
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'SUBMITTED'
           AND c.archived_at IS NULL AND c.merged_into_client_id IS NULL
       ),
       'waiting', (
         SELECT jsonb_build_object('count', count(*)::text)
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         WHERE d.tenant_id = ${TENANT}
           AND d.deal_status = 'ABSORBED' AND d.reconciliation_status = 'PENDING_REVIEW'
           AND c.archived_at IS NULL
       ),
       'closing', (
         SELECT jsonb_build_object(
           'count', count(*)::text,
           'amount', COALESCE(SUM(e.expected_amount_agorot), 0)::text
         )
         FROM expected_deals e
         JOIN clients c ON c.id = e.client_id AND c.tenant_id = ${TENANT}
         WHERE e.tenant_id = ${TENANT}
           AND e.status IN ('expected', 'in_progress')
           AND e.expected_date >= $2::date AND e.expected_date < $3::date
           AND c.archived_at IS NULL
       ),
       'tasks', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'id', id, 'title', title, 'client_id', client_id, 'client_name', client_name,
           'key', key, 'due_on', due_on, 'portfolio_quarter', portfolio_quarter
         ) ORDER BY due_on, created_at)
         FROM (
           SELECT t.id::text AS id, t.title, t.client_id::text AS client_id, c.full_name AS client_name,
                  k.key, t.due_on::text AS due_on, t.portfolio_quarter, t.created_at
           FROM tasks t
           LEFT JOIN clients c ON c.id = t.client_id AND c.tenant_id = ${TENANT}
           JOIN task_kinds k ON k.id = t.task_kind_id
           WHERE t.tenant_id = ${TENANT} AND t.done_at IS NULL AND t.due_on <= $1::date
             AND (t.client_id IS NULL OR c.archived_at IS NULL)
           ORDER BY t.due_on, t.created_at
           LIMIT 40
         ) task_rows
       ), '[]'::jsonb),
       'quiet', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'last_contact', last_contact) ORDER BY last_contact NULLS FIRST, full_name)
         FROM (
           SELECT c.id::text AS id, c.full_name,
                  GREATEST(c.last_contact_on, (
                    SELECT max(t.done_at)::date FROM tasks t
                    JOIN task_kinds k ON k.id = t.task_kind_id
                    WHERE t.client_id = c.id AND t.done_at IS NOT NULL AND k.key IN ('meeting', 'call')
                  ))::text AS last_contact
           FROM clients c
           WHERE c.tenant_id = ${TENANT}
             AND c.archived_at IS NULL AND c.merged_into_client_id IS NULL
             AND (
               GREATEST(c.last_contact_on, (
                 SELECT max(t.done_at)::date FROM tasks t
                 JOIN task_kinds k ON k.id = t.task_kind_id
                 WHERE t.client_id = c.id AND t.done_at IS NOT NULL AND k.key IN ('meeting', 'call')
               )) IS NULL
               OR GREATEST(c.last_contact_on, (
                 SELECT max(t.done_at)::date FROM tasks t
                 JOIN task_kinds k ON k.id = t.task_kind_id
                 WHERE t.client_id = c.id AND t.done_at IS NOT NULL AND k.key IN ('meeting', 'call')
               )) < ($1::date - (SELECT quiet_contact_days FROM tenants WHERE id = ${TENANT}))
             )
           ORDER BY last_contact NULLS FIRST, c.full_name
           LIMIT 8
         ) quiet_rows
       ), '[]'::jsonb),
       'tracks', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('id', id::text, 'name', name_he) ORDER BY sort_order, name_he)
         FROM investment_tracks WHERE active
       ), '[]'::jsonb),
       'groups', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'id', id::text, 'name_he', name_he, 'measure', measure,
           'target_agorot', target_agorot::text, 'actual_agorot', actual_agorot
         ) ORDER BY sort_order, name_he)
         FROM (
           SELECT g.id, g.name_he, g.measure, g.target_agorot, g.sort_order,
                  COALESCE(SUM(picked.amount), 0)::text AS actual_agorot
           FROM target_groups g
           LEFT JOIN LATERAL (
             SELECT DISTINCT ON (d.id)
               CASE WHEN g.measure = 'standing_order'
                 THEN COALESCE(NULLIF(d.calculation_snapshot #>> '{deposit,monthlyAgorot}', '')::numeric, 0)
                 ELSE ROUND(COALESCE(d.actual_amount, d.expected_amount, 0) * 100)
               END AS amount
             FROM deals d
             JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
             LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
             WHERE d.tenant_id = ${TENANT}
               AND d.deal_date >= $4::date AND d.deal_date < $5::date
               AND d.deal_status <> 'CHURNED'
               AND c.merged_into_client_id IS NULL
               AND c.archive_reason IS DISTINCT FROM 'mistake'
               AND ${COUNTS_AS_RAISE}
               AND EXISTS (
                 SELECT 1 FROM target_group_members m
                 WHERE m.group_id = g.id AND (
                   (m.variant_id IS NOT NULL AND d.product_id = m.product_id AND d.variant_id = m.variant_id)
                   OR (m.variant_id IS NULL AND d.product_id IS NOT NULL AND d.product_id = m.product_id)
                   OR (d.product_id IS NULL AND m.product_type IS NOT NULL AND d.product_type = m.product_type)
                 )
               )
             ORDER BY d.id
           ) picked ON true
           WHERE g.tenant_id = ${TENANT} AND g.active
           GROUP BY g.id, g.name_he, g.measure, g.target_agorot, g.sort_order
         ) group_rows
       ), '[]'::jsonb),
       'actuals', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'product_type', d.product_type,
           'absorbed_on', d.absorbed_on::text,
           'archived', (c.archived_at IS NOT NULL),
           'one_time', COALESCE(NULLIF(d.calculation_snapshot #>> '{deposit,oneTimeAgorot}', '')::bigint, 0)::text,
           'monthly', COALESCE(NULLIF(d.calculation_snapshot #>> '{deposit,monthlyAgorot}', '')::bigint, 0)::text,
           'commission', (
             COALESCE(NULLIF(d.calculation_snapshot #>> '{amounts,scopeNetAgorot}', '')::bigint, 0)
             + COALESCE(NULLIF(d.calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}', '')::bigint, 0)
           )::text
         ))
         FROM deals d
         JOIN clients c ON c.id = d.client_id
         WHERE d.deal_status = 'ABSORBED'
           AND d.tenant_id = ${TENANT}
           AND d.absorbed_on >= $4::date AND d.absorbed_on < $5::date
       ), '[]'::jsonb),
       'open', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'product_type', e.product_type,
           'deposit_kind', e.deposit_kind,
           'expected_amount_agorot', e.expected_amount_agorot::text,
           'expected_date', e.expected_date::text,
           'status', e.status,
           'company_id', e.company_id::text,
           'client_id', e.client_id::text,
           'deal_kind_id', e.deal_kind_id::text,
           'inheritance_origin', e.inheritance_origin,
           'archived', (c.archived_at IS NOT NULL)
         ))
         FROM expected_deals e
         JOIN clients c ON c.id = e.client_id
         WHERE e.status IN ('expected', 'in_progress')
           AND e.tenant_id = ${TENANT}
           AND e.expected_date >= $4::date AND e.expected_date < $5::date
       ), '[]'::jsonb),
       'cards', jsonb_build_object(
         'aum', (
           SELECT COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100
           FROM client_assets a
           JOIN clients holder ON holder.id = a.client_id AND holder.tenant_id = ${TENANT}
           JOIN LATERAL (
             SELECT b.balance_agorot FROM client_asset_balances b
             WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT}
             ORDER BY b.as_of DESC, b.created_at DESC LIMIT 1
           ) latest ON true
           WHERE a.tenant_id = ${TENANT} AND a.managed_by_me AND a.status = 'active' AND a.closed_on IS NULL
             AND holder.archive_reason IS DISTINCT FROM 'mistake'
         )::text,
         'client_count', (
           SELECT count(*) FROM clients c
           WHERE c.tenant_id = ${TENANT} AND c.merged_into_client_id IS NULL AND c.archived_at IS NULL
         )::text,
         'raises_month', (
           SELECT COALESCE(SUM(d.actual_amount) FILTER (
             WHERE d.deal_status = 'ABSORBED' AND d.absorbed_on >= $4::date AND d.absorbed_on < $5::date
               AND d.enters_aum AND c.is_base_portfolio = false AND ${COUNTS_AS_RAISE}
           ), 0)
           FROM deals d
           JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
           LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
           WHERE d.tenant_id = ${TENANT}
         )::text,
         'raises_year', (
           SELECT COALESCE(SUM(d.actual_amount) FILTER (
             WHERE d.deal_status = 'ABSORBED' AND d.absorbed_on >= $6::date AND d.absorbed_on < $7::date
               AND d.enters_aum AND c.is_base_portfolio = false AND ${COUNTS_AS_RAISE}
           ), 0)
           FROM deals d
           JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
           LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
           WHERE d.tenant_id = ${TENANT}
         )::text,
         'withdrawals_month', (
           SELECT COALESCE(SUM(f.amount), 0)
           FROM financial_events f
           WHERE f.tenant_id = ${TENANT} AND f.event_date >= $4::date AND f.event_date < $5::date
             AND f.event_type IN ('WITHDRAWAL', 'FULL_EXIT')
         )::text,
         'withdrawal_count', (
           SELECT count(*)
           FROM financial_events f
           WHERE f.tenant_id = ${TENANT} AND f.event_date >= $4::date AND f.event_date < $5::date
             AND f.event_type IN ('WITHDRAWAL', 'FULL_EXIT')
         )::text,
         'tasks_today', (
           SELECT count(*) FROM tasks t
           WHERE t.tenant_id = ${TENANT} AND t.done_at IS NULL AND t.due_on <= $1::date
         )::text
       ),
       'history', COALESCE((
         WITH cuts AS (
           SELECT DISTINCT b.as_of FROM client_asset_balances b
           WHERE b.tenant_id = ${TENANT} AND b.as_of < $3::date
         )
         SELECT jsonb_agg(jsonb_build_object('as_of', as_of, 'total', total) ORDER BY as_of)
         FROM (
           SELECT cuts.as_of::text AS as_of, (
             SELECT COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100
             FROM client_assets a
             JOIN clients c ON c.id = a.client_id
             JOIN LATERAL (
               SELECT b.balance_agorot FROM client_asset_balances b
               WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of <= cuts.as_of
               ORDER BY b.as_of DESC, b.created_at DESC LIMIT 1
             ) latest ON true
             WHERE a.tenant_id = ${TENANT} AND a.managed_by_me AND a.status <> 'transferred'
               AND a.opened_on <= cuts.as_of
               AND (a.closed_on IS NULL OR a.closed_on >= cuts.as_of)
               AND c.merged_into_client_id IS NULL
               AND c.archive_reason IS DISTINCT FROM 'mistake'
               AND ($8::uuid IS NULL OR a.investment_track_id = $8::uuid)
           )::text AS total
           FROM cuts
         ) history_rows
       ), '[]'::jsonb),
       'byProduct', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', amount))
         FROM (
           SELECT p.id::text AS id, p.name_he AS name, COALESCE(SUM(latest.balance_agorot), 0)::text AS amount
           FROM client_assets a
           JOIN clients c ON c.id = a.client_id
           JOIN products p ON p.id = a.product_id
           JOIN LATERAL (
             SELECT b.balance_agorot FROM client_asset_balances b
             WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $3::date
             ORDER BY b.as_of DESC, b.created_at DESC LIMIT 1
           ) latest ON true
           WHERE a.tenant_id = ${TENANT} AND a.managed_by_me AND a.status <> 'transferred'
             AND a.opened_on < $3::date AND (a.closed_on IS NULL OR a.closed_on >= $3::date)
             AND c.tenant_id = ${TENANT} AND c.merged_into_client_id IS NULL
             AND c.archive_reason IS DISTINCT FROM 'mistake'
             AND ($8::uuid IS NULL OR a.investment_track_id = $8::uuid)
           GROUP BY p.id, p.name_he
         ) product_rows
       ), '[]'::jsonb),
       'byInstitution', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', amount))
         FROM (
           SELECT m.id::text AS id, m.name_he AS name, COALESCE(SUM(latest.balance_agorot), 0)::text AS amount
           FROM client_assets a
           JOIN clients c ON c.id = a.client_id
           JOIN manufacturers m ON m.id = a.institution_id
           JOIN LATERAL (
             SELECT b.balance_agorot FROM client_asset_balances b
             WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $3::date
             ORDER BY b.as_of DESC, b.created_at DESC LIMIT 1
           ) latest ON true
           WHERE a.tenant_id = ${TENANT} AND a.managed_by_me AND a.status <> 'transferred'
             AND a.opened_on < $3::date AND (a.closed_on IS NULL OR a.closed_on >= $3::date)
             AND c.tenant_id = ${TENANT} AND c.merged_into_client_id IS NULL
             AND c.archive_reason IS DISTINCT FROM 'mistake'
             AND ($8::uuid IS NULL OR a.investment_track_id = $8::uuid)
           GROUP BY m.id, m.name_he
         ) institution_rows
       ), '[]'::jsonb),
       'byTrack', COALESCE((
         SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name, 'amount', amount))
         FROM (
           SELECT COALESCE(t.id::text, 'none') AS id, COALESCE(t.name_he, 'ללא מסלול') AS name,
                  COALESCE(SUM(latest.balance_agorot), 0)::text AS amount
           FROM client_assets a
           JOIN clients c ON c.id = a.client_id
           LEFT JOIN investment_tracks t ON t.id = a.investment_track_id
           JOIN LATERAL (
             SELECT b.balance_agorot FROM client_asset_balances b
             WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $3::date
             ORDER BY b.as_of DESC, b.created_at DESC LIMIT 1
           ) latest ON true
           WHERE a.tenant_id = ${TENANT} AND a.managed_by_me AND a.status <> 'transferred'
             AND a.opened_on < $3::date AND (a.closed_on IS NULL OR a.closed_on >= $3::date)
             AND c.tenant_id = ${TENANT} AND c.merged_into_client_id IS NULL
             AND c.archive_reason IS DISTINCT FROM 'mistake'
           GROUP BY t.id, t.name_he
         ) track_rows
       ), '[]'::jsonb),
       'lines', COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'id', id, 'clientName', client_name, 'productName', product_name,
           'bucket', bucket, 'onDate', on_date, 'amount', amount, 'formula', formula
         ) ORDER BY amount::numeric DESC, client_name, id)
         FROM (
           SELECT d.id::text AS id, c.full_name AS client_name, p.name_he AS product_name,
                  'absorbed' AS bucket, d.absorbed_on::text AS on_date,
                  d.recognized_net_monthly_ongoing::text AS amount,
                  d.calculation_snapshot->'explanations'->>'trailingNet' AS formula
           FROM deals d
           JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
           JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
           LEFT JOIN products p ON p.id = d.product_id AND p.tenant_id = ${TENANT}
           WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'ABSORBED'
             AND d.absorbed_on >= $2::date AND d.absorbed_on < $3::date
             AND d.recognized_net_monthly_ongoing IS NOT NULL AND d.recognized_net_monthly_ongoing <> 0
             AND c.archive_reason IS DISTINCT FROM 'mistake' AND NOT m.outside_system
           UNION ALL
           SELECT d.id::text, c.full_name, p.name_he, 'pending', d.deal_date::text,
                  d.expected_net_monthly_ongoing::text,
                  d.calculation_snapshot->'explanations'->>'trailingNet'
           FROM deals d
           JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
           JOIN manufacturers m ON m.id = d.manufacturer_id AND m.tenant_id = ${TENANT}
           LEFT JOIN products p ON p.id = d.product_id AND p.tenant_id = ${TENANT}
           WHERE d.tenant_id = ${TENANT} AND d.deal_status = 'SUBMITTED'
             AND d.deal_date >= $2::date AND d.deal_date < $3::date
             AND d.expected_net_monthly_ongoing IS NOT NULL AND d.expected_net_monthly_ongoing <> 0
             AND c.archived_at IS NULL AND c.merged_into_client_id IS NULL
             AND c.archive_reason IS DISTINCT FROM 'mistake' AND NOT m.outside_system
         ) line_rows
       ), '[]'::jsonb)
     ) AS payload`,
    [
      input.today,
      input.selected.start,
      input.selected.end,
      input.anchor.start,
      input.anchor.end,
      input.yearRange.start,
      input.yearRange.end,
      input.trackId,
      input.priorYear.start,
      input.priorYear.end,
    ],
  );
  const payload = rows[0]?.payload ?? {};
  const targets = (payload.targets ?? {}) as { monthly?: string; annual?: string };
  primeMemo(memoKeys.targets, {
    monthlyRecruitmentTarget: toNumber(targets.monthly ?? '0'),
    annualRecruitmentTarget: toNumber(targets.annual ?? '0'),
  });
  primeMemo(memoKeys.tenantName, [{ name: text(payload.tenantName) }]);
  const quietDays = Number(payload.quietDays ?? 90);
  primeMemo(memoKeys.quietDays, [{ quiet_contact_days: quietDays }]);
  primeMemo(memoKeys.revenue(input.anchor.start), list<{ target: string }>(payload.revenue));
  primeMemo(memoKeys.updated, [{ ts: payload.updated == null ? null : new Date(text(payload.updated)) }]);
  const followups = (payload.followups ?? {}) as { visible?: string; openCount?: string; lostCount?: string; potential?: string };
  primeMemo(memoKeys.followups, {
    count: Number(followups.visible ?? 0),
    openCount: Number(followups.openCount ?? 0),
    lostCount: Number(followups.lostCount ?? 0),
    potential: Number(followups.potential ?? 0) / 100,
  });
  const vat = list<{ vat_rate: string | null }>(payload.vat);
  primeMemo(memoKeys.forecastVat, vat);
  primeMemo(
    memoKeys.forecastScope(Number(input.yearRange.start.slice(0, 4))),
    list(payload.forecast).map((row) => {
      const item = row as { institution_id: string; institution_name: string; scope_net: string };
      return { institution_id: item.institution_id, institution_name: item.institution_name, scope_net: text(item.scope_net) };
    }),
  );
  primeMemo(
    memoKeys.forecastScope(Number(input.priorYear.start.slice(0, 4))),
    list(payload.forecastPrior).map((row) => {
      const item = row as { institution_id: string; institution_name: string; scope_net: string };
      return { institution_id: item.institution_id, institution_name: item.institution_name, scope_net: text(item.scope_net) };
    }),
  );
  primeMemo(memoKeys.openExpected, list(payload.openExpected));
  const submitted = payload.submitted as { count: string; amount: string };
  primeMemo(memoKeys.submitted, submitted ? [submitted] : []);
  const waiting = payload.waiting as { count: string };
  primeMemo(memoKeys.waiting, waiting ? [waiting] : []);
  const closing = payload.closing as { count: string; amount: string };
  primeMemo(memoKeys.closing(input.selected.start, input.selected.end), closing ? [closing] : []);
  primeMemo(memoKeys.tasks(input.today), list(payload.tasks));
  primeMemo(memoKeys.quietClients(input.today, quietDays), list(payload.quiet));
  primeMemo(memoKeys.tracks, list(payload.tracks));
  primeMemo(memoKeys.history(input.selected.end, input.trackId), list(payload.history));
  primeMemo(memoKeys.byProduct(input.selected.end, input.trackId), list(payload.byProduct));
  primeMemo(memoKeys.byInstitution(input.selected.end, input.trackId), list(payload.byInstitution));
  primeMemo(memoKeys.byTrack(input.selected.end), list(payload.byTrack));
  primeMemo(memoKeys.groups(input.anchor.start, input.anchor.end), list(payload.groups));
  primeMemo(memoKeys.recruitActuals(input.anchor.start, input.anchor.end), list(payload.actuals));
  primeMemo(memoKeys.recruitOpen(input.anchor.start, input.anchor.end), list(payload.open));
  const cards = payload.cards as Record<string, string>;
  primeMemo(
    memoKeys.cards(input.anchor.start, input.anchor.end, input.yearRange.start, input.yearRange.end, input.today),
    cards ? [cards] : [],
  );
  primeMemo(
    memoKeys.lines(input.selected.start, input.selected.end),
    list<{ id: string; clientName: string; productName: string | null; bucket: 'absorbed' | 'pending'; onDate: string; amount: string; formula: string | null }>(
      payload.lines,
    ).map((row) => ({
      id: row.id,
      clientName: row.clientName,
      productName: row.productName,
      bucket: row.bucket,
      onDate: text(row.onDate).slice(0, 10),
      amount: toNumber(row.amount),
      formula: row.formula,
    })),
  );
}
