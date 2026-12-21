'use client';

import { useEffect, useMemo, useState, type PointerEvent } from 'react';
import { formatDashboardIls, formatDate, formatIls, formatPercent } from '../lib/format';
import type { Dashboard } from '../lib/types';

const PLOT = { width: 640, height: 248, padX: 16, padY: 22 };

const SHORT_MONTHS = ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יונ׳', 'יול׳', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳'];

export function shortMonth(iso: string): string {
  return SHORT_MONTHS[Number(iso.slice(5, 7)) - 1] ?? iso.slice(5, 7);
}

function emptyChart() {
  return <p className="today-line">אין נתונים לתקופה</p>;
}

function usePrefersReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduce(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return reduce;
}

const SLICE_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-mint)', 'var(--chart-coral)'];

function smoothPath(points: Array<{ x: number; y: number }>): string {
  const first = points[0];
  if (!first) {
    return '';
  }
  if (points.length === 1) {
    return `M ${first.x} ${first.y}`;
  }
  const slopes: number[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    if (!current || !next || next.x === current.x) {
      slopes.push(0);
    } else {
      slopes.push((next.y - current.y) / (next.x - current.x));
    }
  }
  const tangents = points.map((_, index) => {
    if (index === 0) return slopes[0] ?? 0;
    if (index === points.length - 1) return slopes[index - 1] ?? 0;
    const previous = slopes[index - 1] ?? 0;
    const next = slopes[index] ?? 0;
    if (previous * next <= 0) return 0;
    return (previous + next) / 2;
  });
  for (let index = 0; index < slopes.length; index += 1) {
    const slope = slopes[index] ?? 0;
    if (Math.abs(slope) < 1e-6) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }
    const alpha = (tangents[index] ?? 0) / slope;
    const beta = (tangents[index + 1] ?? 0) / slope;
    const magnitude = alpha * alpha + beta * beta;
    if (magnitude > 9) {
      const scale = 3 / Math.sqrt(magnitude);
      tangents[index] = scale * alpha * slope;
      tangents[index + 1] = scale * beta * slope;
    }
  }
  let path = `M ${first.x} ${first.y}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    if (!current || !next) continue;
    const width = next.x - current.x;
    const c1x = current.x + width / 3;
    const c1y = current.y + ((tangents[index] ?? 0) * width) / 3;
    const c2x = next.x - width / 3;
    const c2y = next.y - ((tangents[index + 1] ?? 0) * width) / 3;
    path += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${next.x} ${next.y}`;
  }
  return path;
}

function place(values: number[], max: number) {
  return values.map((value, index) => {
    const x = PLOT.padX + (index * (PLOT.width - PLOT.padX * 2)) / Math.max(values.length - 1, 1);
    const y = PLOT.height - PLOT.padY - (value / max) * (PLOT.height - PLOT.padY * 2);
    return { x, y, value };
  });
}

export function TrendChart({ points }: { points: Dashboard['trend'] }) {
  const [active, setActive] = useState<number | null>(null);
  const recruitmentKey = points.some((point) => point.absorbed > 0) ? 'absorbed' : 'registered';
  const recruitmentLabel = recruitmentKey === 'absorbed' ? 'גיוס שנקלט' : 'גיוס ממתין לביצוע';
  const hasSignal = points.some((point) => point.registered > 0 || point.absorbed > 0 || point.scopeNet > 0);
  const recruitmentMax = Math.max(1, ...points.map((point) => point[recruitmentKey]));
  const commissionMax = Math.max(1, ...points.map((point) => point.scopeNet));
  const recruitment = useMemo(
    () => place(points.map((point) => point[recruitmentKey]), recruitmentMax),
    [points, recruitmentKey, recruitmentMax],
  );
  const commission = useMemo(
    () => place(points.map((point) => point.scopeNet), commissionMax),
    [points, commissionMax],
  );
  const current = active != null ? points[active] : undefined;
  const marker = active != null ? recruitment[active] : undefined;
  const lastRecruitment = recruitment[recruitment.length - 1];
  const lastCommission = commission[commission.length - 1];
  const reduceMotion = usePrefersReducedMotion();

  if (!hasSignal) {
    return <p className="empty">אין גיוסים או עמלות בטווח שנבחר</p>;
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * PLOT.width;
    let nearest = 0;
    let best = Number.POSITIVE_INFINITY;
    recruitment.forEach((point, index) => {
      const distance = Math.abs(point.x - x);
      if (distance < best) {
        best = distance;
        nearest = index;
      }
    });
    setActive(nearest);
  }

  const ticks = points.filter((_, index) => index % Math.ceil(points.length / 6) === 0 || index === points.length - 1);

  return (
    <div className="chart-plot" dir="ltr">
      <div className="legend">
        <span><i className="swatch indigo" /> {recruitmentLabel}</span>
        <span><i className="swatch green" /> עמלה לכיס</span>
      </div>
      <svg
        viewBox={`0 0 ${PLOT.width} ${PLOT.height}`}
        role="img"
        aria-label="מגמת גיוסים ועמלות"
        onPointerMove={move}
        onPointerLeave={() => setActive(null)}
      >
        {[0.25, 0.5, 0.75].map((tick) => {
          const y = PLOT.padY + tick * (PLOT.height - PLOT.padY * 2);
          return <line key={tick} className="gridline" x1={PLOT.padX} x2={PLOT.width - PLOT.padX} y1={y} y2={y} />;
        })}
        <path d={smoothPath(recruitment)} className="line-glow indigo" />
        <path d={smoothPath(commission)} className="line-glow green" />
        <path d={smoothPath(recruitment)} className="line indigo" pathLength={1} style={reduceMotion ? undefined : { strokeDasharray: 1, strokeDashoffset: 0, animation: 'chart-draw 650ms ease-out both' }} />
        <path d={smoothPath(commission)} className="line green" pathLength={1} style={reduceMotion ? undefined : { strokeDasharray: 1, strokeDashoffset: 0, animation: 'chart-draw 650ms ease-out both' }} />
        {lastRecruitment ? (
          <g>
            <circle className="c-pulse" cx={lastRecruitment.x} cy={lastRecruitment.y} r="4" />
            <circle className="dot indigo" cx={lastRecruitment.x} cy={lastRecruitment.y} r="4.5" />
          </g>
        ) : null}
        {lastCommission ? (
          <g>
            <circle className="c-pulse mint" cx={lastCommission.x} cy={lastCommission.y} r="4" />
            <circle className="dot green" cx={lastCommission.x} cy={lastCommission.y} r="4.5" />
          </g>
        ) : null}
        {marker && current ? (
          <g>
            <line className="crosshair" x1={marker.x} x2={marker.x} y1={PLOT.padY} y2={PLOT.height - PLOT.padY} />
            <circle className="dot indigo" cx={marker.x} cy={marker.y} r="4.5" />
            {commission[active ?? 0] ? <circle className="dot green" cx={commission[active ?? 0]?.x} cy={commission[active ?? 0]?.y} r="4.5" /> : null}
          </g>
        ) : null}
      </svg>
      <div className="axis">
        {ticks.map((point) => (
          <span key={point.date}>{formatDate(point.date)}</span>
        ))}
      </div>
      {current && marker ? (
        <div className="tooltip tip" dir="rtl" style={{ left: `${(marker.x / PLOT.width) * 100}%` }}>
          <strong className="t-date">{formatDate(current.date)}</strong>
          <span>{recruitmentLabel}: {formatIls(current[recruitmentKey])}</span>
          <span>עמלה לכיס: {formatIls(current.scopeNet)}</span>
        </div>
      ) : null}
      <ul className="sr-only">
        {points.map((point) => (
          <li key={point.date}>
            {formatDate(point.date)} {recruitmentLabel} {formatIls(point[recruitmentKey])} עמלה {formatIls(point.scopeNet)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Ring({ percent }: { percent: number }) {
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const shown = Math.max(0, Math.min(100, percent));
  return (
    <svg className="ring" viewBox="0 0 96 96" role="img" aria-label={`השלמת יעד ${formatPercent(shown)}`}>
      <circle className="ring-track" cx="48" cy="48" r={radius} />
      <circle
        className="ring-value"
        cx="48"
        cy="48"
        r={radius}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - shown / 100)}
      />
      <text x="48" y="52" textAnchor="middle">
        {formatPercent(shown)}
      </text>
    </svg>
  );
}

export function HeroRing({
  percent,
  figure,
  caption,
  label,
}: {
  percent: number;
  figure: string;
  caption: string;
  label: string;
}) {
  const radius = 68;
  const circumference = 2 * Math.PI * radius;
  const shown = Math.max(0, Math.min(100, percent));
  return (
    <div className="hero-ring">
      <svg viewBox="0 0 180 180" role="img" aria-label={label}>
        <defs>
          <linearGradient id="hero-ring-gloss" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="45%" stopColor="var(--cat-1)" stopOpacity="0.95" />
            <stop offset="100%" stopColor="var(--cat-1)" stopOpacity="0.45" />
          </linearGradient>
        </defs>
        <circle className="hero-ring-track" cx="90" cy="90" r={radius} />
        <circle
          className="hero-ring-value"
          cx="90"
          cy="90"
          r={radius}
          stroke="url(#hero-ring-gloss)"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - shown / 100)}
        />
      </svg>
      <div className="hero-ring-center">
        <strong className="tabular-nums">{figure}</strong>
        <span>{caption}</span>
      </div>
    </div>
  );
}

function arcPath(cx: number, cy: number, radius: number, start: number, end: number): string {
  const large = end - start > Math.PI ? 1 : 0;
  const x1 = cx + radius * Math.cos(start);
  const y1 = cy + radius * Math.sin(start);
  const x2 = cx + radius * Math.cos(end);
  const y2 = cy + radius * Math.sin(end);
  return `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
}

export function AreaChart({ points }: { points: Array<{ date: string; value: number }> }) {
  const reduceMotion = usePrefersReducedMotion();
  if (points.length === 0 || points.every((point) => point.value === 0)) return emptyChart();
  const width = 320;
  const height = 148;
  const padX = 16;
  const padTop = 12;
  const padBottom = 28;
  const min = Math.min(...points.map((point) => point.value));
  const max = Math.max(...points.map((point) => point.value));
  const span = max - min || 1;
  const coords = points.map((point, index) => {
    const x = points.length === 1 ? width / 2 : padX + (index / (points.length - 1)) * (width - padX * 2);
    const y = padTop + (1 - (point.value - min) / span) * (height - padTop - padBottom);
    return { ...point, x, y };
  });
  const line = coords.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const area = first && last
    ? `${line} L${last.x.toFixed(1)} ${height - padBottom} L${first.x.toFixed(1)} ${height - padBottom} Z`
    : '';
  return (
    <div className="area-chart chart-wrap" dir="ltr">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="נכסים לאורך זמן">
        <defs>
          <linearGradient id="aum-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--cat-1)" stopOpacity="0.42" />
            <stop offset="100%" stopColor="var(--cat-1)" stopOpacity="0.04" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((tick) => {
          const y = padTop + tick * (height - padTop - padBottom);
          return <line key={tick} className="gridline" x1={padX} x2={width - padX} y1={y} y2={y} />;
        })}
        {area && points.length > 1 ? <path d={area} className="area-fill" fill="url(#aum-area)" /> : null}
        {points.length > 1 ? <path d={line} className="area-glow" /> : null}
        {points.length > 1 ? <path d={line} className="area-line" pathLength={1} style={reduceMotion ? undefined : { strokeDasharray: 1, animation: 'chart-draw 650ms ease-out both' }} /> : null}
        {coords.map((point, index) => (
          <g key={point.date}>
            {index === coords.length - 1 ? <circle className="c-pulse" cx={point.x} cy={point.y} r="4" /> : null}
            <circle cx={point.x} cy={point.y} r={points.length === 1 ? 5 : 3.5} className="area-dot" />
            <text x={point.x} y={height - 8} textAnchor="middle" className="area-label">{shortMonth(point.date)}</text>
            <title>{`${shortMonth(point.date)} ${formatDashboardIls(point.value)}`}</title>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function Donut({
  items,
  activeId,
  onSelect,
  label = 'פילוח יצרנים',
}: {
  items: Dashboard['manufacturers'];
  activeId: string | null;
  onSelect: (id: string | null) => void;
  label?: string;
}) {
  if (items.length === 0 || items.every((item) => item.amount === 0)) {
    return emptyChart();
  }
  let angle = -Math.PI / 2;
  const slices = items.map((item, index) => {
    const sweep = (Math.max(item.percent, 0) / 100) * Math.PI * 2;
    const start = angle;
    angle += sweep || 0.0001;
    return { ...item, start, end: angle, color: SLICE_COLORS[index % SLICE_COLORS.length] ?? '#6d5dfc' };
  });
  const active = slices.find((slice) => slice.id === activeId) ?? slices[0];

  return (
    <div className="donut-layout">
      <svg viewBox="0 0 180 180" role="img" aria-label={label}>
        {slices.length === 1 && slices[0] ? (
          <circle
            cx="90"
            cy="90"
            r={slices[0].id === activeId ? 78 : 72}
            fill={slices[0].color}
            onClick={() => onSelect(activeId === slices[0]?.id ? null : slices[0]?.id ?? null)}
          />
        ) : slices.map((slice) => (
          <path
            key={slice.id}
            d={arcPath(90, 90, slice.id === activeId ? 78 : 72, slice.start, slice.end)}
            fill={slice.color}
            opacity={activeId && slice.id !== activeId ? 0.35 : 1}
            onClick={() => onSelect(activeId === slice.id ? null : slice.id)}
          >
            <title>
              {slice.name} {formatPercent(slice.percent)} {formatDashboardIls(slice.amount)}
            </title>
          </path>
        ))}
        <circle cx="90" cy="90" r="42" className="donut-hole" />
        {active ? (
          <text x="90" y="88" textAnchor="middle" className="donut-center">
            <tspan x="90" dy="0">{formatPercent(active.percent)}</tspan>
            <tspan x="90" dy="16">{active.name}</tspan>
          </text>
        ) : null}
      </svg>
      <ul className="legend-list">
        {slices.map((slice) => (
          <li key={slice.id}>
            <button
              type="button"
              className={slice.id === activeId ? 'legend-btn active' : 'legend-btn'}
              onClick={() => onSelect(activeId === slice.id ? null : slice.id)}
            >
              <i className="swatch" style={{ background: slice.color }} />
              <span>{slice.name}</span>
              <strong>
                {formatPercent(slice.percent)} · {formatDashboardIls(slice.amount)}
              </strong>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const FUNNEL_STEPS = [
  { key: 'submitted', label: 'ממתין לביצוע' },
  { key: 'absorbed', label: 'נקלט' },
  { key: 'matched', label: 'אומתו' },
  { key: 'discrepancy', label: 'פערים' },
] as const;

export function Funnel({ funnel }: { funnel: Dashboard['funnel'] }) {
  const max = Math.max(1, funnel.submitted, funnel.absorbed, funnel.matched, funnel.discrepancy);
  return (
    <ol className="funnel">
      {FUNNEL_STEPS.map((step) => {
        const value = funnel[step.key];
        return (
          <li key={step.key}>
            <div className="funnel-label">
              <span>{step.label}</span>
              <strong>{value}</strong>
            </div>
            <div className="track">
              <span className={step.key === 'discrepancy' ? 'danger' : undefined} style={{ width: `${(value / max) * 100}%` }} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function StackedBars({
  points,
  leftLabel,
  rightLabel,
  glossy = false,
}: {
  points: Array<{ month: string; trailing: number; scope: number }>;
  leftLabel: string;
  rightLabel: string;
  glossy?: boolean;
}) {
  const max = Math.max(1, ...points.map((point) => point.trailing + point.scope));
  if (points.length === 0 || points.every((point) => point.trailing === 0 && point.scope === 0)) {
    return emptyChart();
  }
  return (
    <div className={glossy ? 'stack-chart stack-chart-glossy' : 'stack-chart'}>
      <div className="chart-legend legend">
        <span><i className="swatch" />{leftLabel}</span>
        <span><i className="swatch gold" />{rightLabel}</span>
      </div>
      <div className="stack-plot">
        {glossy ? (
          <div className="stack-grid" aria-hidden="true">
            <span /><span /><span /><span />
          </div>
        ) : null}
        <div className="stack-bars" dir="ltr" role="img" aria-label={`${leftLabel} מול ${rightLabel}`}>
          {points.map((point) => (
            <div key={point.month} className="stack-col">
              <div className="stack-pair">
                <span className="stack-trailing" style={{ height: `${(point.trailing / max) * 100}%` }} />
                <span className="stack-scope" style={{ height: `${(point.scope / max) * 100}%` }} />
              </div>
              <small>{shortMonth(point.month)}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function PairBars({
  points,
}: {
  points: Array<{ month: string; raises: number; redemptions: number }>;
}) {
  const max = Math.max(1, ...points.flatMap((point) => [point.raises, point.redemptions]));
  if (points.length === 0 || points.every((point) => point.raises === 0 && point.redemptions === 0)) {
    return emptyChart();
  }
  return (
    <div className="stack-bars" dir="ltr" role="img" aria-label="גיוסים מול פדיונות">
      {points.map((point) => (
        <div key={point.month} className="stack-col">
          <div className="stack-pair">
            <span className="stack-trailing" style={{ height: `${(point.raises / max) * 100}%` }} />
            <span className="stack-redeem" style={{ height: `${(point.redemptions / max) * 100}%` }} />
          </div>
          <small>{shortMonth(point.month)}</small>
        </div>
      ))}
    </div>
  );
}
