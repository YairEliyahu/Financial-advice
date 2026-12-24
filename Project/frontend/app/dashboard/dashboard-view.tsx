'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { AnimatedNumber } from '../../components/AnimatedNumber';
import { AreaChart, Donut, HeroRing, PairBars, StackedBars, shortMonth } from '../../components/charts';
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
import type { BoardDelta, BoardKpi, Dashboard, DashboardRange, MonthlyTrailingBreakdownLine, TrailingBreakdownLine } from '../../lib/types';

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
  const [customFrom, setCustomFrom] = useState(from ?? '');
  const [customTo, setCustomTo] = useState(to ?? '');
  const [requestedRange, setRequestedRange] = useState<DashboardRange | null>(null);
  const activeRange = requestedRange ?? range;
  const pickingCustom = activeRange === 'custom' && !(from && to);
  const fallbackFilter = {
    range: 'month',
    ...(month ? { month } : {}),
    ...(track ? { track } : {}),
  };
  const readyFilterRef = useRef(range === 'custom' && !(from && to) ? fallbackFilter : filter);
  if (!pickingCustom) readyFilterRef.current = filter;
  const dashboard = useDashboard(pickingCustom ? readyFilterRef.current : filter);
  const data = dashboard.data ?? null;
  const error = dashboard.error instanceof Error ? dashboard.error.message : null;
  const waiting = !pickingCustom && !dashboard.isError && (requestedRange !== null || dashboard.isPlaceholderData);

  useEffect(() => {
    if (requestedRange === null) return;
    if (requestedRange !== range) return;
    if (requestedRange === 'custom' && !(from && to)) {
      setRequestedRange(null);
      return;
    }
    if (dashboard.isError) {
      setRequestedRange(null);
      return;
    }
    if (dashboard.isFetching || dashboard.isPlaceholderData) return;
    setRequestedRange(null);
  }, [requestedRange, range, from, to, dashboard.isFetching, dashboard.isPlaceholderData, dashboard.isError]);

  function applyRange(next: DashboardRange) {
    if (next === activeRange && next !== 'custom') return;
    setRequestedRange(next);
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
  const raisesYear = board.kpis.find((kpi) => kpi.id === 'raisesYear') ?? null;
  const trailing = board.kpis.find((kpi) => kpi.id === 'trailing') ?? null;
  const trailingBreakdown = data.trailingBreakdown ?? [];
  const trailingExcluded = data.trailingBreakdownExcludedCount ?? 0;
  const endLabel = formatDate(previousIsoDate(data.periodEnd));

  return (
    <div className="dash">
      <div className="dash-frame">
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
          <div className="segmented seg" role="group" aria-label="טווח">
            {RANGES.map((item) => (
              <button key={item.id} type="button" className={activeRange === item.id ? 'active' : undefined} onClick={() => applyRange(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
        </header>
        <div className={waiting ? 'dash-body is-waiting' : 'dash-body'} aria-busy={waiting}>
          {waiting ? (
            <div className="dash-wait">
              <LoadingIndicator />
            </div>
          ) : null}
          <div className="dash-body-content">
            {activeRange === 'custom' ? (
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

            <HeroCharts board={board} trailing={trailing} aum={primary.find((kpi) => kpi.id === 'aum') ?? null} />

            <section className="kpi-grid kpi-primary">
              {primary.map((kpi, index) => (
                <KpiCard
                  key={kpi.id}
                  kpi={kpi}
                  index={index}
                  clientCount={data.clientCount}
                  raisesYear={raisesYear}
                  trailing={trailing}
                  trailingBreakdown={trailingBreakdown}
                  trailingExcluded={trailingExcluded}
                />
              ))}
            </section>
            <p className="dash-footnote">
              כל מדדי הצפי = נקלט החודש + עסקאות ממתינות, נטו אחרי 10% הוצאות מטה, 50% חלק שותף ו־18% מע״מ.
            </p>

            <section className="kpi-grid metric-strip" aria-label="מדדים נוספים">
              {secondary.map((kpi) => (
                <MetricTile
                  key={kpi.id}
                  kpi={kpi}
                  trailingBreakdown={trailingBreakdown}
                  trailingExcluded={trailingExcluded}
                  trailingTotal={trailing && !trailing.missing ? trailing.value : 0}
                />
              ))}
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
        </div>
      </div>
    </div>
  );
}

function shownAmount(kpi: BoardKpi): string {
  if (kpi.missing) return '—';
  return kpi.unit === 'count' ? formatCount(kpi.value) : formatDashboardIls(kpi.value);
}

function ShownAmount({ kpi }: { kpi: BoardKpi }) {
  if (kpi.missing) return '—';
  if (kpi.unit === 'count') return <AnimatedNumber value={kpi.value} format={(value) => formatCount(Math.round(value))} />;
  return <AnimatedNumber value={kpi.value} format={(value) => formatDashboardIls(value)} />;
}

function kpiSubtitle(
  kpi: BoardKpi,
  extras: { clientCount: number; raisesYear: BoardKpi | null; trailing: BoardKpi | null },
): string | null {
  if (kpi.id === 'aum') return `${formatCount(extras.clientCount)} לקוחות`;
  if (kpi.id === 'netRaise') {
    if (extras.raisesYear && !extras.raisesYear.missing) {
      return `מתחילת השנה: ${formatDashboardIls(extras.raisesYear.value)}`;
    }
    return kpi.note;
  }
  if (kpi.id === 'scopeForecast' && kpi.split) {
    return `נקלט: ${formatIls(kpi.split.absorbed)} · ממתין: ${formatIls(kpi.split.pending)}`;
  }
  if (kpi.id === 'trailingAdd') {
    if (extras.trailing && !extras.trailing.missing) {
      return `בסיס נפרעים חודשי: ${formatDashboardIls(extras.trailing.value)}`;
    }
    return kpi.split ? `נקלט: ${formatIls(kpi.split.absorbed)} · ממתין: ${formatIls(kpi.split.pending)}` : null;
  }
  if (kpi.id === 'partnerReward' && kpi.split) {
    return `נקלט: ${formatIls(kpi.split.absorbed)} · ממתין: ${formatIls(kpi.split.pending)}`;
  }
  return kpi.note;
}

function KpiCard({
  kpi,
  index,
  clientCount,
  raisesYear,
  trailing,
  trailingBreakdown,
  trailingExcluded,
}: {
  kpi: BoardKpi;
  index: number;
  clientCount: number;
  raisesYear: BoardKpi | null;
  trailing: BoardKpi | null;
  trailingBreakdown: MonthlyTrailingBreakdownLine[];
  trailingExcluded: number;
}) {
  const labelId = useId();
  const valueId = useId();
  const [open, setOpen] = useState(false);
  const subtitle = kpiSubtitle(kpi, { clientCount, raisesYear, trailing });
  const opensTrailingBook = kpi.id === 'trailingAdd' && trailing && !trailing.missing;
  return (
    <article className="panel kpi kpi-primary tile rise" style={{ animationDelay: `${index * 40}ms` }}>
      <div className="kpi-head">
        <h2 id={labelId} className="kpi-label">{kpi.label}</h2>
        <HelpTip text={kpi.missing ? 'אין נתונים לתקופה' : kpi.explanation} />
      </div>
      <Link id={valueId} href={kpi.href} className="kpi-value" aria-labelledby={`${labelId} ${valueId}`}>
        <ShownAmount kpi={kpi} />
      </Link>
      <div className="kpi-foot">
        {opensTrailingBook ? (
          <p className="kpi-sub">
            <button className="breakdown-link" type="button" onClick={() => setOpen(true)}>
              {subtitle}
            </button>
          </p>
        ) : subtitle ? <p className="kpi-sub">{subtitle}</p> : null}
        {kpi.id === 'netRaise' && kpi.note && subtitle !== kpi.note ? <p className="kpi-sub">{kpi.note}</p> : null}
        <Delta delta={kpi.delta} />
      </div>
      {open && trailing ? (
        <MonthlyTrailingDialog
          total={trailing.value}
          lines={trailingBreakdown}
          excludedCount={trailingExcluded}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </article>
  );
}

function MetricTile({
  kpi,
  trailingBreakdown,
  trailingExcluded,
  trailingTotal,
}: {
  kpi: BoardKpi;
  trailingBreakdown: MonthlyTrailingBreakdownLine[];
  trailingExcluded: number;
  trailingTotal: number;
}) {
  const labelId = useId();
  const valueId = useId();
  const [open, setOpen] = useState(false);
  const tip = kpi.expected?.missing ? kpi.expected.explanation : kpi.explanation;
  const opensNewDeals = kpi.id === 'newDealsTrailing';
  const opensMonthlyBook = kpi.id === 'trailing';
  return (
    <article className={opensNewDeals ? 'metric-tile metric-tile-action' : 'metric-tile'}>
      {opensNewDeals ? (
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
      {opensNewDeals ? (
        <p id={valueId} className="metric-value"><ShownAmount kpi={kpi} /></p>
      ) : (
        <Link id={valueId} href={kpi.href} className="metric-value" aria-labelledby={`${labelId} ${valueId}`}>
          <ShownAmount kpi={kpi} />
        </Link>
      )}
      <div className="kpi-foot">
        <Delta delta={kpi.delta} />
        {kpi.subLabel != null && kpi.subValue != null ? (
          <p className="kpi-sub">{kpi.subLabel} {kpi.id === 'clients' ? formatCount(kpi.subValue) : formatDashboardIls(kpi.subValue)}</p>
        ) : null}
        {kpi.id === 'scope' || kpi.id === 'newDealsTrailing' ? <p className="kpi-sub">{labels.basis.absorbedMonth}</p> : null}
        {opensMonthlyBook ? (
          <button className="btn btn-ghost breakdown-open" type="button" onClick={() => setOpen(true)}>
            פירוט חישוב
          </button>
        ) : null}
        {kpi.expected ? (
          <p className="kpi-expected">
            <span>{kpi.id === 'scope' ? labels.basis.expectedDeals : labels.basis.pendingDeals}</span>
            <strong>{kpi.expected.missing ? '—' : formatDashboardIls(kpi.expected.value)}</strong>
          </p>
        ) : null}
      </div>
      {open && opensNewDeals ? (
        <TrailingBreakdownDialog kpi={kpi} onClose={() => setOpen(false)} />
      ) : null}
      {open && opensMonthlyBook ? (
        <MonthlyTrailingDialog
          total={trailingTotal || kpi.value}
          lines={trailingBreakdown}
          excludedCount={trailingExcluded}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </article>
  );
}

function formatMonthlyRate(value: number): string {
  return `${new Intl.NumberFormat('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(value)}%`;
}

function MonthlyTrailingDialog({
  total,
  lines,
  excludedCount,
  onClose,
}: {
  total: number;
  lines: MonthlyTrailingBreakdownLine[];
  excludedCount: number;
  onClose: () => void;
}) {
  const totalAgorot = lines.reduce((sum, line) => sum + line.monthlyTrailingAgorot, 0);
  return (
    <Drawer title="הכנסה חודשית מנפרעים" onClose={onClose} wide>
      <p className="breakdown-lead">סך הנפרעים החודשיים הצפויים מכל המוצרים הפעילים בתיק הלקוחות, נטו אחרי מטה, חלק שותף ומע״מ.</p>
      {lines.length === 0 ? <p className="kpi-sub">אין מוצרים פעילים עם נפרעים החודש.</p> : (
        <div className="table-scroll">
          <table className="data-table trailing-book-table">
            <thead>
              <tr>
                <th>סוג מוצר</th>
                <th>מספר קופות</th>
                <th>יתרה בניהול</th>
                <th>שיעור חודשי אפקטיבי</th>
                <th>נפרעים לחודש (₪)</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((line) => (
                <tr key={line.productNameHe}>
                  <td data-label="סוג מוצר">{line.productNameHe}</td>
                  <td data-label="מספר קופות">{formatCount(line.holdingsCount)}</td>
                  <td data-label="יתרה בניהול">{formatIls(line.balanceAgorot / 100)}</td>
                  <td data-label="שיעור חודשי אפקטיבי">{formatMonthlyRate(line.effectiveMonthlyPct)}</td>
                  <td data-label="נפרעים לחודש (₪)">{formatIls(line.monthlyTrailingAgorot / 100)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>סה״כ</th>
                <td data-label="מספר קופות">{formatCount(lines.reduce((sum, line) => sum + line.holdingsCount, 0))}</td>
                <td data-label="יתרה בניהול">{formatIls(lines.reduce((sum, line) => sum + line.balanceAgorot, 0) / 100)}</td>
                <td data-label="שיעור חודשי אפקטיבי"></td>
                <td data-label="נפרעים לחודש (₪)">{formatIls(totalAgorot / 100)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="breakdown-total">
        <span>סה״כ בכרטיס</span>
        <strong className="ils">{formatIls(total)}</strong>
      </p>
      {excludedCount > 0 ? <p className="kpi-sub">{formatCount(excludedCount)} קופות בלי נפרעים חודשיים לא נכללו בפירוט.</p> : null}
    </Drawer>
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

function Delta({ delta }: { delta: BoardDelta }) {
  if (delta.percent == null) return null;
  const arrow = delta.direction === 'down' ? '▼' : delta.direction === 'up' ? '▲' : '■';
  return (
    <p className={`kpi-delta delta delta-${delta.tone}${delta.tone === 'good' ? ' good' : delta.tone === 'bad' ? ' bad' : ''}`}>
      <span>{arrow} {formatPercent(Math.abs(delta.percent))}</span>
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
        </div>
        <div>
          <Link href={pipeline.href}>
            <span>פוטנציאל גיוס</span>
            <strong>{formatDashboardIls(pipeline.potential)}</strong>
          </Link>
        </div>
        <div>
          <Link href={pipeline.waiting.href}>
            <span>ממתינים להחלטה</span>
            <strong>{formatCount(pipeline.waiting.count)}</strong>
          </Link>
        </div>
        <div>
          <Link href={pipeline.closing.href}>
            <span>{pipeline.closing.label}</span>
            <strong>{formatCount(pipeline.closing.count)}</strong>
          </Link>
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
        </Link>
        <Link className={`count-chip${activity.overdueCount > 0 ? ' danger' : ''}`} href={activity.overdueHref}>
          באיחור <strong>{formatCount(activity.overdueCount)}</strong>
        </Link>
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

function HeroCharts({
  board,
  trailing,
  aum,
}: {
  board: Dashboard['board'];
  trailing: BoardKpi | null;
  aum: BoardKpi | null;
}) {
  const charts = board.charts;
  const incomeReady = chartHasMoney(charts.income);
  const lastIncome = charts.income[charts.income.length - 1];
  const yearTrailing = charts.income.reduce((sum, point) => sum + point.trailing, 0);
  const yearScope = charts.income.reduce((sum, point) => sum + point.scope, 0);
  const partner = board.kpis.find((kpi) => kpi.id === 'partnerReward');
  const scopeForecast = board.kpis.find((kpi) => kpi.id === 'scopeForecast');
  const trailingAdd = board.kpis.find((kpi) => kpi.id === 'trailingAdd');
  const targetDefined = board.revenue.defined || board.recruitment.defined;
  const targetPercent = board.revenue.defined ? board.revenue.percent : board.recruitment.percent;
  const compositionTotal = Math.max(0, (scopeForecast?.value ?? 0) + (trailingAdd?.value ?? 0));
  const compositionPercent = compositionTotal > 0
    ? Math.round(((scopeForecast?.value ?? 0) / compositionTotal) * 1000) / 10
    : aum && !aum.missing && aum.value > 0
      ? 100
      : 0;
  const ringPercent = targetDefined ? targetPercent : compositionPercent;
  const ringFigure = targetDefined
    ? formatPercent(targetPercent)
    : formatDashboardIls(partner?.value ?? compositionTotal);
  const ringCaption = targetDefined
    ? (board.revenue.defined ? 'מול יעד ההכנסה' : 'מול יעד הגיוס')
    : 'היקף מול נפרעים';
  const ringTitle = targetDefined ? 'התקדמות מול יעד החודש' : 'הרכב תגמול החודש';
  const ringSub = targetDefined
    ? (board.revenue.defined
      ? `${formatDashboardIls(board.revenue.actual)} מתוך ${formatDashboardIls(board.revenue.target)}`
      : `${formatDashboardIls(board.recruitment.actual)} מתוך ${formatDashboardIls(board.recruitment.target)}`)
    : `היקף ${formatDashboardIls(scopeForecast?.value ?? 0)} · נפרעים ${formatDashboardIls(trailingAdd?.value ?? 0)}`;

  return (
    <section className="hero-charts">
      <article className={incomeReady ? 'panel chart-card hero-chart-card' : 'panel chart-card hero-chart-card is-empty'}>
        <div className="hero-chart-head">
          <div>
            <h2>
              הכנסה חודשית
              <HelpTip text="העמודות מציגות שתי סדרות: עמלות היקף מגיוסים חדשים שנקלטו, ונפרעים — ההכנסה החודשית מנפרעים של התיק." />
            </h2>
            <p className="chart-kicker">הכנסות וגיוסים — 12 חודשים</p>
          </div>
          <div className="chart-summary-pill">
            <span>הכנסה חודשית מנפרעים</span>
            <strong>{trailing && !trailing.missing ? formatDashboardIls(trailing.value) : formatDashboardIls(lastIncome?.trailing ?? 0)}</strong>
            <span>לשנה</span>
            <strong>{trailing?.subValue != null ? formatDashboardIls(trailing.subValue) : formatDashboardIls(yearTrailing)}</strong>
          </div>
        </div>
        {incomeReady ? <StackedBars glossy points={charts.income} leftLabel="נפרעים" rightLabel="עמלות היקף" /> : <p className="today-line">{EMPTY_CHART}</p>}
        <details className="chart-table">
          <summary>הצג טבלת נתונים</summary>
          <table>
            <thead>
              <tr>
                <th>חודש</th>
                <th>נפרעים</th>
                <th>עמלות היקף</th>
                <th>גיוסים</th>
              </tr>
            </thead>
            <tbody>
              {charts.income.map((point, index) => {
                const gathering = charts.gathering[index];
                return (
                  <tr key={point.month}>
                    <td>{shortMonth(point.month)}</td>
                    <td>{formatDashboardIls(point.trailing)}</td>
                    <td>{formatDashboardIls(point.scope)}</td>
                    <td>{formatDashboardIls(gathering?.raises ?? 0)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th>סה״כ</th>
                <td>{formatDashboardIls(yearTrailing)}</td>
                <td>{formatDashboardIls(yearScope)}</td>
                <td>{formatDashboardIls(charts.gathering.reduce((sum, point) => sum + point.raises, 0))}</td>
              </tr>
            </tfoot>
          </table>
        </details>
      </article>
      <article className="panel chart-card hero-ring-card">
        <h2>{ringTitle}</h2>
        <HeroRing
          percent={ringPercent}
          figure={ringFigure}
          caption={ringCaption}
          label={ringTitle}
        />
        <p className="hero-ring-sub">{ringSub}</p>
      </article>
    </section>
  );
}

function Charts({ board }: { board: Dashboard['board'] }) {
  const charts = board.charts;
  const aumReady = charts.aum.length >= 1 && chartHasMoney(charts.aum);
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
