'use client';

import { useEffect, useRef, useState } from 'react';
import { Bar, BarChart, Cell, Tooltip, XAxis, YAxis } from 'recharts';

const SERIES = ['#0F2A44', '#8A6A2F', '#3E5C78', '#6D8294', '#C3B089', '#1E3F4C'];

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
    <div className="chart-tip" dir="rtl">
      <strong>{row.name}</strong>
      <span>{row.label}</span>
    </div>
  );
}

export function BreakdownChart({ rows }: { rows: BreakdownPoint[] }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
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

  if (data.length === 0) return null;
  return (
    <div className="chart-frame" ref={frame}>
      <BarChart width={width} height={200} data={data} layout="vertical" margin={{ top: 4, right: 12, left: 4, bottom: 4 }}>
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey="short"
          orientation="right"
          width={108}
          tick={{ fill: '#3E4C5C', fontSize: 12 }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip content={<ChartTip />} cursor={{ fill: 'rgba(15, 42, 68, 0.04)' }} />
        <Bar dataKey="value" radius={[6, 0, 0, 6]} maxBarSize={16} isAnimationActive={false}>
          {data.map((row, index) => (
            <Cell key={row.name} fill={SERIES[index % SERIES.length]} />
          ))}
        </Bar>
      </BarChart>
    </div>
  );
}
