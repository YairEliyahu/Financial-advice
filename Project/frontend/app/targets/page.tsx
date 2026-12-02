'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { labels } from '../../../shared/labels';
import { HelpTip } from '../../components/HelpTip';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { RouteLoading } from '../../components/RouteLoading';
import { Shell } from '../../components/Shell';
import { useTargets } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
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
    <Suspense fallback={<RouteLoading />}>
      <Shell>{() => <TargetsBody />}</Shell>
    </Suspense>
  );
}

function TargetsBody() {
  const params = useSearchParams();
  const initial = params.get('month');
  const [monthKey, setMonthKey] = useState(initial && /^\d{4}-\d{2}$/.test(initial) ? initial : '');
  const targets = useTargets(monthKey);
  const payload = targets.data ?? null;
  const saveTarget = useAppMutation(
    'saveTarget',
    (body: { month: string; path: string; payload: object }) =>
      api<TargetsPayload>(body.path, { method: body.path.endsWith('/copy') ? 'POST' : 'PUT', body: JSON.stringify(body.payload) }),
    (body) => ({ month: body.month }),
  );
  const [productType, setProductType] = useState('');
  const [oneTime, setOneTime] = useState('0');
  const [monthly, setMonthly] = useState('0');
  const [commission, setCommission] = useState('0');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function fill(row: TargetRow) {
    setProductType(row.productType ?? '');
    setOneTime(shekelsInput(row.oneTime.targetAgorot));
    setMonthly(shekelsInput(row.monthly.targetAgorot));
    setCommission(shekelsInput(row.commission.targetAgorot));
  }

  const filledMonth = useRef('');
  useEffect(() => {
    if (monthKey === '' && payload?.monthKey) setMonthKey(payload.monthKey);
  }, [monthKey, payload?.monthKey]);
  useEffect(() => {
    if (!payload || filledMonth.current === payload.monthKey) return;
    filledMonth.current = payload.monthKey;
    const row = payload.rows.find((item) => (item.productType ?? '') === productType) ?? payload.rows[0];
    if (row) fill(row);
  }, [payload, productType]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await saveTarget.mutateAsync({
        month: monthKey || payload?.monthKey || '',
        path: '/api/targets',
        payload: {
          month: monthKey || payload?.monthKey,
          productType: productType || null,
          oneTimeShekels: oneTime || '0',
          monthlyShekels: monthly || '0',
          commissionShekels: commission || '0',
        },
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת היעדים נכשלה');
    }
  }

  async function copyPrevious() {
    setError(null);
    try {
      const next = await saveTarget.mutateAsync({
        month: monthKey,
        path: '/api/targets/copy',
        payload: { month: monthKey },
      });
      setNotice(next.message ?? null);
      const row = next.rows.find((item) => (item.productType ?? '') === productType) ?? next.rows[0];
      if (row) fill(row);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'ההעתקה נכשלה');
    }
  }

  if (!payload) return error || targets.error ? <p className="error">{error ?? (targets.error instanceof Error ? targets.error.message : '')}</p> : <LoadingIndicator />;

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">
            {text.title}
            <RefetchMark active={targets.isFetching && !targets.isPending} />
          </h1>
          <p className="month-label">{payload.monthLabel}</p>
        </div>
        <div className="actions">
          <button className="btn btn-ghost" type="button" onClick={() => setMonthKey(shiftMonth(payload.monthKey, -1))}>
            {text.previous}
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => setMonthKey(shiftMonth(payload.monthKey, 1))}>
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
