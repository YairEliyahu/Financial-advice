'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { labels } from '../../../shared/labels';
import { HelpTip } from '../../components/HelpTip';
import { Shell } from '../../components/Shell';
import { api, ApiError } from '../../lib/api';
import { formatPercent } from '../../lib/format';

const text = labels.monthlyTargets;

interface Metric {
  targetLabel: string;
  actualLabel: string;
  pipelineLabel: string;
  percent: number;
  bar: number;
  defined: boolean;
  explanation: string;
  targetAgorot: number;
}

interface TargetRow {
  productType: string | null;
  productLabel: string;
  oneTime: Metric;
  monthly: Metric;
  commission: Metric;
}

interface TargetsPayload {
  monthKey: string;
  monthLabel: string;
  isCurrentMonth: boolean;
  products: Array<{ productType: string; label: string }>;
  rows: TargetRow[];
  message?: string;
}

function shiftMonth(monthKey: string, delta: number): string {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function shekelsInput(agorot: number): string {
  const whole = Math.trunc(agorot / 100);
  const fraction = String(Math.abs(agorot % 100)).padStart(2, '0');
  return fraction === '00' ? String(whole) : `${whole}.${fraction}`;
}

export default function TargetsPage() {
  return (
    <Suspense fallback={<main className="workspace-inner">טוען…</main>}>
      <Shell>{() => <TargetsBody />}</Shell>
    </Suspense>
  );
}

function TargetsBody() {
  const params = useSearchParams();
  const initial = params.get('month');
  const [monthKey, setMonthKey] = useState(initial && /^\d{4}-\d{2}$/.test(initial) ? initial : '');
  const [payload, setPayload] = useState<TargetsPayload | null>(null);
  const [productType, setProductType] = useState('');
  const [oneTime, setOneTime] = useState('0');
  const [monthly, setMonthly] = useState('0');
  const [commission, setCommission] = useState('0');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load(month: string) {
    const query = month ? `?month=${month}` : '';
    const next = await api<TargetsPayload>(`/api/targets${query}`);
    setPayload(next);
    setMonthKey(next.monthKey);
    const row = next.rows.find((item) => (item.productType ?? '') === productType) ?? next.rows[0];
    if (row) fill(row);
  }

  function fill(row: TargetRow) {
    setProductType(row.productType ?? '');
    setOneTime(shekelsInput(row.oneTime.targetAgorot));
    setMonthly(shekelsInput(row.monthly.targetAgorot));
    setCommission(shekelsInput(row.commission.targetAgorot));
  }

  useEffect(() => {
    load(monthKey).catch((caught: Error) => setError(caught.message));
    // The month in the address bar is the first load. Later moves use the buttons.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const next = await api<TargetsPayload>('/api/targets', {
        method: 'PUT',
        body: JSON.stringify({
          month: monthKey,
          productType: productType || null,
          oneTimeShekels: oneTime || '0',
          monthlyShekels: monthly || '0',
          commissionShekels: commission || '0',
        }),
      });
      setPayload(next);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת היעדים נכשלה');
    }
  }

  async function copyPrevious() {
    setError(null);
    try {
      const next = await api<TargetsPayload>('/api/targets/copy', {
        method: 'POST',
        body: JSON.stringify({ month: monthKey }),
      });
      setPayload(next);
      setNotice(next.message ?? null);
      const row = next.rows.find((item) => (item.productType ?? '') === productType) ?? next.rows[0];
      if (row) fill(row);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'ההעתקה נכשלה');
    }
  }

  if (!payload) return <p>{error ?? 'טוען…'}</p>;

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">{text.title}</h1>
          <p className="month-label">{payload.monthLabel}</p>
        </div>
        <div className="actions">
          <button className="btn btn-ghost" type="button" onClick={() => void load(shiftMonth(payload.monthKey, -1)).catch((caught: Error) => setError(caught.message))}>
            {text.previous}
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => void load(shiftMonth(payload.monthKey, 1)).catch((caught: Error) => setError(caught.message))}>
            {text.next}
          </button>
        </div>
      </header>
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="muted">{notice}</p> : null}
      <div className="target-grid">
        {payload.rows.map((row) => (
          <article key={row.productType ?? 'overall'} className="panel">
            <h2>{row.productLabel}</h2>
            <MetricBlock title={text.oneTime} metric={row.oneTime} showPipeline={payload.isCurrentMonth} />
            <MetricBlock title={text.monthly} metric={row.monthly} showPipeline={payload.isCurrentMonth} />
            <MetricBlock title={text.commission} metric={row.commission} showPipeline={payload.isCurrentMonth} />
          </article>
        ))}
      </div>
      <form className="card form-sheet" onSubmit={(event) => void save(event)}>
        <h2>עריכת יעד</h2>
        <label htmlFor="target-product">{text.product}</label>
        <select
          id="target-product"
          value={productType}
          onChange={(event) => {
            const next = event.target.value;
            setProductType(next);
            const row = payload.rows.find((item) => (item.productType ?? '') === next);
            if (row) fill(row);
          }}
        >
          <option value="">{text.overall}</option>
          {payload.products.map((product) => (
            <option key={product.productType} value={product.productType}>
              {product.label}
            </option>
          ))}
        </select>
        <label htmlFor="target-one-time">{text.oneTime}</label>
        <input id="target-one-time" inputMode="decimal" value={oneTime} onChange={(event) => setOneTime(event.target.value)} />
        <label htmlFor="target-monthly">{text.monthly}</label>
        <input id="target-monthly" inputMode="decimal" value={monthly} onChange={(event) => setMonthly(event.target.value)} />
        <label htmlFor="target-commission">{text.commission}</label>
        <input id="target-commission" inputMode="decimal" value={commission} onChange={(event) => setCommission(event.target.value)} />
        <div className="actions">
          <button className="btn btn-primary" type="submit">
            {text.save}
          </button>
          <button className="btn btn-secondary" type="button" onClick={() => void copyPrevious()}>
            {text.copy}
          </button>
        </div>
      </form>
    </>
  );
}

function MetricBlock({ title, metric, showPipeline }: { title: string; metric: Metric; showPipeline: boolean }) {
  return (
    <div className="goal-block">
      <div className="goal-head">
        <span>
          {title}
          <HelpTip text={metric.explanation} />
        </span>
        <strong>{metric.defined ? formatPercent(metric.percent) : text.undefined}</strong>
      </div>
      <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={metric.bar} aria-label={title}>
        <span style={{ width: `${metric.bar}%` }} />
      </div>
      <p className="meta">
        {text.actual} {metric.actualLabel} · {text.target} {metric.targetLabel}
        {showPipeline ? ` · ${text.pipeline} ${metric.pipelineLabel}` : ''}
      </p>
    </div>
  );
}
