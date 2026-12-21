'use client';

import { useEffect, useRef, useState } from 'react';
import { Bar, BarChart, Cell, Tooltip, XAxis, YAxis } from 'recharts';

const SERIES = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];

export interface BreakdownPoint {
  name: string;
  value: number;
  label: string;
}

function ChartTip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: BreakdownPoint }>;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="chart-tip tip" dir="rtl">
      <strong>{row.name}</strong>
      <span>{row.label}</span>
    </div>
  );
}

export function BreakdownChart({ rows }: { rows: BreakdownPoint[] }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [reduceMotion, setReduceMotion] = useState(false);
  const data = rows.slice(0, 6).map((row) => ({
    ...row,
    short: row.name.length > 16 ? `${row.name.slice(0, 15)}…` : row.name,
  }));

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(260, Math.floor(node.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  if (data.length === 0) return null;
  return (
    <div className="chart-frame glass-chart" ref={frame}>
      <BarChart width={width} height={200} data={data} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
        <defs>
          {data.map((row, index) => {
            const color = SERIES[index % SERIES.length] ?? 'var(--cat-1)';
            return (
              <linearGradient key={row.name} id={`glass-bar-${index}`} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0.32" />
                <stop offset="55%" stopColor={color} stopOpacity="0.95" />
                <stop offset="100%" stopColor={color} stopOpacity="0.38" />
              </linearGradient>
            );
          })}
        </defs>
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="short"
          orientation="right"
          width={108}
          tick={{ fill: 'var(--muted)', fontSize: 12 }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--chip)' }} />
        <Bar dataKey="value" radius={[8, 8, 8, 8]} maxBarSize={16} isAnimationActive={!reduceMotion} animationDuration={650} animationEasing="ease-out">
          {data.map((row, index) => (
            <Cell key={row.name} fill={`url(#glass-bar-${index})`} />
          ))}
        </Bar>
      </BarChart>
    </div>
  );
}
