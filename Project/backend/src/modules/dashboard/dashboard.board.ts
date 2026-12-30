import { partnerRewardExplanation, scopeForecastExplanation, trailingAddExplanation } from '../../../../shared/explanations.js';
import { labels } from '../../../../shared/labels.js';
import { agorotToNumeric, formatAgorotWords, jsonMoneyToAgorot } from '../commission/money.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { dashboardMemoActive, memoKeys, memoized } from './dashboard.memo.js';
import { loadQuoteBundle } from './dashboard.quote.js';
import { toNumber } from '../../db/numbers.js';
import { isProductType } from '../commission/catalog.js';
import { estimateOn } from '../expected/expected.service.js';
import type { DepositKind } from '../expected/expected.rules.js';
import { forecastShekels, loadAnnualForecast } from '../forecast/forecast.js';
import { salesFollowUpSummary } from '../followups/followups.service.js';
import { recruitmentSummary } from '../targets/targets.service.js';
import { summarizeDeals } from '../deals/deals.model.js';
import { loadNewDealsTrailing, loadNewDealsTrailingLines, loadRaises, loadScopeNet, type NewDealTrailingLine } from './dashboard.income.js';
import {
  aumFigure,
  expectedScopeFigure,
  flowFigure,
  HEADLINE_KPIS,
  monthPartnerReward,
  netGathering,
  periodDelta,
  periodIncome,
  scopeActual,
  type MoneyFigure,
  type MonthReward,
  type PeriodDelta,
} from './dashboard.metrics.js';
import { monthBounds, trailingMonthKeys, type DashboardRange } from './dates.js';
import { loadTrailingBook } from './trailingBook.js';
import { syncPortfolioTask } from '../balances/balances.model.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

export interface BoardKpi {
  id: string;
  label: string;
  tier: 'primary' | 'secondary';
  unit: 'money' | 'count';
  href: string;
  explanation: string;
  missing: boolean;
  value: number;
  delta: PeriodDelta;
  note: string | null;
  expected: { missing: boolean; value: number; explanation: string } | null;
  subLabel: string | null;
  subValue: number | null;
  split: { absorbed: number; pending: number } | null;
  breakdown: { absorbed: NewDealTrailingLine[]; pending: NewDealTrailingLine[] } | null;
}

export interface BoardSlice {
  id: string;
  name: string;
  amount: number;
  percent: number;
}

export interface DashboardBoard {
  updatedAt: string | null;
  quietDays: number;
  kpis: BoardKpi[];
  recruitment: {
    href: string;
    label: string;
    actual: number;
    target: number;
    remaining: number | null;
    percent: number;
    defined: boolean;
    explanation: string;
    note: string;
    groups: Array<{
      id: string;
      name: string;
      measure: 'raise' | 'standing_order';
      actual: number;
      target: number;
      remaining: number | null;
      percent: number;
      defined: boolean;
    }>;
  };
  salesFollowUps: {
    href: string;
    count: number;
    openCount: number;
    lostCount: number;
    potential: number;
    explanation: string;
  };
  revenue: {
    href: string;
    month: string;
    actual: number;
    target: number;
    remaining: number | null;
    percent: number;
    defined: boolean;
    explanation: string;
  };
  pipeline: {
    href: string;
    openCount: number;
    potential: number;
    explanation: string;
    statuses: Array<{ key: string; label: string; count: number; href: string }>;
    waiting: { count: number; href: string; explanation: string };
    closing: { count: number; amount: number; href: string; label: string; explanation: string };
  };
  activity: {
    meetings: Array<{ id: string; title: string; clientName: string; href: string }>;
    tasks: Array<{ id: string; title: string; clientName: string; href: string }>;
    followUps: Array<{ id: string; title: string; clientName: string; href: string }>;
    overdueCount: number;
    overdueHref: string;
    quiet: Array<{ id: string; name: string; href: string; lastContact: string | null }>;
    quietDays: number;
    explanation: string;
  };
  charts: {
    aum: Array<{ date: string; value: number }>;
    income: Array<{ month: string; trailing: number; scope: number }>;
    gathering: Array<{ month: string; raises: number; redemptions: number }>;
    byProduct: BoardSlice[];
    byInstitution: BoardSlice[];
    byTrack: BoardSlice[];
  };
  tracks: Array<{ id: string; name: string }>;
}

interface PeriodFacts {
  aum: MoneyFigure;
  outside: number;
  trailingNet: number;
  trailingGross: number;
  trailingAnnual: number;
  missingRules: number;
  scopeNet: number;
  clawback: number;
  scopeActual: number;
  expectedScope: MoneyFigure & { unquoted: number };
  newDealsTrailing: number;
  expectedNewDealsTrailing: MoneyFigure & { unquoted: number };
  income: number;
  raises: number;
  redemptions: number;
  netRaise: number;
  reward: MonthReward;
  clients: number;
  newClients: number;
}

function words(value: number): string {
  return formatAgorotWords(jsonMoneyToAgorot(value));
}

function shekels(value: string): number {
  return toNumber(value);
}

const ACTIVE_AT = `
  a.tenant_id = ${TENANT}
  AND a.managed_by_me
  AND a.status <> 'transferred'
  AND a.opened_on < $1::date
  AND (a.closed_on IS NULL OR a.closed_on >= $1::date)
  AND c.tenant_id = ${TENANT}
  AND c.merged_into_client_id IS NULL
  AND c.archive_reason IS DISTINCT FROM 'mistake'
`;

async function loadAum(db: Db, periodEnd: string, trackId: string | null = null): Promise<MoneyFigure> {
  return memoized(memoKeys.aum(periodEnd, trackId), async () => {
  const rows = await queryRows<{ active: string; with_reading: string; total: string }>(
    db,
    `SELECT
       count(*)::text AS active,
       count(latest.balance_agorot)::text AS with_reading,
       COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100 AS total
     FROM client_assets a
     JOIN clients c ON c.id = a.client_id
     LEFT JOIN LATERAL (
       SELECT b.balance_agorot
       FROM client_asset_balances b
       WHERE b.asset_id = a.id
         AND b.tenant_id = ${TENANT}
         AND b.as_of < $1::date
       ORDER BY b.as_of DESC, b.created_at DESC
       LIMIT 1
     ) latest ON true
     WHERE ${ACTIVE_AT}
       AND ($2::uuid IS NULL OR a.investment_track_id = $2::uuid)`,
    [periodEnd, trackId],
  );
  const row = rows[0];
  if (!row) return aumFigure(0, 0, 0);
  return aumFigure(Number(row.active), Number(row.with_reading), shekels(String(row.total)));
  });
}

/** Balances at companies outside the system (e.g. managed by the bank): client assets, never AUM. */
async function loadOutside(db: Db, periodEnd: string): Promise<number> {
  return memoized(memoKeys.outside(periodEnd), async () => {
  const rows = await queryRows<{ total: string }>(
    db,
    `SELECT COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100 AS total
     FROM client_assets a
     JOIN clients c ON c.id = a.client_id
     JOIN manufacturers m ON m.id = a.institution_id AND m.outside_system
     JOIN LATERAL (
       SELECT b.balance_agorot
       FROM client_asset_balances b
       WHERE b.asset_id = a.id
         AND b.tenant_id = ${TENANT}
         AND b.as_of < $1::date
       ORDER BY b.as_of DESC, b.created_at DESC
       LIMIT 1
     ) latest ON true
     WHERE a.tenant_id = ${TENANT}
       AND a.status <> 'transferred'
       AND a.opened_on < $1::date
       AND (a.closed_on IS NULL OR a.closed_on >= $1::date)
       AND c.tenant_id = ${TENANT}
       AND c.merged_into_client_id IS NULL
       AND c.archive_reason IS DISTINCT FROM 'mistake'`,
    [periodEnd],
  );
  return shekels(String(rows[0]?.total ?? '0'));
  });
}

async function loadRedemptions(db: Db, start: string, end: string): Promise<number> {
  return memoized(memoKeys.redemptions(start, end), async () => {
  const rows = await queryRows<{ amount: string }>(
    db,
    `SELECT COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100 AS amount
     FROM client_assets a
     JOIN clients c ON c.id = a.client_id AND c.tenant_id = ${TENANT}
     JOIN LATERAL (
       SELECT b.balance_agorot
       FROM client_asset_balances b
       WHERE b.asset_id = a.id
         AND b.tenant_id = ${TENANT}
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
           AND c.archived_at >= $1::timestamptz
           AND c.archived_at < $2::timestamptz
           AND (a.closed_on IS NULL OR a.closed_on >= c.archived_at::date)
         )
       )`,
    [start, end],
  );
  return shekels(String(rows[0]?.amount ?? '0'));
  });
}

async function loadClients(db: Db, start: string, end: string): Promise<{ active: number; fresh: number }> {
  return memoized(memoKeys.clients(start, end), async () => {
  const rows = await queryRows<{ active: string; fresh: string }>(
    db,
    `SELECT
       count(*) FILTER (
         WHERE c.merged_into_client_id IS NULL AND c.archived_at IS NULL
       )::text AS active,
       count(*) FILTER (
         WHERE c.merged_into_client_id IS NULL
           AND c.archived_at IS NULL
           AND (
             (c.created_at >= $1::timestamptz AND c.created_at < $2::timestamptz)
             OR (
               (SELECT min(d.deal_date) FROM deals d WHERE d.client_id = c.id AND d.tenant_id = ${TENANT}) >= $1::date
               AND (SELECT min(d.deal_date) FROM deals d WHERE d.client_id = c.id AND d.tenant_id = ${TENANT}) < $2::date
             )
           )
       )::text AS fresh
     FROM clients c
     WHERE c.tenant_id = ${TENANT}`,
    [start, end],
  );
  return { active: Number(rows[0]?.active ?? 0), fresh: Number(rows[0]?.fresh ?? 0) };
  });
}

export interface ExpectedScopeRow {
  id: string;
  company_id: string;
  product_type: string;
  deposit_kind: DepositKind;
  expected_amount_agorot: string;
  expected_date: string;
  client_id: string;
  deal_kind_id: string | null;
  inheritance_origin: string | null;
}

export async function buildExpectedScope(db: Db, rows: ExpectedScopeRow[]): Promise<MoneyFigure & { unquoted: number }> {
  let quoted = 0;
  let agorot = 0;
  for (const row of rows) {
    if (!isProductType(row.product_type)) continue;
    try {
      const estimate = await estimateOn(db, {
        companyId: row.company_id,
        productType: row.product_type,
        depositKind: row.deposit_kind,
        amountShekels: agorotToNumeric(BigInt(row.expected_amount_agorot)),
        expectedDate: row.expected_date.slice(0, 10),
        clientId: row.client_id,
        ...(row.deal_kind_id ? { dealKindId: row.deal_kind_id } : {}),
        ...(row.inheritance_origin ? { inheritanceOrigin: row.inheritance_origin } : {}),
      });
      if (estimate.scopeNetAgorot == null) {
        // Ready with no commission at all is a deal kind that pays none: a known zero, not a missing quote.
        if (estimate.ready && estimate.ongoingAgorot == null) quoted += 1;
        continue;
      }
      quoted += 1;
      agorot += estimate.scopeNetAgorot;
    } catch {
      continue;
    }
  }
  return { ...expectedScopeFigure(rows.length, quoted, agorot / 100), unquoted: rows.length - quoted };
}

async function loadExpectedScope(db: Db, start: string, end: string): Promise<MoneyFigure & { unquoted: number }> {
  return memoized(memoKeys.expected(start, end), async () => {
    if (dashboardMemoActive()) {
      const bundle = await loadQuoteBundle(db);
      const rows = bundle.expected.filter((row) => row.expected_date >= start && row.expected_date < end);
      return buildExpectedScope(db, rows);
    }
    const rows = await queryRows<ExpectedScopeRow>(
      db,
      `SELECT e.id, e.company_id, e.product_type, e.deposit_kind,
              e.expected_amount_agorot::text, e.expected_date::text, e.client_id,
              e.deal_kind_id, e.inheritance_origin
       FROM expected_deals e
       JOIN clients c ON c.id = e.client_id AND c.tenant_id = ${TENANT}
       WHERE e.tenant_id = ${TENANT}
         AND e.status IN ('expected', 'in_progress')
         AND e.expected_date >= $1::date
         AND e.expected_date < $2::date
         AND c.archived_at IS NULL
         AND c.merged_into_client_id IS NULL`,
      [start, end],
    );
    return buildExpectedScope(db, rows);
  });
}

async function loadFacts(db: Db, start: string, end: string, trackId: string | null = null): Promise<PeriodFacts> {
  const lastDay = new Date(`${end}T00:00:00Z`);
  lastDay.setUTCDate(lastDay.getUTCDate() - 1);
  const trailMonth = monthBounds(lastDay.getUTCFullYear(), lastDay.getUTCMonth() + 1);
  const aum = await loadAum(db, end, trackId);
  const outside = await loadOutside(db, end);
  const scope = await loadScopeNet(db, start, end);
  const raises = await loadRaises(db, start, end);
  const redemptions = await loadRedemptions(db, start, end);
  const clients = await loadClients(db, start, end);
  const expectedScope = await loadExpectedScope(db, start, end);
  const newDeals = await loadNewDealsTrailing(db, start, end);
  const intake = await summarizeDeals(db, { range: { start, end } });
  const trailing = await loadTrailingBook(db, trailMonth.start, trailMonth.end);
  const trailingNet = trailing.monthlyNetAgorot / 100;
  const trailingGross = trailing.monthlyGrossAgorot / 100;
  const actual = scopeActual(scope.scopeNet, scope.clawback);
  return {
    aum,
    outside,
    trailingNet,
    trailingGross,
    trailingAnnual: trailing.annualNetAgorot / 100,
    missingRules: trailing.missingRuleCount,
    scopeNet: scope.scopeNet,
    clawback: scope.clawback,
    scopeActual: actual,
    expectedScope,
    newDealsTrailing: newDeals.trailingNet,
    expectedNewDealsTrailing: {
      ...expectedScopeFigure(newDeals.expectedCount, newDeals.expectedQuoted, newDeals.expectedTrailing),
      unquoted: newDeals.expectedCount - newDeals.expectedQuoted,
    },
    income: periodIncome(trailingNet, scope.scopeNet, scope.clawback),
    raises,
    redemptions,
    netRaise: netGathering(raises, redemptions),
    reward: monthPartnerReward({
      absorbedScope: scope.scopeNet,
      pendingScope: intake.pendingNetScope,
      absorbedTrailing: newDeals.trailingNet,
      pendingTrailing: intake.pendingNetMonthly,
    }),
    clients: clients.active,
    newClients: clients.fresh,
  };
}

function dealsHref(bounds: { start: string; end: string }): string {
  const month = monthBounds(Number(bounds.start.slice(0, 4)), Number(bounds.start.slice(5, 7)));
  if (bounds.start === month.start && bounds.end === month.end) return `/deals?month=${bounds.start.slice(0, 7)}`;
  return `/deals?year=${bounds.start.slice(0, 4)}`;
}

function kpi(input: {
  id: string;
  label: string;
  tier: 'primary' | 'secondary';
  unit: 'money' | 'count';
  href: string;
  explanation: string;
  figure: MoneyFigure;
  previous: number | null;
  lowerIsBetter?: boolean;
  note?: string | null;
  expected?: BoardKpi['expected'];
  subLabel?: string | null;
  subValue?: number | null;
  split?: BoardKpi['split'];
  breakdown?: BoardKpi['breakdown'];
}): BoardKpi {
  const current = input.figure.missing ? null : input.figure.value;
  return {
    id: input.id,
    label: input.label,
    tier: input.tier,
    unit: input.unit,
    href: input.href,
    explanation: input.figure.missing ? 'אין נתונים לתקופה' : input.explanation,
    missing: input.figure.missing,
    value: input.figure.value,
    delta: periodDelta(current, input.figure.missing ? null : input.previous, input.lowerIsBetter ?? false),
    note: input.note ?? null,
    expected: input.expected ?? null,
    subLabel: input.subLabel ?? null,
    subValue: input.subValue ?? null,
    split: input.split ?? null,
    breakdown: input.breakdown ?? null,
  };
}

function slices(rows: Array<{ id: string; name: string; amount: string }>): BoardSlice[] {
  const parsed = rows.map((row) => ({ id: row.id, name: row.name, amount: shekels(String(row.amount)) / 100 }));
  const total = parsed.reduce((sum, row) => sum + row.amount, 0);
  return parsed
    .map((row) => ({ ...row, amount: Math.round(row.amount * 100) / 100, percent: total > 0 ? Math.round((row.amount / total) * 1000) / 10 : 0 }))
    .sort((left, right) => right.amount - left.amount);
}

export async function loadBoard(
  db: Db,
  input: {
    range: DashboardRange;
    year: number;
    month: number;
    bounds: { start: string; end: string };
    previous: { start: string; end: string };
    today: string;
    monthLabel: string;
    trackId?: string | null;
  },
): Promise<DashboardBoard> {
  const portfolio = await syncPortfolioTask(db, input.today);
  const anchor = monthBounds(input.year, input.month);
  const ytd = { start: `${input.year}-01-01`, end: anchor.end };
  const trackId = input.trackId ?? null;
  const current = await loadFacts(db, input.bounds.start, input.bounds.end, trackId);
  const trailingLines = await loadNewDealsTrailingLines(db, input.bounds.start, input.bounds.end);
  const prior = await loadFacts(db, input.previous.start, input.previous.end, trackId);
  const ytdRaises = await loadRaises(db, ytd.start, ytd.end);
  const priorYtd = await loadRaises(db, `${input.year - 1}-01-01`, monthBounds(input.year - 1, input.month).end);
  const forecast = await loadAnnualForecast(db, input.year);
  const recruitment = await recruitmentSummary(db, anchor.start, anchor.end);
  const followUpSummary = await salesFollowUpSummary(db);
  const forecastNet = forecastShekels(forecast.totals.totalNetAgorot);
  const priorForecast = await loadAnnualForecast(db, input.year - 1);
  const priorForecastNet = forecastShekels(priorForecast.totals.totalNetAgorot);
  const monthFacts = input.bounds.start === anchor.start && input.bounds.end === anchor.end
    ? current
    : await loadFacts(db, anchor.start, anchor.end, trackId);
  const revenueRows = await memoized(memoKeys.revenue(anchor.start), () => queryRows<{ target: string }>(
    db,
    `SELECT target_agorot::text AS target
     FROM monthly_revenue_targets
     WHERE month = $1::date AND tenant_id = ${TENANT}`,
    [anchor.start],
  ));
  const revenueTarget = Number(revenueRows[0]?.target ?? 0) / 100;
  const href = dealsHref(input.bounds);
  const singleMonth = href.startsWith('/deals?month=');
  const raisesLabel = singleMonth ? 'גיוסים החודש' : 'גיוסים';
  const trailingTip = `הכנסה חודשית מנפרעים לפי יתרת כל הנכסים הפעילים, כולל גיוסים חדשים שנקלטו. עמלת נפרעים מציגה רק את החלק של הגיוסים החדשים בתקופה, והוא כבר כלול כאן. ברוטו ${words(current.trailingGross)}, נטו ${words(current.trailingNet)}. לשנה ${words(current.trailingAnnual)}.`;
  const updated = await memoized(memoKeys.updated, () => queryRows<{ ts: Date | null }>(
    db,
    `SELECT max(ts) AS ts FROM (
       SELECT max(updated_at) AS ts FROM deals WHERE tenant_id = ${TENANT}
       UNION ALL
       SELECT max(created_at) FROM client_asset_balances WHERE tenant_id = ${TENANT}
       UNION ALL
       SELECT max(created_at) FROM client_assets WHERE tenant_id = ${TENANT}
       UNION ALL
       SELECT max(updated_at) FROM expected_deals WHERE tenant_id = ${TENANT}
     ) marks`,
  ));
  const quietRows = await memoized(memoKeys.quietDays, () => queryRows<{ quiet_contact_days: number }>(
    db,
    `SELECT quiet_contact_days FROM tenants WHERE id = ${TENANT}`,
  ));
  const quietDays = quietRows[0]?.quiet_contact_days ?? 90;
  const openExpected = await memoized(memoKeys.openExpected, () => queryRows<{ status: string; count: string; amount: string }>(
    db,
    `SELECT e.status, count(*)::text AS count, COALESCE(SUM(e.expected_amount_agorot), 0)::text AS amount
     FROM expected_deals e
     JOIN clients c ON c.id = e.client_id AND c.tenant_id = ${TENANT}
     WHERE e.tenant_id = ${TENANT}
       AND e.status IN ('expected', 'in_progress')
       AND c.archived_at IS NULL
       AND c.merged_into_client_id IS NULL
     GROUP BY e.status`,
  ));
  const submitted = await memoized(memoKeys.submitted, () => queryRows<{ count: string; amount: string }>(
    db,
    `SELECT count(*)::text AS count, COALESCE(SUM(d.expected_amount), 0)::text AS amount
     FROM deals d
     JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
     WHERE d.tenant_id = ${TENANT}
       AND d.deal_status = 'SUBMITTED'
       AND c.archived_at IS NULL
       AND c.merged_into_client_id IS NULL`,
  ));
  const waiting = await memoized(memoKeys.waiting, () => queryRows<{ count: string }>(
    db,
    `SELECT count(*)::text AS count
     FROM deals d
     JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
     WHERE d.tenant_id = ${TENANT}
       AND d.deal_status = 'ABSORBED'
       AND d.reconciliation_status = 'PENDING_REVIEW'
       AND c.archived_at IS NULL`,
  ));
  const closing = await memoized(memoKeys.closing(input.bounds.start, input.bounds.end), () => queryRows<{ count: string; amount: string }>(
    db,
    `SELECT count(*)::text AS count, COALESCE(SUM(e.expected_amount_agorot), 0)::text AS amount
     FROM expected_deals e
     JOIN clients c ON c.id = e.client_id AND c.tenant_id = ${TENANT}
     WHERE e.tenant_id = ${TENANT}
       AND e.status IN ('expected', 'in_progress')
       AND e.expected_date >= $1::date
       AND e.expected_date < $2::date
       AND c.archived_at IS NULL`,
    [input.bounds.start, input.bounds.end],
  ));
  const statusCount = new Map(openExpected.map((row) => [row.status, Number(row.count)]));
  const potentialAgorot = openExpected.reduce((sum, row) => sum + Number(row.amount), 0);
  const submittedAmount = shekels(submitted[0]?.amount ?? '0');
  const potential = potentialAgorot / 100 + submittedAmount;
  const tasks = await memoized(memoKeys.tasks(input.today), () => queryRows<{
    id: string;
    title: string;
    client_id: string | null;
    client_name: string | null;
    key: string;
    due_on: string;
    portfolio_quarter: string | null;
  }>(
    db,
    `SELECT t.id, t.title, t.client_id, c.full_name AS client_name, k.key, t.due_on::text AS due_on, t.portfolio_quarter
     FROM tasks t
     LEFT JOIN clients c ON c.id = t.client_id AND c.tenant_id = ${TENANT}
     JOIN task_kinds k ON k.id = t.task_kind_id
     WHERE t.tenant_id = ${TENANT}
       AND t.done_at IS NULL
       AND t.due_on <= $1::date
       AND (t.client_id IS NULL OR c.archived_at IS NULL)
     ORDER BY t.due_on, t.created_at
     LIMIT 40`,
    [input.today],
  ));
  const linkTask = (row: { id: string; title: string; client_id: string | null; client_name: string | null; portfolio_quarter: string | null }) => ({
    id: row.id,
    title: row.title,
    clientName: row.portfolio_quarter ? portfolio.label : (row.client_name ?? ''),
    href: row.client_id ? `/clients?client=${row.client_id}` : '/import',
  });
  const todayRows = tasks.filter((row) => row.due_on === input.today);
  const quiet = await memoized(memoKeys.quietClients(input.today, quietDays), () =>
    queryRows<{ id: string; full_name: string; last_contact: string | null }>(
    db,
    `SELECT c.id, c.full_name,
            GREATEST(
              c.last_contact_on,
              (
                SELECT max(t.done_at)::date
                FROM tasks t
                JOIN task_kinds k ON k.id = t.task_kind_id
                WHERE t.client_id = c.id
                  AND t.done_at IS NOT NULL
                  AND k.key IN ('meeting', 'call')
              )
            )::text AS last_contact
     FROM clients c
     WHERE c.tenant_id = ${TENANT}
       AND c.archived_at IS NULL
       AND c.merged_into_client_id IS NULL
       AND (
         GREATEST(
           c.last_contact_on,
           (
             SELECT max(t.done_at)::date
             FROM tasks t
             JOIN task_kinds k ON k.id = t.task_kind_id
             WHERE t.client_id = c.id AND t.done_at IS NOT NULL AND k.key IN ('meeting', 'call')
           )
         ) IS NULL
         OR GREATEST(
           c.last_contact_on,
           (
             SELECT max(t.done_at)::date
             FROM tasks t
             JOIN task_kinds k ON k.id = t.task_kind_id
             WHERE t.client_id = c.id AND t.done_at IS NOT NULL AND k.key IN ('meeting', 'call')
           )
         ) < ($1::date - $2::int)
       )
     ORDER BY last_contact NULLS FIRST, c.full_name
     LIMIT 8`,
    [input.today, quietDays],
  ));
  const months = trailingMonthKeys(input.bounds.end);
  const income = [];
  const gathering = [];
  for (const month of months) {
    const bounds = monthBounds(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
    const trail = await loadTrailingBook(db, bounds.start, bounds.end);
    const scope = await loadScopeNet(db, bounds.start, bounds.end);
    const raises = await loadRaises(db, bounds.start, bounds.end);
    const redemptions = await loadRedemptions(db, bounds.start, bounds.end);
    income.push({
      month,
      trailing: trail.monthlyNetAgorot / 100,
      scope: scopeActual(scope.scopeNet, scope.clawback),
    });
    gathering.push({ month, raises, redemptions });
  }
  const history = await memoized(memoKeys.history(input.bounds.end, trackId), () => queryRows<{ as_of: string; total: string }>(
    db,
    `WITH cuts AS (
       SELECT DISTINCT b.as_of
       FROM client_asset_balances b
       WHERE b.tenant_id = ${TENANT}
         AND b.as_of < $1::date
     )
     SELECT cuts.as_of::text AS as_of,
       (
         SELECT COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100
         FROM client_assets a
         JOIN clients c ON c.id = a.client_id
         JOIN LATERAL (
           SELECT b.balance_agorot
           FROM client_asset_balances b
           WHERE b.asset_id = a.id
             AND b.tenant_id = ${TENANT}
             AND b.as_of <= cuts.as_of
           ORDER BY b.as_of DESC, b.created_at DESC
           LIMIT 1
         ) latest ON true
         WHERE a.tenant_id = ${TENANT}
           AND a.managed_by_me
           AND a.status <> 'transferred'
           AND a.opened_on <= cuts.as_of
           AND (a.closed_on IS NULL OR a.closed_on >= cuts.as_of)
           AND c.merged_into_client_id IS NULL
           AND c.archive_reason IS DISTINCT FROM 'mistake'
           AND ($2::uuid IS NULL OR a.investment_track_id = $2::uuid)
       )::text AS total
     FROM cuts
     ORDER BY cuts.as_of`,
    [input.bounds.end, trackId],
  ));
  const byProduct = slices(
    await memoized(memoKeys.byProduct(input.bounds.end, trackId), () => queryRows<{ id: string; name: string; amount: string }>(
      db,
      `SELECT p.id::text AS id, p.name_he AS name, COALESCE(SUM(latest.balance_agorot), 0)::text AS amount
       FROM client_assets a
       JOIN clients c ON c.id = a.client_id
       JOIN products p ON p.id = a.product_id
       JOIN LATERAL (
         SELECT b.balance_agorot
         FROM client_asset_balances b
         WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $1::date
         ORDER BY b.as_of DESC, b.created_at DESC
         LIMIT 1
       ) latest ON true
       WHERE ${ACTIVE_AT}
         AND ($2::uuid IS NULL OR a.investment_track_id = $2::uuid)
       GROUP BY p.id, p.name_he`,
      [input.bounds.end, trackId],
    )),
  );
  const byInstitution = slices(
    await memoized(memoKeys.byInstitution(input.bounds.end, trackId), () => queryRows<{ id: string; name: string; amount: string }>(
      db,
      `SELECT m.id::text AS id, m.name_he AS name, COALESCE(SUM(latest.balance_agorot), 0)::text AS amount
       FROM client_assets a
       JOIN clients c ON c.id = a.client_id
       JOIN manufacturers m ON m.id = a.institution_id
       JOIN LATERAL (
         SELECT b.balance_agorot
         FROM client_asset_balances b
         WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $1::date
         ORDER BY b.as_of DESC, b.created_at DESC
         LIMIT 1
       ) latest ON true
       WHERE ${ACTIVE_AT}
         AND ($2::uuid IS NULL OR a.investment_track_id = $2::uuid)
       GROUP BY m.id, m.name_he`,
      [input.bounds.end, trackId],
    )),
  );
  const byTrack = slices(
    await memoized(memoKeys.byTrack(input.bounds.end), () => queryRows<{ id: string; name: string; amount: string }>(
      db,
      `SELECT COALESCE(it.id::text, 'none') AS id,
              COALESCE(it.name_he, 'ללא מסלול') AS name,
              COALESCE(SUM(latest.balance_agorot), 0)::text AS amount
       FROM client_assets a
       JOIN clients c ON c.id = a.client_id
       LEFT JOIN investment_tracks it ON it.id = a.investment_track_id
       JOIN LATERAL (
         SELECT b.balance_agorot
         FROM client_asset_balances b
         WHERE b.asset_id = a.id AND b.tenant_id = ${TENANT} AND b.as_of < $1::date
         ORDER BY b.as_of DESC, b.created_at DESC
         LIMIT 1
       ) latest ON true
       WHERE ${ACTIVE_AT}
       GROUP BY it.id, it.name_he`,
      [input.bounds.end],
    )),
  );
  const tracks = await memoized(memoKeys.tracks, () => queryRows<{ id: string; name: string }>(
    db,
    `SELECT id::text AS id, name_he AS name FROM investment_tracks WHERE active ORDER BY sort_order, name_he`,
  ));
  const revenueDefined = revenueTarget > 0;
  const revenuePercent = revenueDefined ? Math.round((monthFacts.income / revenueTarget) * 1000) / 10 : 0;
  const netNote = current.redemptions === 0 ? 'אין פדיונות בתקופה, ולכן הגיוס הנטו שווה לגיוסים.' : null;

  return {
    updatedAt: updated[0]?.ts ? new Date(updated[0].ts).toISOString() : null,
    quietDays,
    kpis: [
      kpi({
        id: HEADLINE_KPIS[0].id,
        label: HEADLINE_KPIS[0].label,
        tier: 'primary',
        unit: 'money',
        href: '/clients',
        explanation: `סכום היתרה האחרונה של כל נכס פעיל נכון לסוף התקופה: ${words(current.aum.value)}.`,
        figure: current.aum,
        previous: prior.aum.missing ? null : prior.aum.value,
      }),
      kpi({
        id: HEADLINE_KPIS[1].id,
        label: HEADLINE_KPIS[1].label,
        tier: 'primary',
        unit: 'money',
        href,
        explanation: `גיוסים ${words(current.raises)} פחות פדיונות ${words(current.redemptions)}.`,
        figure: flowFigure(current.netRaise),
        previous: prior.netRaise,
        note: netNote,
      }),
      kpi({
        id: HEADLINE_KPIS[2].id,
        label: HEADLINE_KPIS[2].label,
        tier: 'primary',
        unit: 'money',
        href,
        explanation: scopeForecastExplanation(),
        figure: flowFigure(current.reward.scope),
        previous: prior.reward.scope,
        split: { absorbed: current.reward.scopeAbsorbed, pending: current.reward.scopePending },
      }),
      kpi({
        id: HEADLINE_KPIS[3].id,
        label: HEADLINE_KPIS[3].label,
        tier: 'primary',
        unit: 'money',
        href,
        explanation: trailingAddExplanation(),
        figure: flowFigure(current.reward.trailing),
        previous: prior.reward.trailing,
        split: { absorbed: current.reward.trailingAbsorbed, pending: current.reward.trailingPending },
      }),
      kpi({
        id: HEADLINE_KPIS[4].id,
        label: HEADLINE_KPIS[4].label,
        tier: 'primary',
        unit: 'money',
        href,
        explanation: partnerRewardExplanation(),
        figure: flowFigure(current.reward.total),
        previous: prior.reward.total,
        split: { absorbed: current.reward.totalAbsorbed, pending: current.reward.totalPending },
      }),
      kpi({
        id: 'trailing',
        label: 'הכנסה חודשית מנפרעים',
        tier: 'secondary',
        unit: 'money',
        href: '/clients',
        explanation: trailingTip,
        figure: flowFigure(current.trailingNet),
        previous: prior.trailingNet,
        note: current.missingRules > 0 ? `חסר כלל נפרעים · ${current.missingRules}` : null,
        subLabel: 'לשנה',
        subValue: current.trailingAnnual,
      }),
      kpi({
        id: 'scope',
        label: 'עמלת היקף',
        tier: 'secondary',
        unit: 'money',
        href,
        explanation: `בפועל: עסקאות שנקלטו בתקופה, נטו אחרי קלאוובק (${words(current.scopeActual)}). צפוי לא נכלל בסכום הזה.`,
        figure: flowFigure(current.scopeActual),
        previous: prior.scopeActual,
        expected: {
          missing: current.expectedScope.missing,
          value: current.expectedScope.value,
          explanation: current.expectedScope.unquoted > 0 && current.expectedScope.missing
            ? `${current.expectedScope.unquoted} עסקאות ללא הצעת מחיר`
            : `צפוי: עסקאות פתוחות שתאריך הסגירה שלהן בתקופה, עמלת היקף נטו ${words(current.expectedScope.value)}. לא סוכם עם בפועל.`,
        },
      }),
      kpi({
        id: 'newDealsTrailing',
        label: 'עמלת נפרעים',
        tier: 'secondary',
        unit: 'money',
        href,
        explanation:
          'עמלת הנפרעים החודשית נטו מגיוסים חדשים שנקלטו בתקופה הנבחרת. סכום זה כבר כלול אוטומטית גם ב\'הכנסה חודשית מנפרעים\'.',
        figure: flowFigure(current.newDealsTrailing),
        previous: prior.newDealsTrailing,
        expected: {
          missing: current.expectedNewDealsTrailing.missing,
          value: current.expectedNewDealsTrailing.value,
          explanation: current.expectedNewDealsTrailing.unquoted > 0 && current.expectedNewDealsTrailing.missing
            ? `${current.expectedNewDealsTrailing.unquoted} עסקאות ללא הצעת מחיר`
            : `צפוי: עסקאות שממתינות לביצוע בתקופה, עמלת נפרעים נטו ${words(current.expectedNewDealsTrailing.value)}. לא סוכם עם בפועל.`,
        },
        breakdown: {
          absorbed: trailingLines.filter((line) => line.bucket === 'absorbed'),
          pending: trailingLines.filter((line) => line.bucket === 'pending'),
        },
      }),
      kpi({
        id: 'raises',
        label: raisesLabel,
        tier: 'secondary',
        unit: 'money',
        href,
        explanation: `עסקאות שנחשבות לגיוס לפי תאריך העסקה. כל עסקה נספרת פעם אחת גם אם היא מקושרת לכמה נכסים. ${words(current.raises)}.`,
        figure: flowFigure(current.raises),
        previous: prior.raises,
      }),
      kpi({
        id: 'raisesYear',
        label: 'גיוסים מתחילת השנה',
        tier: 'secondary',
        unit: 'money',
        href: `/deals?year=${input.year}`,
        explanation: `אותו כלל גיוס מתחילת ${input.year} ועד סוף ${input.monthLabel}: ${words(ytdRaises)}.`,
        figure: flowFigure(ytdRaises),
        previous: priorYtd,
      }),
      kpi({
        id: 'redemptions',
        label: 'פדיונות',
        tier: 'secondary',
        unit: 'money',
        href: '/clients',
        explanation: `יתרת מוצרים שבוטלו או לקוחות שעזבו בתקופה: ${words(current.redemptions)}.`,
        figure: flowFigure(current.redemptions),
        previous: prior.redemptions,
        lowerIsBetter: true,
      }),
      kpi({
        id: 'clients',
        label: 'לקוחות',
        tier: 'secondary',
        unit: 'count',
        href: '/clients',
        explanation: `${current.clients} לקוחות פעילים. חדשים בתקופה: ${current.newClients} (לקוח שנוצר או שהעסקה הראשונה שלו בתקופה; בלי ארכיון ובלי מחיקה).`,
        figure: flowFigure(current.clients),
        previous: prior.clients,
        subLabel: 'חדשים',
        subValue: current.newClients,
      }),
      ...(current.outside > 0
        ? [
            kpi({
              id: 'outside',
              label: 'נכסים מחוץ למערכת',
              tier: 'secondary',
              unit: 'money',
              href: '/clients',
              explanation: `נכסים בחברה שמחוץ למערכת, למשל מוצר שמנוהל בבנק: ${words(current.outside)}. הם נספרים בסך נכסי הלקוחות, אבל לא בנכסים בניהול, לא בשכר הבסיס ולא בעמלות היקף.`,
              figure: flowFigure(current.outside),
              previous: prior.outside,
            }),
          ]
        : []),
      kpi({
        id: 'forecast',
        label: 'תחזית שנתית',
        tier: 'secondary',
        unit: 'money',
        href: `/forecast?year=${input.year}`,
        explanation: forecast.explanation,
        figure: flowFigure(forecastNet),
        previous: priorForecastNet,
      }),
      kpi({
        id: 'tasksToday',
        label: 'משימות להיום',
        tier: 'secondary',
        unit: 'count',
        href: '/tasks?due=today',
        explanation: 'משימות פתוחות להיום, בלי פגישות ומעקבים שמוצגים בנפרד.',
        figure: flowFigure(todayRows.filter((row) => row.key !== 'meeting' && row.key !== 'follow_up').length),
        previous: null,
      }),
      kpi({
        id: 'targets',
        label: 'יעדים חודשיים',
        tier: 'secondary',
        unit: 'money',
        href: `/targets?month=${anchor.start.slice(0, 7)}`,
        explanation: recruitment.explanation,
        figure: flowFigure(recruitment.valueShekels),
        previous: null,
        note: recruitment.note,
      }),
    ],
    recruitment: {
      href: `/targets?month=${anchor.start.slice(0, 7)}`,
      label: input.monthLabel,
      actual: recruitment.valueShekels,
      target: recruitment.targetShekels,
      remaining: recruitment.remainingShekels,
      percent: recruitment.percent,
      defined: recruitment.defined,
      explanation: recruitment.explanation,
      note: recruitment.note,
      groups: recruitment.groups,
    },
    salesFollowUps: {
      href: '/today',
      count: followUpSummary.count,
      openCount: followUpSummary.openCount,
      lostCount: followUpSummary.lostCount,
      potential: followUpSummary.potential,
      explanation: 'הספירה היא רשימת הפולואפים במסך היום. היא לא מתווספת לעסקאות הצפויות, כדי שאותו סכום לא ייספר פעמיים.',
    },
    revenue: {
      href: `/targets?month=${anchor.start.slice(0, 7)}`,
      month: anchor.start.slice(0, 7),
      actual: monthFacts.income,
      target: revenueTarget,
      remaining: revenueDefined ? Math.max(0, Math.round((revenueTarget - monthFacts.income) * 100) / 100) : null,
      percent: revenuePercent,
      defined: revenueDefined,
      explanation: revenueDefined
        ? `יעד הכנסה חודשי ${words(revenueTarget)} מול סך ההכנסות של החודש ${words(monthFacts.income)}. נותר ${words(Math.max(0, revenueTarget - monthFacts.income))}.`
        : 'לא הוגדר יעד הכנסה לחודש הזה. השמירה כאן לא פותחת גרסת הסכם.',
    },
    pipeline: {
      href: '/expected',
      openCount: openExpected.reduce((sum, row) => sum + Number(row.count), 0) + Number(submitted[0]?.count ?? 0),
      potential,
      explanation: 'עסקאות צפויות ובטיפול, ועסקאות שממתינות לביצוע. כל עסקה נספרת פעם אחת. הסכום הוא פוטנציאל הגיוס, לא עמלה.',
      statuses: [
        { key: 'expected', label: 'צפויה', count: statusCount.get('expected') ?? 0, href: '/expected?status=expected' },
        { key: 'in_progress', label: 'בטיפול', count: statusCount.get('in_progress') ?? 0, href: '/expected?status=in_progress' },
        { key: 'SUBMITTED', label: labels.dealStatus.SUBMITTED, count: Number(submitted[0]?.count ?? 0), href: '/deals?dealStatus=SUBMITTED' },
      ],
      waiting: {
        count: Number(waiting[0]?.count ?? 0),
        href: '/deals?dealStatus=ABSORBED',
        explanation: 'עסקאות שנקלטו וממתינות לאימות. זה הסטטוס PENDING_REVIEW.',
      },
      closing: {
        count: Number(closing[0]?.count ?? 0),
        amount: Number(closing[0]?.amount ?? 0) / 100,
        href: '/expected',
        label: singleMonth ? 'צפויות להיסגר החודש' : 'צפויות להיסגר בתקופה',
        explanation: 'עסקאות פתוחות שתאריך הסגירה הצפוי שלהן נופל בתקופה שנבחרה.',
      },
    },
    activity: {
      meetings: todayRows.filter((row) => row.key === 'meeting').map(linkTask),
      tasks: todayRows.filter((row) => row.key !== 'meeting' && row.key !== 'follow_up').map(linkTask),
      followUps: todayRows.filter((row) => row.key === 'follow_up').map(linkTask),
      overdueCount: tasks.filter((row) => row.due_on < input.today).length,
      overdueHref: '/tasks?due=overdue',
      quiet: quiet.map((row) => ({
        id: row.id,
        name: row.full_name,
        href: `/clients?client=${row.id}`,
        lastContact: row.last_contact,
      })),
      quietDays,
      explanation: `קשר אחרון הוא הפגישה או השיחה האחרונה שבוצעה. לקוח בלי קשר ${quietDays} ימים מופיע כאן. ברירת המחדל 90, וזו הגדרה של הדייר.`,
    },
    charts: {
      aum: aumSeries(history.map((row) => ({ date: row.as_of, value: shekels(row.total) }))),
      income,
      gathering,
      byProduct,
      byInstitution,
      byTrack,
    },
    tracks: tracks.map((row) => ({ id: row.id, name: row.name })),
  };
}

function isQuarterEnd(iso: string): boolean {
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  return (month === 3 && day === 31) || (month === 6 && day === 30) || (month === 9 && day === 30) || (month === 12 && day === 31);
}

function aumSeries(points: Array<{ date: string; value: number }>): Array<{ date: string; value: number }> {
  const quarters = points.filter((point) => isQuarterEnd(point.date.slice(0, 10)));
  const latest = points[points.length - 1];
  if (!latest) return quarters;
  if (!quarters.some((point) => point.date.slice(0, 10) === latest.date.slice(0, 10))) quarters.push(latest);
  return quarters;
}
