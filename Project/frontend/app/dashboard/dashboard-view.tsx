'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import { Donut, Funnel, TrendChart } from '../../components/charts';
import { Badge } from '../../components/ui/badge';

const BreakdownChart = dynamic(
  () => import('../../components/BreakdownChart').then((mod) => mod.BreakdownChart),
  { loading: () => <div className="chart-frame" aria-hidden="true" /> },
);
import { HelpTip } from '../../components/HelpTip';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { Shell } from '../../components/Shell';
import { TableSkeleton } from '../../components/TableSkeleton';
import { useDashboard, useBirthdays, usePortfolio, useTasks } from '../../hooks/useAppData';
import { formatCount, formatDate, formatIls, formatPercent, previousIsoDate } from '../../lib/format';
import { labels, productName } from '../../../shared/labels';
import type { Dashboard, DashboardCard, DashboardRange, TargetPeriod } from '../../lib/types';

const RANGES: Array<{ id: DashboardRange; label: string }> = [
  { id: 'month', label: 'חודש נוכחי' },
  { id: 'quarter', label: 'רבעון' },
  { id: 'year', label: 'השנה' },
];

const ACTIVITY_LABELS = {
  SUBMITTED: 'נרשמה',
  ABSORBED: 'נקלטה',
  MATCHED: 'אומתה',
  DISCREPANCY: 'פער',
} as const;

const DEAL_STATUS = {
  SUBMITTED: 'נרשמה',
  ABSORBED: 'נקלטה',
  CHURNED: 'נטישה',
} as const;

const RECON_STATUS = {
  PENDING_INTAKE: 'ממתין לקליטה',
  PENDING_REVIEW: 'ממתין לאימות',
  MATCHED: 'תואם',
  DISCREPANCY: 'פער',
} as const;

export function DashboardView({ initialMonth }: { initialMonth: string | null }) {
  const month = initialMonth && /^\d{4}-\d{2}$/.test(initialMonth) ? initialMonth : null;
  return <Shell>{() => <DashboardBody month={month} />}</Shell>;
}

function DashboardBody({ month }: { month: string | null }) {
  const router = useRouter();
  const [range, setRange] = useState<DashboardRange>('month');
  const dashboard = useDashboard({ range, ...(month && /^\d{4}-\d{2}$/.test(month) ? { month } : {}) });
  const data = dashboard.data ?? null;
  const error = dashboard.error instanceof Error ? dashboard.error.message : null;
  const [makerId, setMakerId] = useState<string | null>(null);
  const [tableMode, setTableMode] = useState<'deals' | 'makers'>('deals');
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: 'dealDate', dir: 'desc' });

  const deals = useMemo(() => {
    const rows = (data?.recentDeals ?? []).filter((deal) => (makerId ? deal.manufacturerId === makerId : true));
    const sorted = [...rows].sort((left, right) => compareDeal(left, right, sort.key));
    return sort.dir === 'asc' ? sorted : sorted.reverse();
  }, [data, makerId, sort]);

  const makers = useMemo(() => {
    const rows = [...(data?.manufacturers ?? [])];
    rows.sort((left, right) => {
      const value = sort.key === 'name' ? left.name.localeCompare(right.name, 'he') : left.amount - right.amount;
      return sort.dir === 'asc' ? value : -value;
    });
    return rows;
  }, [data, sort]);

  if (!data) {
    return error ? <p className="error">{error}</p> : (
      <>
        <LoadingIndicator />
        <TableSkeleton />
      </>
    );
  }

  const hasGaps = data.discrepancies.length > 0;
  const endLabel = formatDate(previousIsoDate(data.periodEnd));
  const managed = data.cards.find((card) => card.id === 'aum');

  function toggleSort(key: string) {
    setSort((current) => (current.key === key ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }));
  }

  return (
    <>
      <header className="page-head rise">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">
            {data.advisorName || 'יועץ'}
            <RefetchMark active={dashboard.isFetching} />
          </h1>
          <p className="summary">
            {formatCount(data.clientCount)} לקוחות · {formatCount(data.todayTaskCount)} משימות להיום · נכסים בניהול {formatIls(managed?.value ?? 0)}
          </p>
          <p className="period">
            {data.periodLabel} · <span dir="ltr">{formatDate(data.periodStart)} – {endLabel}</span>
          </p>
        </div>
        <div className="segmented" role="group" aria-label="טווח">
          {RANGES.map((item) => (
            <button key={item.id} type="button" className={range === item.id ? 'active' : undefined} onClick={() => setRange(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <section className="kpi-grid">
        {data.cards.map((card) => (
          <PilotCard key={card.id} card={card} />
        ))}
      </section>

      <section className="pair">
        <article className="panel rise">
          <h2>יעדים חודשיים</h2>
          <GoalBar title="יעד חודשי" period={data.targets.month} />
          <p className="meta">
            {formatCount(data.targets.month.dealCount)} עסקאות החודש
          </p>
          <Link className="btn btn-ghost" href="/targets">
            {labels.nav.targets}
          </Link>
        </article>
        <PortfolioPreview />
      </section>

      <section className="pair">
        <BirthdayPreview />
        <TodayTasks />
      </section>

      <section className="center-grid">
        <article className="panel rise">
          <h2>מגמת גיוסים ועמלות</h2>
          <TrendChart points={data.trend} />
        </article>
        <article className={hasGaps ? 'panel rise activity-first' : 'panel rise'}>
          <h2>{hasGaps ? 'פערים לטיפול' : 'פעילות אחרונה'}</h2>
          {hasGaps ? (
            <ul className="activity">
              {data.discrepancies.map((item) => (
                <li key={item.id}>
                  <Link href={`/deals?deal=${item.id}`}>
                    <span>
                      <strong>{item.clientName}</strong>
                      <small>
                        {' '}
                        · {item.manufacturerName} · {item.productLabel}
                        {item.note ? ` — ${item.note}` : ''}
                      </small>
                    </span>
                    <small>{formatDate(item.dealDate)}</small>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <ActivityList items={data.activity} />
          )}
          {hasGaps ? (
            <>
              <h2 style={{ marginTop: '1rem' }}>פעילות אחרונה</h2>
              <ActivityList items={data.activity} />
            </>
          ) : null}
        </article>
      </section>

      <section className="analysis-grid">
        <article className="panel rise">
          <h2>פילוח יצרנים</h2>
          <Donut
            items={data.manufacturers}
            activeId={makerId}
            onSelect={(id) => {
              setMakerId(id);
              setTableMode('deals');
            }}
          />
        </article>
        <article className="panel rise">
          <h2>משפך עסקאות</h2>
          <p className="meta">{data.periodLabel}</p>
          <Funnel funnel={data.funnel} />
        </article>
        <article className="panel rise">
          <h2>יעדים ותגמול</h2>
          <GoalBar title="יעד חודשי" period={data.targets.month} />
          <GoalBar title="יעד שנתי" period={data.targets.year} />
          <div className="split">
            <div>
              <span>עסקאות שנקלטו החודש</span>
              <strong>{formatCount(data.targets.month.dealCount)}</strong>
            </div>
            <div>
              <span>ממוצע עמלת היקף ברוטו</span>
              <strong>{formatIls(data.targets.month.averageGrossScope)}<HelpTip text={data.explanations.averageGross} /></strong>
            </div>
          </div>
        </article>
      </section>

      <section className="panel rise stack-gap">
        <div className="table-tools">
          <h2>{tableMode === 'deals' ? 'עסקאות אחרונות' : 'פילוח יצרנים'}</h2>
          <div className="segmented" role="group" aria-label="תצוגת טבלה">
            <button type="button" className={tableMode === 'deals' ? 'active' : undefined} onClick={() => setTableMode('deals')}>
              עסקאות
            </button>
            <button type="button" className={tableMode === 'makers' ? 'active' : undefined} onClick={() => setTableMode('makers')}>
              יצרנים
            </button>
          </div>
        </div>
        {makerId ? (
          <button className="btn btn-ghost" type="button" onClick={() => setMakerId(null)}>
            ניקוי סינון יצרן
          </button>
        ) : null}
          <label className="sort-mobile">
          מיון
          <select value={sort.key} onChange={(event) => setSort({ key: event.target.value, dir: 'desc' })}>
            {tableMode === 'deals' ? (
              <>
                <option value="dealDate">תאריך</option>
                <option value="clientName">לקוח</option>
                <option value="amount">סכום</option>
                <option value="manufacturerName">יצרן</option>
              </>
            ) : (
              <>
                <option value="amount">שווי</option>
                <option value="name">שם</option>
              </>
            )}
          </select>
          <button className="btn btn-ghost" type="button" onClick={() => setSort((current) => ({ ...current, dir: current.dir === 'asc' ? 'desc' : 'asc' }))}>
            {sort.dir === 'asc' ? 'עולה' : 'יורד'}
          </button>
        </label>
        {tableMode === 'deals' ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th><button type="button" onClick={() => toggleSort('dealDate')}>תאריך</button></th>
                  <th><button type="button" onClick={() => toggleSort('clientName')}>לקוח</button></th>
                  <th><button type="button" onClick={() => toggleSort('manufacturerName')}>יצרן</button></th>
                  <th>מוצר</th>
                  <th><button type="button" onClick={() => toggleSort('amount')}>סכום</button></th>
                  <th>סטטוס</th>
                </tr>
              </thead>
              <tbody>
                {deals.length === 0 ? (
                  <tr>
                    <td colSpan={6}>אין עסקאות להצגה</td>
                  </tr>
                ) : null}
                {deals.map((deal) => (
                  <tr key={deal.id} onClick={() => router.push(`/deals?deal=${deal.id}`)}>
                    <td data-label="תאריך">{formatDate(deal.dealDate)}</td>
                    <td data-label="לקוח">{deal.clientName}</td>
                    <td data-label="יצרן">{deal.manufacturerName}</td>
                    <td data-label="מוצר">{deal.productLabel}</td>
                    <td className="num" data-label="סכום">{formatIls(deal.amount)}</td>
                    <td data-label="סטטוס">
                      <Badge tone={dealTone(deal.dealStatus)}>{DEAL_STATUS[deal.dealStatus]}</Badge>
                      {' '}
                      <Badge tone={dealTone(deal.reconciliationStatus)}>{RECON_STATUS[deal.reconciliationStatus]}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th><button type="button" onClick={() => toggleSort('name')}>יצרן</button></th>
                  <th><button type="button" onClick={() => toggleSort('amount')}>שווי</button></th>
                  <th>אחוז</th>
                </tr>
              </thead>
              <tbody>
                {makers.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => {
                      setMakerId(item.id);
                      setTableMode('deals');
                    }}
                  >
                    <td data-label="יצרן">{item.name}</td>
                    <td className="num" data-label="שווי">{formatIls(item.amount)}</td>
                    <td className="num" data-label="אחוז">{formatPercent(item.percent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function PilotCard({ card }: { card: DashboardCard }) {
  const labelId = useId();
  const valueId = useId();
  const shown = card.unit === 'count' ? formatCount(card.value) : formatIls(card.value);
  return (
    <article className="panel kpi">
      <div className="kpi-head">
        <h2 id={labelId} className="kpi-label">{card.label}</h2>
        <HelpTip text={card.explanation} />
      </div>
      <Link id={valueId} href={card.href} className="kpi-value" aria-labelledby={`${labelId} ${valueId}`}>
        {shown}
      </Link>
      {card.annualValue != null ? (
        <p className="kpi-sub">
          {labels.baseSalary.annual} {formatIls(card.annualValue)}
        </p>
      ) : null}
      {card.deltaValue != null ? (
        <p className="kpi-sub">
          {labels.baseSalary.delta} {card.deltaValue > 0 ? '+' : ''}
          {formatIls(card.deltaValue)}
        </p>
      ) : null}
      {card.note ? <p className="kpi-sub">{card.note}</p> : null}
    </article>
  );
}

function ActivityList({ items }: { items: Dashboard['activity'] }) {
  if (items.length === 0) {
    return <p className="empty">אין פעילות עדיין</p>;
  }
  return (
    <ul className="activity">
      {items.map((item) => (
        <li key={item.id}>
          <Link href={`/deals?deal=${item.dealId}`}>
            <span>
              <strong>{ACTIVITY_LABELS[item.kind]}</strong>
              <small>
                {' '}
                · {item.clientName} · {item.productLabel}
              </small>
            </span>
            <span>
              {formatDate(item.date)}
              <small> {formatIls(item.amount)}</small>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function GoalBar({ title, period }: { title: string; period: TargetPeriod }) {
  return (
    <div className="goal-block">
      <div className="goal-head">
        <span>{title}</span>
        <strong>{period.targetDefined ? formatPercent(period.completionPercent) : 'לא הוגדר יעד'}</strong>
      </div>
      <div className="meter" aria-hidden="true">
        <span style={{ width: `${period.barPercent}%` }} />
      </div>
      <p className="meta">
        בפועל {formatIls(period.actual)} מתוך {formatIls(period.target)} · {formatCount(period.dealCount)} עסקאות · ממוצע{' '}
        {formatIls(period.averageGrossScope)}
      </p>
    </div>
  );
}

function dealTone(status: string): 'neutral' | 'ok' | 'warn' | 'danger' {
  if (status === 'MATCHED' || status === 'ABSORBED') return 'ok';
  if (status === 'DISCREPANCY' || status === 'CHURNED') return 'danger';
  if (status === 'PENDING_REVIEW') return 'warn';
  return 'neutral';
}

function compareDeal(
  left: Dashboard['recentDeals'][number],
  right: Dashboard['recentDeals'][number],
  key: string,
): number {
  if (key === 'amount') {
    return left.amount - right.amount;
  }
  if (key === 'clientName') {
    return left.clientName.localeCompare(right.clientName, 'he');
  }
  if (key === 'manufacturerName') {
    return left.manufacturerName.localeCompare(right.manufacturerName, 'he');
  }
  return left.dealDate.localeCompare(right.dealDate);
}

function birthdayDay(iso: string): string {
  return new Intl.DateTimeFormat('he-IL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
}

function PortfolioPreview() {
  const text = labels.portfolio;
  const portfolio = usePortfolio({ dimension: 'company' });
  const rows = portfolio.data?.rows.slice(0, 5) ?? [];
  return (
    <article className="panel rise portfolio-card">
      <div className="table-tools">
        <h2>
          {text.card}
          <HelpTip text={portfolio.data?.explanation ?? text.explanation} />
        </h2>
        <Link className="btn btn-ghost" href="/portfolio">
          {text.open}
        </Link>
      </div>
      {portfolio.isPending ? <LoadingIndicator /> : null}
      {portfolio.error instanceof Error ? <p className="error">{portfolio.error.message}</p> : null}
      {portfolio.data && rows.length === 0 ? <p className="empty-card">{text.empty}</p> : null}
      {rows.length > 0 ? (
        <BreakdownChart
          rows={rows.map((row) => ({ name: row.name, value: row.amountAgorot, label: row.amountLabel }))}
        />
      ) : null}
      <ul className="share-list">
        {rows.map((row) => (
          <li key={row.id}>
            <div className="share-meta">
              <Link href={`/clients?manufacturerId=${row.id}`}>{row.name}</Link>
              <strong>
                {row.amountLabel}
                <HelpTip text={portfolio.data?.explanation ?? text.explanation} />
              </strong>
            </div>
            <div className="track" aria-hidden="true">
              <span style={{ width: `${row.percent}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </article>
  );
}

function TodayTasks() {
  const tasks = useTasks({ due: 'today', page: 1 });
  const rows = (tasks.data?.tasks ?? []).slice(0, 5);
  return (
    <article className="panel rise">
      <div className="table-tools">
        <h2>{labels.tasks.today}</h2>
        <Link className="btn btn-ghost" href="/today">
          {labels.nav.today}
        </Link>
      </div>
      {tasks.isPending ? <LoadingIndicator /> : null}
      {tasks.error instanceof Error ? <p className="error">{tasks.error.message}</p> : null}
      {tasks.data && rows.length === 0 ? (
        <p className="empty-card">
          <span>{labels.tasks.emptyToday}</span>
          <Link className="btn btn-primary" href="/today">{labels.nav.today}</Link>
        </p>
      ) : null}
      <ul className="compact-list">
        {rows.map((task) => (
          <li key={task.id}>
            <Link href={`/clients?client=${task.clientId}`}>
              <span>
                <strong>{task.title}</strong>
                <small className="muted"> {task.clientName}</small>
              </span>
              <small>{formatDate(task.dueOn)}</small>
            </Link>
          </li>
        ))}
      </ul>
    </article>
  );
}

function BirthdayPreview() {
  const text = labels.birthdays;
  const birthdays = useBirthdays();
  const rows = birthdays.data?.birthdays ?? [];
  return (
    <article className="panel rise birthday-card">
      <h2>
        {text.title}
        <HelpTip text={birthdays.data?.explanation ?? text.explanation} />
      </h2>
      {birthdays.isPending ? <LoadingIndicator /> : null}
      {birthdays.error instanceof Error ? <p className="error">{birthdays.error.message}</p> : null}
      {birthdays.data && rows.length === 0 ? <p className="empty">{text.empty}</p> : null}
      <ul className="birthday-list">
        {rows.map((item) => (
          <li key={item.clientId}>
            <Link href={`/clients?client=${item.clientId}`}>
              <strong>{item.fullName}</strong>
            </Link>
            <p className="meta">
              {birthdayDay(item.occursOn)} · {text.turning} {formatCount(item.ageTurning)}
            </p>
            {item.telHref && item.phone ? <a href={item.telHref}>{item.phone}</a> : <span className="muted">{text.noPhone}</span>}
            {item.whatsAppHref ? (
              <a href={item.whatsAppHref} target="_blank" rel="noreferrer">
                {text.whatsApp}
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    </article>
  );
}
