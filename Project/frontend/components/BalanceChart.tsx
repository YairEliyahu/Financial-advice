'use client';

import { formatSignedPercent, previousQuarterEnd } from '../../shared/quarter';
import { formatIls, jerusalemToday } from '../lib/format';

const COLORS = ['#0F2A44', '#8A6A2F', '#3E5C78', '#146C43', '#8A5A12', '#6D8294'];

interface Point {
  asOf: string;
  balanceAgorot: number | null;
}

export interface ChartSeries {
  id: string;
  label: string;
  history: Point[];
}

function valueOn(history: readonly Point[], date: string): number | null {
  let chosen: Point | null = null;
  for (const point of history) {
    if (point.balanceAgorot == null || point.asOf > date) continue;
    if (!chosen || point.asOf > chosen.asOf) chosen = point;
  }
  return chosen?.balanceAgorot ?? null;
}

function shekelDelta(current: number, previous: number): string {
  const delta = (current - previous) / 100;
  const formatted = formatIls(Math.abs(delta));
  if (delta > 0) return `+${formatted}`;
  if (delta < 0) return `−${formatted}`;
  return formatted;
}

export function BalanceChart({
  series,
  totalLabel,
  chartTitle,
  changeLabel,
  emptyLabel,
}: {
  series: ChartSeries[];
  totalLabel: string;
  chartTitle: string;
  changeLabel: string;
  emptyLabel: string;
}) {
  const today = jerusalemToday();
  const priorEnd = previousQuarterEnd(today);
  const dates = [...new Set(series.flatMap((item) => item.history.map((point) => point.asOf)))].sort();
  const totals = dates.map((date) => {
    let sum = 0;
    let any = false;
    for (const item of series) {
      const value = valueOn(item.history, date);
      if (value == null) continue;
      any = true;
      sum += value;
    }
    return { asOf: date, value: any ? sum : null };
  });
  const plotted = totals.filter((point): point is { asOf: string; value: number } => point.value != null);
  const currentTotal = plotted.length > 0 ? plotted[plotted.length - 1]?.value ?? null : null;
  const previousTotal = (() => {
    let chosen: number | null = null;
    for (const item of series) {
      const value = valueOn(item.history, priorEnd);
      if (value == null) continue;
      chosen = (chosen ?? 0) + value;
    }
    return chosen;
  })();

  if (plotted.length === 0) return null;

  const width = 640;
  const height = 168;
  const padX = 12;
  const padY = 16;
  const max = Math.max(1, ...plotted.map((point) => point.value), ...series.flatMap((item) => item.history.map((point) => point.balanceAgorot ?? 0)));
  const xOf = (date: string) => {
    if (dates.length === 1) return width / 2;
    const index = dates.indexOf(date);
    return padX + (index * (width - padX * 2)) / (dates.length - 1);
  };
  const yOf = (value: number) => height - padY - (value / max) * (height - padY * 2);

  function pathFor(points: Array<{ asOf: string; value: number }>): string {
    return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${xOf(point.asOf).toFixed(1)} ${yOf(point.value).toFixed(1)}`).join(' ');
  }

  const change =
    currentTotal != null && previousTotal != null
      ? `${shekelDelta(currentTotal, previousTotal)} · ${formatSignedPercent(previousTotal, currentTotal)}`
      : null;

  return (
    <figure className="balance-chart">
      <figcaption>{chartTitle}</figcaption>
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={chartTitle}>
        {series.map((item, index) => {
          const points = item.history
            .filter((point): point is { asOf: string; balanceAgorot: number } => point.balanceAgorot != null)
            .map((point) => ({ asOf: point.asOf, value: point.balanceAgorot }));
          if (points.length === 0) return null;
          const color = COLORS[index % COLORS.length] ?? COLORS[0];
          return (
            <path key={item.id} d={pathFor(points)} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          );
        })}
        <path d={pathFor(plotted)} fill="none" stroke="#1E3F4C" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <div className="balance-legend">
        <span><i className="swatch" style={{ background: '#1E3F4C' }} /> {totalLabel}</span>
        {series.map((item, index) => {
          const current = valueOn(item.history, today);
          const previous = valueOn(item.history, priorEnd);
          const note =
            current != null && previous != null
              ? `${shekelDelta(current, previous)} · ${formatSignedPercent(previous, current)}`
              : '';
          return (
            <span key={item.id}>
              <i className="swatch" style={{ background: COLORS[index % COLORS.length] }} />
              {item.label}
              {note ? ` ${note}` : ''}
            </span>
          );
        })}
      </div>
      <p className="meta">{change ? `${changeLabel}: ${change}` : emptyLabel}</p>
    </figure>
  );
}
