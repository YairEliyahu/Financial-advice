'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { labels } from '../../../shared/labels';
import { HelpTip } from '../../components/HelpTip';
import { PendingButton } from '../../components/PendingButton';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { RouteLoading } from '../../components/RouteLoading';
import { Shell } from '../../components/Shell';
import { useProducts, useTargets } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { api, ApiError } from '../../lib/api';
import { formatIls, formatPercent } from '../../lib/format';

const text = labels.monthlyTargets;

interface GroupRow {
  id: string;
  name: string;
  measure: 'raise' | 'standing_order';
  actual: number;
  target: number;
  remaining: number | null;
  percent: number;
  defined: boolean;
}

interface TargetsPayload {
  monthKey: string;
  monthLabel: string;
  groups: GroupRow[];
  total: GroupRow;
  message?: string;
}

interface CatalogProduct {
  id: string;
  nameHe: string;
  active: boolean;
}

function shiftMonth(monthKey: string, delta: number): string {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function shekelsInput(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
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
  const payload = (targets.data as TargetsPayload | undefined) ?? null;
  const products = ((useProducts().data?.products ?? []) as CatalogProduct[]).filter((product) => product.active);
  const saveTarget = useAppMutation(
    'saveTarget',
    (body: { month: string; path: string; payload: object }) =>
      api<TargetsPayload>(body.path, { method: body.path.endsWith('/groups') && body.path.includes('POST') ? 'POST' : 'PUT', body: JSON.stringify(body.payload) }),
    (body) => ({ month: body.month }),
  );
  const [drafts, setDrafts] = useState<Record<string, { name: string; target: string }>>({});
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [measure, setMeasure] = useState<'raise' | 'standing_order'>('raise');
  const [target, setTarget] = useState('');
  const [productIds, setProductIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const activeMonth = payload?.monthKey || monthKey;

  useEffect(() => {
    if (!payload) return;
    const next: Record<string, { name: string; target: string }> = {};
    for (const group of payload.groups) next[group.id] = { name: group.name, target: shekelsInput(group.target) };
    setDrafts(next);
  }, [payload]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!payload) return;
    setError(null);
    try {
      await saveTarget.mutateAsync({
        month: payload.monthKey,
        path: '/api/targets/groups',
        payload: {
          month: payload.monthKey,
          groups: payload.groups.map((group) => ({
            id: group.id,
            nameHe: drafts[group.id]?.name ?? group.name,
            targetShekels: drafts[group.id]?.target || '0',
          })),
        },
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת היעדים נכשלה');
    }
  }

  async function addGroup(event: FormEvent) {
    event.preventDefault();
    if (!payload) return;
    setError(null);
    try {
      await api('/api/targets/groups', {
        method: 'POST',
        body: JSON.stringify({
          month: payload.monthKey,
          nameHe: name,
          measure,
          targetShekels: target || '0',
          productIds,
        }),
      });
      setName('');
      setTarget('');
      setProductIds([]);
      setAdding(false);
      await targets.refetch();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת הקבוצה נכשלה');
    }
  }

  return (
    <section className="targets-page">
      <header className="page-head">
        <h1 className="page-title">
          {text.title}
          <RefetchMark active={targets.isFetching && !targets.isPending} />
        </h1>
        <p className="meta">היעד עומד בכל חודש עד שמשנים אותו. הביצוע הוא הגיוסים של הקבוצה בחודש המוצג.</p>
      </header>
      {error || targets.error ? <p className="error">{error ?? (targets.error instanceof Error ? targets.error.message : '')}</p> : null}
      <div className="month-nav seg glass">
        <button className="btn btn-ghost" type="button" onClick={() => setMonthKey(shiftMonth(activeMonth || new Date().toISOString().slice(0, 7), -1))}>
          {text.previous}
        </button>
        <strong className="month-label">{payload?.monthLabel ?? activeMonth}</strong>
        <button className="btn btn-ghost" type="button" onClick={() => setMonthKey(shiftMonth(activeMonth || new Date().toISOString().slice(0, 7), 1))}>
          {text.next}
        </button>
      </div>
      {targets.isPending ? <LoadingIndicator /> : null}
      {payload ? (
        <form className="card targets-board" onSubmit={(event) => void save(event)}>
          <table className="data-table targets-table">
            <thead>
              <tr>
                <th>קבוצה</th>
                <th>{text.actual}</th>
                <th>{text.target}</th>
                <th>התקדמות</th>
                <th>%</th>
                <th>נותר</th>
              </tr>
            </thead>
            <tbody>
              {payload.groups.map((group) => (
                <tr key={group.id}>
                  <td data-label="קבוצה">
                    <input
                      aria-label={`שם ${group.name}`}
                      value={drafts[group.id]?.name ?? group.name}
                      onChange={(event) => setDrafts((current) => ({ ...current, [group.id]: { name: event.target.value, target: current[group.id]?.target ?? shekelsInput(group.target) } }))}
                    />
                  </td>
                  <td data-label={text.actual}>{formatIls(group.actual)}</td>
                  <td data-label={text.target}>
                    <input
                      id={group.name === 'חיסכון' ? 'target-one-time' : undefined}
                      aria-label={`יעד ${group.name}`}
                      inputMode="decimal"
                      value={drafts[group.id]?.target ?? shekelsInput(group.target)}
                      onChange={(event) => setDrafts((current) => ({ ...current, [group.id]: { name: current[group.id]?.name ?? group.name, target: event.target.value } }))}
                    />
                  </td>
                  <td data-label="התקדמות">
                    <div className="meter" aria-hidden="true">
                      <span style={{ width: `${Math.min(100, group.defined ? group.percent : 0)}%` }} />
                    </div>
                  </td>
                  <td data-label="%">{group.defined ? formatPercent(group.percent) : text.undefined}</td>
                  <td data-label="נותר">{group.remaining == null ? text.undefined : `נותר ${formatIls(group.remaining)}`}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td data-label="קבוצה">סה״כ</td>
                <td data-label={text.actual}>{formatIls(payload.total.actual)}</td>
                <td data-label={text.target}>{formatIls(payload.total.target)}</td>
                <td data-label="התקדמות">
                  <div className="meter" aria-hidden="true">
                    <span style={{ width: `${Math.min(100, payload.total.defined ? payload.total.percent : 0)}%` }} />
                  </div>
                </td>
                <td data-label="%">{payload.total.defined ? formatPercent(payload.total.percent) : text.undefined}</td>
                <td data-label="נותר">{payload.total.remaining == null ? text.undefined : `נותר ${formatIls(payload.total.remaining)}`}</td>
              </tr>
            </tbody>
          </table>
          <div className="actions">
            <PendingButton className="btn" type="submit" pending={saveTarget.isPending}>{text.save}</PendingButton>
            <button className="btn btn-ghost" type="button" onClick={() => setAdding((value) => !value)}>קבוצה חדשה</button>
            <HelpTip text="הוראת קבע של גמל להשקעה נמדדת לפי סכום ההפקדה החודשית, לא לפי סכום הגיוס החד-פעמי." />
          </div>
        </form>
      ) : null}
      {adding && payload ? (
        <form className="card targets-add" onSubmit={(event) => void addGroup(event)}>
          <h2>קבוצה חדשה</h2>
          <label htmlFor="group-name">שם</label>
          <input id="group-name" value={name} onChange={(event) => setName(event.target.value)} required />
          <label htmlFor="group-measure">מדידה</label>
          <select id="group-measure" value={measure} onChange={(event) => setMeasure(event.target.value as 'raise' | 'standing_order')}>
            <option value="raise">גיוס</option>
            <option value="standing_order">הוראת קבע</option>
          </select>
          <label htmlFor="group-target">יעד ₪</label>
          <input id="group-target" inputMode="decimal" value={target} onChange={(event) => setTarget(event.target.value)} required />
          <fieldset>
            <legend>מוצרים</legend>
            {products.map((product) => (
              <label key={product.id}>
                <input
                  type="checkbox"
                  checked={productIds.includes(product.id)}
                  onChange={(event) => {
                    setProductIds((current) => event.target.checked ? [...current, product.id] : current.filter((id) => id !== product.id));
                  }}
                />
                {product.nameHe}
              </label>
            ))}
          </fieldset>
          <PendingButton className="btn" type="submit" pending={saveTarget.isPending}>שמירת קבוצה</PendingButton>
        </form>
      ) : null}
    </section>
  );
}
