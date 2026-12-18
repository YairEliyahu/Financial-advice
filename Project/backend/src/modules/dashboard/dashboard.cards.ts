import { labels } from '../../../../shared/labels.js';
import {
  clientCountExplanation,
  managedAssetsExplanation,
  netRaiseExplanation,
  netRaiseWithoutWithdrawalsNote,
  raisesExplanation,
  scopeIncomeExplanation,
  todayTasksExplanation,
} from '../../../../shared/explanations.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { memoKeys, memoized } from './dashboard.memo.js';
import { formatAgorotWords, jsonMoneyToAgorot } from '../commission/money.js';
import { toNumber } from '../../db/numbers.js';
import { forecastShekels, loadAnnualForecast } from '../forecast/forecast.js';
import { recruitmentSummary } from '../targets/targets.service.js';
import { COUNTS_AS_RAISE, loadScopeNet } from './dashboard.income.js';
import { loadTrailingBook } from './trailingBook.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

const RAISE_FILTER = `
  d.deal_status = 'ABSORBED'
  AND d.absorbed_on >= $1::date
  AND d.absorbed_on < $2::date
  AND d.enters_aum
  AND c.is_base_portfolio = false
  AND ${COUNTS_AS_RAISE}
`;

export interface DashboardCard {
  id: 'baseSalary' | 'aum' | 'clients' | 'raisesMonth' | 'raisesYear' | 'netRaise' | 'scopeIncome' | 'annualForecast' | 'tasksToday' | 'monthlyTargets';
  label: string;
  value: number;
  unit: 'money' | 'count';
  href: string;
  explanation: string;
  note: string | null;
  offsetLabel?: string | null;
  offsetValue?: number | null;
  offsetExplanation?: string | null;
  annualValue?: number | null;
  deltaValue?: number | null;
  missingRuleCount?: number;
}

interface CardRow {
  aum: string;
  client_count: string;
  raises_month: string;
  raises_year: string;
  withdrawals_month: string;
  withdrawal_count: string;
  tasks_today: string;
}

function money(value: number): string {
  return formatAgorotWords(jsonMoneyToAgorot(value));
}

export async function loadCards(
  db: Db,
  input: { year: number; month: number; monthStart: string; monthEnd: string; yearStart: string; yearEnd: string; today: string; monthLabel: string },
): Promise<DashboardCard[]> {
  const monthKey = `${input.year}-${String(input.month).padStart(2, '0')}`;
  const rows = await memoized(
    memoKeys.cards(input.monthStart, input.monthEnd, input.yearStart, input.yearEnd, input.today),
    () => queryRows<CardRow>(
    db,
    `SELECT
       (
         SELECT COALESCE(SUM(latest.balance_agorot), 0)::numeric / 100
         FROM client_assets a
         JOIN clients holder ON holder.id = a.client_id AND holder.tenant_id = ${TENANT}
         JOIN LATERAL (
           SELECT b.balance_agorot
           FROM client_asset_balances b
           WHERE b.asset_id = a.id
             AND b.tenant_id = ${TENANT}
           ORDER BY b.as_of DESC, b.created_at DESC
           LIMIT 1
         ) latest ON true
         WHERE a.tenant_id = ${TENANT}
           AND a.managed_by_me
           AND a.status = 'active'
           AND a.closed_on IS NULL
           AND holder.archive_reason IS DISTINCT FROM 'mistake'
       )::text AS aum,
       (
         SELECT count(*)
         FROM clients c
         WHERE c.tenant_id = ${TENANT}
           AND c.merged_into_client_id IS NULL
           AND c.archived_at IS NULL
       )::text AS client_count,
       (
         SELECT COALESCE(SUM(d.actual_amount) FILTER (WHERE ${RAISE_FILTER}), 0)
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
         WHERE d.tenant_id = ${TENANT}
       )::text AS raises_month,
       (
         SELECT COALESCE(SUM(d.actual_amount) FILTER (
           WHERE d.deal_status = 'ABSORBED'
             AND d.absorbed_on >= $3::date
             AND d.absorbed_on < $4::date
             AND d.enters_aum
             AND c.is_base_portfolio = false
             AND ${COUNTS_AS_RAISE}
         ), 0)
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
         LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
         WHERE d.tenant_id = ${TENANT}
       )::text AS raises_year,
       (
         SELECT COALESCE(SUM(f.amount), 0)
         FROM financial_events f
         WHERE f.tenant_id = ${TENANT}
           AND f.event_date >= $1::date
           AND f.event_date < $2::date
           AND f.event_type IN ('WITHDRAWAL', 'FULL_EXIT')
       )::text AS withdrawals_month,
       (
         SELECT count(*)
         FROM financial_events f
         WHERE f.tenant_id = ${TENANT}
           AND f.event_date >= $1::date
           AND f.event_date < $2::date
           AND f.event_type IN ('WITHDRAWAL', 'FULL_EXIT')
       )::text AS withdrawal_count,
       (
         SELECT count(*)
         FROM tasks t
         WHERE t.tenant_id = ${TENANT}
           AND t.done_at IS NULL
           AND t.due_on <= $5::date
       )::text AS tasks_today`,
    [input.monthStart, input.monthEnd, input.yearStart, input.yearEnd, input.today],
  ));
  const row = rows[0];
  if (!row) {
    throw new Error('DASHBOARD_CARDS_EMPTY');
  }

  const aum = toNumber(row.aum);
  const clientCount = Number(row.client_count);
  const raisesMonth = toNumber(row.raises_month);
  const raisesYear = toNumber(row.raises_year);
  const withdrawalCount = Number(row.withdrawal_count);
  const withdrawals = withdrawalCount > 0 ? toNumber(row.withdrawals_month) : null;
  const netRaise = withdrawals == null ? raisesMonth : (Math.round(raisesMonth * 100) - Math.round(withdrawals * 100)) / 100;
  const scopePair = await loadScopeNet(db, input.monthStart, input.monthEnd);
  const scopeGross = scopePair.scopeNet;
  const clawbackOffset = scopePair.clawback;
  const scope = scopeGross + clawbackOffset;
  const forecast = await loadAnnualForecast(db, input.year);
  const forecastNet = forecastShekels(forecast.totals.totalNetAgorot);
  const tasks = Number(row.tasks_today);
  const yearLabel = String(input.year);
  const recruitment = await recruitmentSummary(db, input.monthStart, input.monthEnd);
  const trailing = await loadTrailingBook(db, input.monthStart, input.monthEnd);
  const trailingShekels = trailing.monthlyNetAgorot / 100;
  const trailingAnnual = trailing.annualNetAgorot / 100;
  const trailingDelta = (trailing.monthlyNetAgorot - trailing.previousMonthlyNetAgorot) / 100;

  return [
    {
      id: 'baseSalary',
      label: labels.baseSalary.card,
      value: trailingShekels,
      unit: 'money',
      href: '/clients',
      explanation: labels.baseSalary.help,
      note: trailing.missingRuleCount > 0 ? `${labels.baseSalary.missing} · ${trailing.missingRuleCount}` : null,
      annualValue: trailingAnnual,
      deltaValue: trailingDelta,
      missingRuleCount: trailing.missingRuleCount,
    },
    {
      id: 'aum',
      label: 'נכסים בניהול',
      value: aum,
      unit: 'money',
      href: '/clients',
      explanation: managedAssetsExplanation(money(aum)),
      note: null,
    },
    {
      id: 'clients',
      label: 'לקוחות',
      value: clientCount,
      unit: 'count',
      href: '/clients',
      explanation: clientCountExplanation(clientCount),
      note: null,
    },
    {
      id: 'raisesMonth',
      label: 'גיוסים החודש',
      value: raisesMonth,
      unit: 'money',
      href: `/deals?month=${monthKey}`,
      explanation: raisesExplanation(money(raisesMonth), input.monthLabel),
      note: null,
    },
    {
      id: 'raisesYear',
      label: 'גיוסים מתחילת השנה',
      value: raisesYear,
      unit: 'money',
      href: `/deals?year=${input.year}`,
      explanation: raisesExplanation(money(raisesYear), yearLabel),
      note: null,
    },
    {
      id: 'netRaise',
      label: 'גיוס נטו',
      value: netRaise,
      unit: 'money',
      href: `/deals?month=${monthKey}`,
      explanation: netRaiseExplanation({
        raises: money(raisesMonth),
        withdrawals: withdrawals == null ? null : money(withdrawals),
        net: money(netRaise),
      }),
      note: withdrawals == null ? netRaiseWithoutWithdrawalsNote : null,
    },
    {
      id: 'scopeIncome',
      label: 'עמלת היקף',
      value: scope,
      unit: 'money',
      href: `/deals?month=${monthKey}`,
      explanation: `${scopeIncomeExplanation(money(scope), input.monthLabel)} ${labels.baseSalary.scopeHelp}`,
      note: null,
      offsetLabel: clawbackOffset !== 0 ? 'קיזוז קלאוובק' : null,
      offsetValue: clawbackOffset !== 0 ? clawbackOffset : null,
      offsetExplanation:
        clawbackOffset !== 0
          ? 'קיזוז קלאוובק הוא החזר עמלת היקף על מוצר שבוטל או על לקוח שעזב בחודש הזה. עמלת ההיקף למעלה כבר אחרי הקיזוז. חודשים קודמים לא משתנים.'
          : null,
    },
    {
      id: 'annualForecast',
      label: 'תחזית שנתית',
      value: forecastNet,
      unit: 'money',
      href: `/forecast?year=${input.year}`,
      explanation: forecast.explanation,
      note: null,
    },
    {
      id: 'monthlyTargets',
      label: 'יעדים חודשיים',
      value: recruitment.valueShekels,
      unit: 'money',
      href: `/targets?month=${monthKey}`,
      explanation: recruitment.explanation,
      note: recruitment.note,
    },
    {
      id: 'tasksToday',
      label: 'משימות להיום',
      value: tasks,
      unit: 'count',
      href: '/tasks?due=today',
      explanation: todayTasksExplanation(tasks),
      note: null,
    },
  ];
}
