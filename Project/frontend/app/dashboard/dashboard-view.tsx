'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useId, useState } from 'react';
import { AreaChart, Donut, PairBars, StackedBars } from '../../components/charts';
import { Drawer } from '../../components/Drawer';
import { PendingButton } from '../../components/PendingButton';
import { HelpTip } from '../../components/HelpTip';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { Shell } from '../../components/Shell';
import { TableSkeleton } from '../../components/TableSkeleton';
import { useDashboard, useBirthdays } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { api } from '../../lib/api';
import { formatCount, formatDashboardIls, formatDate, formatDateTime, formatIls, formatPercent, previousIsoDate } from '../../lib/format';
import { labels, productName } from '../../../shared/labels';
import type { BoardDelta, BoardKpi, Dashboard, DashboardBoard, DashboardRange, TrailingBreakdownLine } from '../../lib/types';

const RANGES: Array<{ id: DashboardRange; label: string }> = [
  { id: 'month', label: 'חודש נוכחי' },
  { id: 'previous', label: 'חודש קודם' },
  { id: 'quarter', label: 'רבעון' },
  { id: 'ytd', label: 'מתחילת השנה' },
  { id: 'custom', label: 'טווח מותאם' },
];

const EMPTY_CHART = 'אין נתונים לתקופה';
const STRIP_IDS = ['trailing', 'scope', 'newDealsTrailing', 'raisesYear', 'clients'] as const;

export function DashboardView({
  initialMonth,
  initialRange,
  initialFrom,
  initialTo,
}: {
  initialMonth: string | null;
  initialRange: DashboardRange;
  initialFrom: string | null;
  initialTo: string | null;
}) {
  const month = initialMonth && /^\d{4}-\d{2}$/.test(initialMonth) ? initialMonth : null;
  return (
    <Shell>
      {() => (
        <DashboardBody
          month={month}
          range={initialRange}
          from={initialFrom}
          to={initialTo}
        />
      )}
    </Shell>
  );
}

function DashboardBody({
  month,
  range,
  from,
  to,
}: {
  month: string | null;
  range: DashboardRange;
  from: string | null;
  to: string | null;
}) {
  const router = useRouter();
  const search = useSearchParams();
  const track = search.get('track');
  const filter = {
    range,
    ...(month ? { month } : {}),
    ...(range === 'custom' && from && to ? { from, to } : {}),
    ...(track ? { track } : {}),
  };
  const dashboard = useDashboard(filter);
  const data = dashboard.data ?? null;
  const error = dashboard.error instanceof Error ? dashboard.error.message : null;
  const [customFrom, setCustomFrom] = useState(from ?? '');
  const [customTo, setCustomTo] = useState(to ?? '');

  function applyRange(next: DashboardRange) {
    const params = new URLSearchParams();
    params.set('range', next);
    if (month) params.set('month', month);
    if (next === 'custom' && customFrom && customTo) {
      params.set('from', customFrom);
      params.set('to', customTo);
    }
    router.replace(`/dashboard?${params.toString()}`);
  }

  if (!data?.board) {
    return error ? <p className="error">{error}</p> : (
      <>
        <LoadingIndicator />
        <TableSkeleton />
      </>
    );
  }

  const board = data.board;
  const primary = board.kpis.filter((kpi) => kpi.tier === 'primary');
  const secondary = STRIP_IDS.flatMap((id) => {
    const kpi = board.kpis.find((item) => item.id === id);
    return kpi ? [kpi] : [];
  });
  const endLabel = formatDate(previousIsoDate(data.periodEnd));

  return (
    <div className="dash">
      <header className="page-head rise">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">
            {data.advisorName || 'יועץ'}
            <RefetchMark active={dashboard.isFetching} />
          </h1>
          <p className="summary">
            {formatCount(data.clientCount)} לקוחות · {formatCount(data.todayTaskCount)} משימות להיום
          </p>
          <p className="period">
            {data.periodLabel} · <span dir="ltr">{formatDate(data.periodStart)} – {endLabel}</span>
          </p>
          <p className="period">עודכן לאחרונה: {formatDateTime(board.updatedAt)}</p>
        </div>
        <div className="segmented" role="group" aria-label="טווח">
          {RANGES.map((item) => (
            <button key={item.id} type="button" className={range === item.id ? 'active' : undefined} onClick={() => applyRange(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
      </header>
      {range === 'custom' ? (
        <form
          className="custom-range"
          onSubmit={(event) => {
            event.preventDefault();
            applyRange('custom');
          }}
        >
          <label>
            מ
            <input type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} required />
          </label>
          <label>
            עד
            <input type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} required />
          </label>
          <button className="btn btn-primary" type="submit">הצגה</button>
        </form>
      ) : null}

      <section className="kpi-grid kpi-primary">
        {primary.map((kpi) => <KpiCard key={kpi.id} kpi={kpi} charts={board.charts} />)}
      </section>
      <section className="kpi-grid metric-strip" aria-label="מדדים נוספים">
        {secondary.map((kpi) => <MetricTile key={kpi.id} kpi={kpi} />)}
      </section>

      <Targets board={board} />
      <div className="ops-row">
        <Pipeline board={board} />
        <Activity board={board} />
      </div>
      <Charts board={board} />

      <section className="panel">
        <h2>עסקאות אחרונות</h2>
        {data.recentDeals.length === 0 ? <p className="today-line">אין עסקאות להצגה</p> : (
          <ul className="compact-list">
            {data.recentDeals.slice(0, 3).map((deal) => (
              <li key={deal.id}>
                <Link href={`/deals?deal=${deal.id}`}>
                  <span>{deal.clientName}</span>
                  <small dir="ltr">{formatDashboardIls(deal.amount)}</small>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function shownAmount(kpi: BoardKpi): string {
  if (kpi.missing) return '—';
  return kpi.unit === 'count' ? formatCount(kpi.value) : formatDashboardIls(kpi.value);
}

function sparkValues(kpi: BoardKpi, charts: DashboardBoard['charts']): number[] | null {
  const series = kpi.id === 'aum'
    ? charts.aum.map((point) => point.value)
    : kpi.id === 'trailing'
      ? charts.income.map((point) => point.trailing)
      : kpi.id === 'netRaise'
          ? charts.gathering.map((point) => point.raises - point.redemptions)
          : [];
  return series.length >= 2 ? series : null;
}

function Sparkline({ values }: { values: number[] }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 120;
  const height = 28;
  const path = values.map((value, index) => {
    const x = (index / (values.length - 1)) * width;
    const y = height - 2 - ((value - min) / span) * (height - 4);
    return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg className="spark" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function KpiCard({ kpi, charts }: { kpi: BoardKpi; charts: DashboardBoard['charts'] }) {
  const labelId = useId();
  const valueId = useId();
  const history = sparkValues(kpi, charts);
  return (
    <article className="panel kpi kpi-primary">
      <div className="kpi-head">
        <h2 id={labelId} className="kpi-label">{kpi.label}</h2>
        <HelpTip text={kpi.missing ? 'אין נתונים לתקופה' : kpi.explanation} />
      </div>
      <Link id={valueId} href={kpi.href} className="kpi-value" aria-labelledby={`${labelId} ${valueId}`}>
        {shownAmount(kpi)}
      </Link>
      <Delta delta={kpi.delta} />
      {history ? <Sparkline values={history} /> : null}
      {kpi.subLabel != null && kpi.subValue != null ? (
        <p className="kpi-sub">{kpi.subLabel} {formatDashboardIls(kpi.subValue)}</p>
      ) : null}
      {kpi.note ? <p className="kpi-sub">{kpi.note}</p> : null}
      {kpi.split ? <SplitLine split={kpi.split} /> : null}
    </article>
  );
}

function MetricTile({ kpi }: { kpi: BoardKpi }) {
  const labelId = useId();
  const valueId = useId();
  const [open, setOpen] = useState(false);
  const tip = kpi.expected?.missing ? kpi.expected.explanation : kpi.explanation;
  const opensBreakdown = kpi.id === 'newDealsTrailing';
  return (
    <article className={opensBreakdown ? 'metric-tile metric-tile-action' : 'metric-tile'}>
      {opensBreakdown ? (
        <button
          type="button"
          className="metric-hit"
          aria-label={`פירוט חישוב ${kpi.label}`}
          onClick={() => setOpen(true)}
        />
      ) : null}
      <div className="kpi-head">
        <h2 id={labelId} className="metric-label">{kpi.label}</h2>
        <HelpTip text={tip} />
      </div>
      {opensBreakdown ? (
        <p id={valueId} className="metric-value">{shownAmount(kpi)}</p>
      ) : (
        <Link id={valueId} href={kpi.href} className="metric-value" aria-labelledby={`${labelId} ${valueId}`}>
          {shownAmount(kpi)}
        </Link>
      )}
      <Delta delta={kpi.delta} withTip={false} />
      {kpi.subLabel != null && kpi.subValue != null ? (
        <p className="kpi-sub">{kpi.subLabel} {kpi.id === 'clients' ? formatCount(kpi.subValue) : formatDashboardIls(kpi.subValue)}</p>
      ) : null}
      {kpi.id === 'scope' || kpi.id === 'newDealsTrailing' ? <p className="kpi-sub">{labels.basis.absorbedMonth}</p> : null}
      {kpi.expected ? (
        <p className="kpi-expected">
          <span>{kpi.id === 'scope' ? labels.basis.expectedDeals : labels.basis.pendingDeals}</span>
          <strong>{kpi.expected.missing ? '—' : formatDashboardIls(kpi.expected.value)}</strong>
          {kpi.id === 'scope' ? <HelpTip text={labels.basis.notInHeadline} /> : null}
        </p>
      ) : null}
      {open ? (
        <TrailingBreakdownDialog kpi={kpi} onClose={() => setOpen(false)} />
      ) : null}
    </article>
  );
}

function TrailingBreakdownDialog({ kpi, onClose }: { kpi: BoardKpi; onClose: () => void }) {
  const absorbed = kpi.breakdown?.absorbed ?? [];
  const pending = kpi.breakdown?.pending ?? [];
  return (
    <Drawer title={kpi.label} onClose={onClose} wide>
      <p className="breakdown-lead">{kpi.explanation}</p>
      <BreakdownBlock
        title={labels.basis.absorbedMonth}
        rows={absorbed}
        total={kpi.value}
        note="הסכום בכרטיס הוא סכום השורות האלה."
      />
      <BreakdownBlock
        title={labels.basis.pendingDeals}
        rows={pending}
        total={kpi.expected?.value ?? 0}
        note="הסכום הזה לא נוסף לנקלט. הוא מופיע בכרטיס בשורה נפרדת."
        extra={kpi.expected?.explanation}
      />
      <p className="breakdown-foot">
        <Link href={kpi.href}>לעסקאות התקופה</Link>
      </p>
    </Drawer>
  );
}

function BreakdownBlock({
  title,
  rows,
  total,
  note,
  extra,
}: {
  title: string;
  rows: TrailingBreakdownLine[];
  total: number;
  note: string;
  extra?: string;
}) {
  const showRounded = Math.abs(total - Math.round(total)) >= 0.005;
  return (
    <section className="breakdown-block">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="kpi-sub">אין עסקאות עם עמלת נפרעים בתקופה.</p> : (
        <ol className="breakdown-list">
          {rows.map((row, index) => (
            <li key={row.id} className="breakdown-row">
              <span className="breakdown-index">{index + 1}</span>
              <Link href={`/deals?deal=${row.id}`} className="breakdown-who">
                <span>{row.clientName}</span>
                <small>
                  {[row.productName, formatDate(row.onDate)].filter(Boolean).join(' · ')}
                </small>
              </Link>
              <strong className="ils">{formatIls(row.amount)}</strong>
              {row.formula ? <p className="breakdown-formula">{row.formula}</p> : null}
            </li>
          ))}
        </ol>
      )}
      {rows.length > 1 && rows.length <= 8 ? (
        <p className="breakdown-equation">
          {rows.map((row, index) => (
            <span key={row.id}>
              {index > 0 ? <span className="breakdown-op">+</span> : null}
              <span className="ils">{formatIls(row.amount)}</span>
            </span>
          ))}
          <span className="breakdown-op">=</span>
          <strong className="ils">{formatIls(total)}</strong>
        </p>
      ) : null}
      <p className="breakdown-total">
        <span>סה״כ</span>
        <strong className="ils">{formatIls(total)}</strong>
      </p>
      {showRounded ? <p className="kpi-sub">בכרטיס המספר מעוגל: {formatDashboardIls(total)}</p> : null}
      <p className="kpi-sub">{note}</p>
      {extra ? <p className="kpi-sub">{extra}</p> : null}
    </section>
  );
}

function SplitLine({ split }: { split: { absorbed: number; pending: number } }) {
  return (
    <p className="kpi-split">
      {labels.basis.absorbedMonth}: {formatIls(split.absorbed)} | {labels.basis.pendingDeals}: {formatIls(split.pending)}
    </p>
  );
}

function Delta({ delta, withTip = true }: { delta: BoardDelta; withTip?: boolean }) {
  if (delta.direction === 'flat' && delta.percent == null) return null;
  const arrow = delta.direction === 'down' ? '▼' : delta.direction === 'up' ? '▲' : '■';
  const text = delta.percent == null ? arrow : `${arrow} ${formatPercent(Math.abs(delta.percent))}`;
  return (
    <p className={`kpi-delta delta-${delta.tone}`}>
      <span>{text}</span>
      {withTip ? <HelpTip text="לעומת התקופה המקבילה הקודמת" /> : null}
    </p>
  );
}

function Targets({ board }: { board: Dashboard['board'] }) {
  const [editing, setEditing] = useState(false);
  const recruitment = board.recruitment;
  return (
    <article className="panel targets-card">
      <div className="table-tools">
        <h2>
          יעדים החודש
          <HelpTip text={`${recruitment.explanation} ${board.revenue.explanation}`} />
        </h2>
        <button className="btn btn-ghost" type="button" onClick={() => setEditing(true)}>ערוך יעדים</button>
      </div>
      <div className="target-bars">
        {recruitment.groups.map((group) => (
          <TargetBar
            key={group.id}
            label={group.name}
            defined={group.defined}
            percent={group.percent}
            remaining={group.remaining == null ? null : `נותר ${formatDashboardIls(group.remaining)}`}
            detail={group.defined ? `${formatDashboardIls(group.actual)} מתוך ${formatDashboardIls(group.target)}` : 'לא הוגדר יעד'}
          />
        ))}
        <TargetBar
          label="סה״כ"
          defined={recruitment.defined}
          percent={recruitment.percent}
          remaining={recruitment.remaining == null ? null : `נותר ${formatDashboardIls(recruitment.remaining)}`}
          detail={recruitment.defined ? `${formatDashboardIls(recruitment.actual)} מתוך ${formatDashboardIls(recruitment.target)}` : 'לא הוגדר יעד'}
        />
        <TargetBar
          label="הכנסה"
          defined={board.revenue.defined}
          percent={board.revenue.percent}
          remaining={board.revenue.remaining == null ? null : `נותר ${formatDashboardIls(board.revenue.remaining)}`}
          detail={board.revenue.defined ? `${formatDashboardIls(board.revenue.actual)} מתוך ${formatDashboardIls(board.revenue.target)}` : 'לא הוגדר יעד'}
        />
      </div>
      {editing ? <TargetEditor board={board} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

function TargetBar({
  label,
  defined,
  percent,
  remaining,
  detail,
}: {
  label: string;
  defined: boolean;
  percent: number;
  remaining: string | null;
  detail: string;
}) {
  return (
    <div className="target-bar">
      <div className="goal-head">
        <span>{label}</span>
        <strong>{defined ? formatPercent(percent) : 'לא הוגדר יעד'}</strong>
      </div>
      <div className="meter" aria-hidden="true">
        <span style={{ width: `${Math.min(100, defined ? percent : 0)}%` }} />
      </div>
      <p className="meta">{remaining ? `${remaining} · ${detail}` : detail}</p>
    </div>
  );
}

function TargetEditor({ board, onClose }: { board: Dashboard['board']; onClose: () => void }) {
  const [revenue, setRevenue] = useState('');
  const [days, setDays] = useState(String(board.quietDays));
  const saveRevenue = useAppMutation('saveTarget', (body: { month: string; shekels: string }) =>
    api('/api/dashboard/revenue-target', { method: 'PUT', body: JSON.stringify(body) }),
  );
  const saveDays = useAppMutation('saveTarget', (body: { days: number }) =>
    api('/api/dashboard/quiet-days', { method: 'PUT', body: JSON.stringify(body) }),
  );
  return (
    <Drawer title="עריכת יעדים" onClose={onClose}>
      <p className="meta">יעדי קבוצות המוצר נשמרים במסך היעדים. הסכום חוזר על עצמו בכל חודש עד שמשנים אותו.</p>
      <Link className="btn btn-ghost" href={board.recruitment.href}>{labels.nav.targets}</Link>
      <form
        className="inline-save"
        onSubmit={(event) => {
          event.preventDefault();
          if (!revenue) return;
          void saveRevenue.mutateAsync({ month: board.revenue.month, shekels: revenue }).then(() => onClose());
        }}
      >
        <label>
          יעד הכנסה בשקלים
          <input inputMode="decimal" value={revenue} onChange={(event) => setRevenue(event.target.value)} placeholder="0" />
        </label>
        <PendingButton className="btn btn-primary" type="submit" pending={saveRevenue.isPending}>שמירה</PendingButton>
      </form>
      <form
        className="inline-save"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = Number(days);
          if (!Number.isInteger(parsed) || parsed < 1) return;
          void saveDays.mutateAsync({ days: parsed }).then(() => onClose());
        }}
      >
        <label>
          ימים בלי קשר
          <input inputMode="numeric" value={days} onChange={(event) => setDays(event.target.value)} />
        </label>
        <PendingButton className="btn btn-ghost" type="submit" pending={saveDays.isPending}>שמירת סף</PendingButton>
      </form>
    </Drawer>
  );
}

function Pipeline({ board }: { board: Dashboard['board'] }) {
  const pipeline = board.pipeline;
  return (
    <section className="panel">
      <div className="table-tools">
        <h2>
          צינור עסקאות
          <HelpTip text={pipeline.explanation} />
        </h2>
        <Link className="btn btn-ghost" href={pipeline.href}>עסקאות בדרך</Link>
      </div>
      <div className="pipeline-stats">
        <div>
          <Link href={pipeline.href}>
            <span>עסקאות פתוחות</span>
            <strong>{formatCount(pipeline.openCount)}</strong>
          </Link>
          <HelpTip text={pipeline.explanation} />
        </div>
        <div>
          <Link href={pipeline.href}>
            <span>פוטנציאל גיוס</span>
            <strong>{formatDashboardIls(pipeline.potential)}</strong>
          </Link>
          <HelpTip text={pipeline.explanation} />
        </div>
        <div>
          <Link href={pipeline.waiting.href}>
            <span>ממתינים להחלטה</span>
            <strong>{formatCount(pipeline.waiting.count)}</strong>
          </Link>
          <HelpTip text={pipeline.waiting.explanation} />
        </div>
        <div>
          <Link href={pipeline.closing.href}>
            <span>{pipeline.closing.label}</span>
            <strong>{formatCount(pipeline.closing.count)}</strong>
          </Link>
          <HelpTip text={pipeline.closing.explanation} />
        </div>
      </div>
      <ul className="status-chips">
        {pipeline.statuses.map((status) => (
          <li key={status.key}>
            <Link href={status.href}>
              <span>{status.label}</span>
              <strong>{formatCount(status.count)}</strong>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Activity({ board }: { board: Dashboard['board'] }) {
  const activity = board.activity;
  const tasksToday = board.kpis.find((kpi) => kpi.id === 'tasksToday');
  return (
    <section className="panel">
      <h2>
        היום
        <HelpTip text={activity.explanation} />
      </h2>
      <div className="kpi-grid today-chips">
        <span className="count-chip">פגישות <strong>{formatCount(activity.meetings.length)}</strong></span>
        <Link className="count-chip" href={tasksToday?.href ?? '/tasks?due=today'}>
          משימות להיום <strong>{formatCount(tasksToday?.value ?? activity.tasks.length)}</strong>
        </Link>
        <span className="count-chip">מעקבים <strong>{formatCount(activity.followUps.length)}</strong></span>
        <Link className="count-chip" href={board.salesFollowUps.href}>
          פולואפים <strong>{formatCount(board.salesFollowUps.count)}</strong>
          <HelpTip text={board.salesFollowUps.explanation} />
        </Link>
        <Link className={`count-chip${activity.overdueCount > 0 ? ' danger' : ''}`} href={activity.overdueHref}>
          באיחור <strong>{formatCount(activity.overdueCount)}</strong>
        </Link>
        <HelpTip text="משימות ומעקבים שמועדן עבר ועדיין פתוחות" />
      </div>
      <ActivityList title="פגישות היום" rows={activity.meetings} empty="אין פגישות היום" moreHref="/today" />
      <ActivityList title="משימות היום" rows={activity.tasks} empty="אין משימות להיום" moreHref={tasksToday?.href ?? '/tasks?due=today'} />
      <ActivityList title="מעקבים היום" rows={activity.followUps} empty="אין מעקבים להיום" moreHref="/tasks?due=today" />
      {activity.quiet.length === 0 ? (
        <p className="today-line">אין לקוחות בלי קשר מעל {formatCount(activity.quietDays)} ימים</p>
      ) : (
        <ActivityList
          title={`בלי קשר ${formatCount(activity.quietDays)} ימים`}
          rows={activity.quiet.map((client) => ({
            id: client.id,
            title: client.name,
            clientName: contactWhen(client.lastContact),
            href: client.href,
          }))}
          empty=""
          moreHref="/clients"
        />
      )}
    </section>
  );
}

function ActivityList({
  title,
  rows,
  empty,
  moreHref,
}: {
  title: string;
  rows: Array<{ id: string; title: string; clientName: string; href: string }>;
  empty: string;
  moreHref: string;
}) {
  if (rows.length === 0) return <p className="today-line">{empty}</p>;
  return (
    <div className="today-block">
      <h3>{title}</h3>
      <ul className="compact-list">
        {rows.slice(0, 3).map((row) => (
          <li key={row.id}>
            <Link href={row.href}>
              <span>{row.title}</span>
              <small>{row.clientName}</small>
            </Link>
          </li>
        ))}
      </ul>
      <Link className="text-link" href={moreHref}>הצג הכל</Link>
    </div>
  );
}

function contactWhen(iso: string | null): string {
  if (!iso) return 'לא נרשם קשר';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
  const start = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  const end = Date.parse(`${today}T00:00:00Z`);
  const days = Math.round((end - start) / 86_400_000);
  if (!Number.isFinite(days) || days <= 0) return 'היום';
  return `לפני ${formatCount(days)} ימים`;
}

function chartHasMoney(points: Array<{ trailing?: number; scope?: number; raises?: number; redemptions?: number; value?: number }>): boolean {
  return points.some((point) => (point.trailing ?? 0) !== 0 || (point.scope ?? 0) !== 0 || (point.raises ?? 0) !== 0 || (point.redemptions ?? 0) !== 0 || (point.value ?? 0) !== 0);
}

function TrackFilter({ tracks }: { tracks: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const search = useSearchParams();
  const current = search.get('track') ?? '';
  return (
    <label className="muted">
      {labels.investmentTrack}
      <select
        aria-label={labels.investmentTrack}
        value={current}
        onChange={(event) => {
          const next = new URLSearchParams(search.toString());
          if (event.target.value) next.set('track', event.target.value);
          else next.delete('track');
          router.replace(`/dashboard?${next.toString()}`);
        }}
      >
        <option value="">{labels.noInvestmentTrack}</option>
        {tracks.map((track) => (
          <option key={track.id} value={track.id}>{track.name}</option>
        ))}
      </select>
    </label>
  );
}

function Charts({ board }: { board: Dashboard['board'] }) {
  const charts = board.charts;
  const aumReady = charts.aum.length >= 1 && chartHasMoney(charts.aum);
  const incomeReady = chartHasMoney(charts.income);
  const gatheringReady = chartHasMoney(charts.gathering);
  const productReady = charts.byProduct.some((item) => item.amount !== 0);
  const institutionReady = charts.byInstitution.some((item) => item.amount !== 0);
  const trackReady = (charts.byTrack ?? []).some((item) => item.amount !== 0);
  return (
    <section className="chart-grid">
      <article className={aumReady ? 'panel chart-card' : 'panel chart-card is-empty'}>
        <h2>נכסים לאורך זמן<HelpTip text="כל נקודה היא סכום היתרה האחרונה של הנכסים הפעילים באותו תאריך." /></h2>
        {aumReady ? <AreaChart points={charts.aum} /> : <p className="today-line">{EMPTY_CHART}</p>}
        {charts.aum.length === 1 ? <p className="today-line">צריך יתרה בשני תאריכים לפחות כדי להציג מגמה</p> : null}
      </article>
      <article className={incomeReady ? 'panel chart-card' : 'panel chart-card is-empty'}>
        <h2>הכנסה חודשית<HelpTip text="נפרעים נטו מול עמלת היקף בפועל. צפוי לא נכנס לתרשים." /></h2>
        {incomeReady ? <StackedBars points={charts.income} leftLabel="נפרעים" rightLabel="עמלות היקף" /> : <p className="today-line">{EMPTY_CHART}</p>}
      </article>
      <article className={gatheringReady ? 'panel chart-card' : 'panel chart-card is-empty'}>
        <h2>גיוסים מול פדיונות<HelpTip text="גיוסים לפי תאריך העסקה, פדיונות לפי ביטול מוצר או עזיבת לקוח." /></h2>
        {gatheringReady ? <PairBars points={charts.gathering} /> : <p className="today-line">{EMPTY_CHART}</p>}
      </article>
      <article className={productReady ? 'panel chart-card' : 'panel chart-card is-empty'}>
        <h2>נכסים לפי מוצר</h2>
        {productReady ? <Donut items={charts.byProduct} activeId={null} onSelect={() => undefined} label="נכסים לפי מוצר" /> : <p className="today-line">{EMPTY_CHART}</p>}
      </article>
      <article className={institutionReady ? 'panel chart-card' : 'panel chart-card is-empty'}>
        <h2>נכסים לפי מוסד</h2>
        {institutionReady ? <Donut items={charts.byInstitution} activeId={null} onSelect={() => undefined} label="נכסים לפי מוסד" /> : <p className="today-line">{EMPTY_CHART}</p>}
      </article>
      <article className={trackReady ? 'panel chart-card' : 'panel chart-card is-empty'}>
        <h2>נכסים לפי מסלול</h2>
        <TrackFilter tracks={board.tracks ?? []} />
        {trackReady ? <Donut items={charts.byTrack} activeId={null} onSelect={() => undefined} label="נכסים לפי מסלול" /> : <p className="today-line">{EMPTY_CHART}</p>}
      </article>
      <BirthdayPreview />
    </section>
  );
}

function birthdayDay(iso: string): string {
  return new Intl.DateTimeFormat('he-IL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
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
      {birthdays.data && rows.length === 0 ? <p className="empty">{text.empty}</p> : null}
      <ul className="birthday-list">
        {rows.map((item) => (
          <li key={item.clientId}>
            <Link href={`/clients?client=${item.clientId}`}><strong>{item.fullName}</strong></Link>
            <p className="meta">{birthdayDay(item.occursOn)} · {text.turning} {formatCount(item.ageTurning)}</p>
            {item.telHref && item.phone ? <a href={item.telHref}>{item.phone}</a> : <span className="muted">{text.noPhone}</span>}
            {item.whatsAppHref ? <a href={item.whatsAppHref} target="_blank" rel="noreferrer">{text.whatsApp}</a> : null}
          </li>
        ))}
      </ul>
    </article>
  );
}
