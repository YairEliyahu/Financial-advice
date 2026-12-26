'use client';

import { useEffect, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { labels, type CommissionKind } from '../../../shared/labels';
import { DateField } from '../../components/DateField';
import { HelpTip } from '../../components/HelpTip';
import { PendingButton } from '../../components/PendingButton';
import { toast } from 'sonner';
import { useFormPending } from '../../hooks/useFormPending';
import { FeedbackNotes } from '../../components/FeedbackNotes';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { Shell } from '../../components/Shell';
import { useDealKinds, useInstitutions, useInvestmentTracks, useProducts, useSources, useStatuses, useTaskKinds, useVersion, useVersions } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { formatPercentPoints, percentPoints, percentPointsToDecimal, rateInputToStored, showRate } from '../../lib/humanRates';
import { fromCanonicalAnnualGross, toCanonicalAnnualGross, type RateBasis, type RatePeriod } from '../../../shared/rateBasis';
import { trailingAnnualGrossExceedsWarn, trailingSavePreviewLine } from '../../lib/trailingRateGuard';

interface Product {
  id: string;
  nameHe: string;
  active: boolean;
  ruleCount: number;
}

interface Variant {
  id: string;
  productId: string;
  nameHe: string;
}

interface Institution {
  id: string;
  nameHe: string;
  institutionTypeId: string | null;
  institutionTypeName: string | null;
}

interface InstitutionType {
  id: string;
  nameHe: string;
}

interface Named {
  id: string;
  nameHe: string;
  countsAsRaise?: boolean;
  legacyKey?: string | null;
}

interface TaskKind {
  id: string;
  nameHe: string;
  active: boolean;
  sort: number;
}

interface VersionSummary {
  id: string;
  validFrom: string;
  validTo: string | null;
}

interface RateRow {
  id: string;
  productId: string;
  productName: string;
  variantId: string | null;
  variantName: string | null;
  institutionTypeId: string | null;
  institutionTypeName: string | null;
  institutionId: string | null;
  institutionName: string | null;
  kind: CommissionKind;
  kindLabel: string;
  rateType: 'per_million' | 'percent' | 'fixed' | 'none';
  rateValue: string | null;
  capShekels: string | null;
  calculationBase: 'aum' | 'annual_deposits' | 'premium' | 'deposit' | null;
  paymentFrequency: 'one_time' | 'annual' | 'monthly';
  requiresManualAmount: boolean;
  pendingConfirmation: boolean;
  trailingPartnerSplit?: boolean;
}

interface ClawbackTier {
  fromMonth: number;
  toMonth: number | null;
  percent: string;
  productScope: string | null;
  institutionId: string | null;
}

interface DecisionRow {
  key: string;
  label: string;
  status: string;
  statusLabel: string;
  value: string | null;
  valueLabel?: string | null;
}

interface VersionDetail {
  clawbackEnabled: boolean;
  version: VersionSummary & { vatRate: string; hqOverheadRate: string; partnerSplitRate: string };
  rates: RateRow[];
  split: { rate: string } | null;
  splits: Array<{ productId: string | null; rate: string }>;
  clawback: { withinMonths: number; percent: string; percentPoints?: string } | null;
  clawbackTiers: ClawbackTier[];
  decisions: DecisionRow[];
}

interface QuoteResult {
  lines: Array<{ text: string }>;
  noRule: boolean;
}

const kinds: CommissionKind[] = ['scope', 'ongoing_deposits', 'trailing'];

function rateViewKey(rate: { productId: string; variantId: string | null; institutionTypeId: string | null; institutionId: string | null; kind: string }): string {
  return [rate.productId, rate.variantId ?? '', rate.institutionTypeId ?? '', rate.institutionId ?? '', rate.kind].join('|');
}

function pointsFor(
  canonical: string,
  period: RatePeriod,
  basis: RateBasis,
  vatRate: string,
  hqRate: string,
  partnerSplitRate?: string | null,
): string {
  return formatPercentPoints(fromCanonicalAnnualGross({ canonical, period, basis, vatRate, hqRate, partnerSplitRate }));
}

function trailingSplitRate(rate: { trailingPartnerSplit?: boolean }, partnerSplitRate: string): string | null {
  return rate.trailingPartnerSplit ? partnerSplitRate : null;
}

export default function SettingsPage() {
  return <Shell>{() => <SettingsBody />}</Shell>;
}

function SettingsBody() {
  const productsQuery = useProducts();
  const institutionQuery = useInstitutions();
  const sourcesQuery = useSources();
  const statusesQuery = useStatuses();
  const dealKindsQuery = useDealKinds();
  const tracksQuery = useInvestmentTracks();
  const taskKindsQuery = useTaskKinds();
  const versionsQuery = useVersions();
  const products = (productsQuery.data?.products ?? []) as unknown as Product[];
  const variants = (productsQuery.data?.variants ?? []) as Variant[];
  const institutions = (institutionQuery.data?.institutions ?? []) as unknown as Institution[];
  const types = (institutionQuery.data?.institutionTypes ?? []) as InstitutionType[];
  const sources = (sourcesQuery.data?.sources ?? []) as Named[];
  const statuses = (statusesQuery.data?.statuses ?? []) as Named[];
  const dealKinds = (dealKindsQuery.data?.dealKinds ?? []) as Named[];
  const tracks = tracksQuery.data?.tracks ?? [];
  const taskKinds = (taskKindsQuery.data?.taskKinds ?? []) as TaskKind[];
  const versions = (versionsQuery.data?.versions ?? []) as VersionSummary[];
  const openVersionId = versions.find((version) => version.validTo == null)?.id ?? versions[0]?.id ?? null;
  const [pickedVersionId, setPickedVersionId] = useState<string | null>(null);
  const detail = (useVersion(pickedVersionId ?? openVersionId).data ?? null) as VersionDetail | null;
  const saveSettings = useAppMutation('saveSettings', (input: { path: string; init: RequestInit }) => api(input.path, input.init));
  const loading = productsQuery.isPending || versionsQuery.isPending;
  const [error, setError] = useState<string | null>(null);
  const [quoteLines, setQuoteLines] = useState<string[]>([]);
  const [productId, setProductId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [kind, setKind] = useState<CommissionKind>('scope');
  const [dealDate, setDealDate] = useState('2024-06-01');
  const [shekels, setShekels] = useState('1000000');
  const [tab, setTab] = useState<'decisions' | 'catalog' | 'rates' | 'quote' | 'versions' | 'feedback'>('decisions');
  const [rateViews, setRateViews] = useState<Record<string, { period: RatePeriod; basis: RateBasis; notice: string | null }>>({});
  useEffect(() => {
    if (window.location.hash === '#rates') setTab('rates');
  }, []);
  const [quoting, setQuoting] = useState(false);

  useEffect(() => {
    if (!productId && products[0]) setProductId(products[0].id);
    if (!institutionId && institutions[0]) setInstitutionId(institutions[0].id);
  }, [productId, institutionId, products, institutions]);

  async function addNamed(path: string, nameHe: string) {
    setError(null);
    try {
      await saveSettings.mutateAsync({
        path,
        init: { method: 'POST', body: JSON.stringify({ nameHe, institutionTypeId: null, countsAsRaise: true }) },
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'השמירה נכשלה');
    }
  }

  async function runQuote(event: FormEvent) {
    event.preventDefault();
    if (quoting) return;
    setQuoting(true);
    setError(null);
    try {
      if (!/^\d+$/.test(shekels)) {
        setError('הסכום צריך להיות מספר שלם של שקלים');
        toast.custom(() => <p className="toast toast-error" role="alert">הסכום צריך להיות מספר שלם של שקלים</p>, { id: 'err-quote-amount' });
        return;
      }
      const agorot = (BigInt(shekels) * BigInt(100)).toString();
      const result = await api<{ quote: QuoteResult }>('/api/settings/quote', {
        method: 'POST',
        body: JSON.stringify({
          productId,
          variantId: variantId || null,
          institutionId,
          kind,
          dealDate,
          baseAgorot: agorot,
        }),
      });
      setQuoteLines(result.quote.lines.map((line) => line.text));
    } catch (caught) {
      const message = caught instanceof ApiError ? caught.message : 'החישוב נכשל';
      setError(message);
      toast.custom(() => <p className="toast toast-error" role="alert">{message}</p>, { id: `err-${message}` });
    } finally {
      setQuoting(false);
    }
  }

  const openDecisions =
    detail?.decisions.filter((decision) => {
      if (decision.status !== 'open') return false;
      if (!detail.clawbackEnabled && decision.key === 'clawback_base') return false;
      return true;
    }) ?? [];
  const decided = detail?.decisions.filter((decision) => decision.status === 'decided') ?? [];
  const risks = products.find((product) => product.nameHe === 'סיכונים');
  const hachshara = detail?.rates.find((rate) => rate.pendingConfirmation);

  return (
    <section className="settings-screen">
      <header className="page-head">
        <h1 className="page-title">{labels.settingsTitle}</h1>
      </header>
      {loading ? <LoadingIndicator /> : null}
      {error ? <p className="error">{error}</p> : null}
      <div className="tabs settings-tabs" role="group" aria-label="חלקי ההגדרות">
        {(
          [
            ['decisions', 'החלטות'],
            ['catalog', labels.catalog],
            ['rates', labels.rates],
            ['quote', 'חישוב'],
            ['versions', 'גרסאות'],
            ['feedback', labels.feedback.title],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className={tab === id ? 'active' : undefined} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'decisions' && openDecisions.length > 0 ? (
        <article className="card">
          <h2>{labels.openQuestions}</h2>
          <ul>
            {openDecisions.map((decision) => (
              <li key={decision.key}>
                {decision.label}: {decision.valueLabel ?? decision.statusLabel}
                {decision.key === 'clawback_base' && detail?.clawbackEnabled ? (
                  <ClawbackBaseEditor
                    value={decision.value === 'agent_net' ? 'agent_net' : 'gross_incl_vat'}
                    onSave={async (value) => {
                      await saveSettings.mutateAsync({
                        path: `/api/settings/versions/${detail.version.id}/decisions`,
                        init: { method: 'PUT', body: JSON.stringify({ key: 'clawback_base', status: 'open', value }) },
                      });
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </article>
      ) : null}

      {tab === 'decisions' ? (
      <article className="card">
        <h2>{labels.decided}</h2>
        <p>
          {labels.splitAllProducts}
          <HelpTip text={labels.splitHelp} />
          {detail?.split ? ` ${percentPoints(detail.split.rate)}%` : ''}
        </p>
        {detail ? (
          <SplitEditor
            versionId={detail.version.id}
            rate={detail.split?.rate ?? '0.5'}
            onSave={async (decimal) => {
              await saveSettings.mutateAsync({
                path: `/api/settings/versions/${detail.version.id}/splits`,
                init: { method: 'PUT', body: JSON.stringify({ rate: decimal }) },
              });
            }}
          />
        ) : null}
        <p>{labels.trailingVatOnly} <HelpTip text={labels.trailingHelp} /></p>
        <p>{labels.precedenceDecided}</p>
        {decided.map((decision) => (
          <p key={decision.key}>
            {decision.label}: {decision.valueLabel ?? decision.value}
          </p>
        ))}
        <h3>
          {labels.clawbackTiers} <HelpTip text={labels.clawbackHelp} />
        </h3>
        {detail ? (
          <ClawbackTierEditor
            tiers={detail.clawbackTiers ?? []}
            institutions={institutions}
            onSave={async (tiers) => {
              await saveSettings.mutateAsync({
                path: '/api/settings/clawback-tiers',
                init: { method: 'PUT', body: JSON.stringify({ tiers }) },
              });
            }}
          />
        ) : null}
        {hachshara ? (
          <p>
            {hachshara.institutionName} {hachshara.productName}: {showRate('per_million', hachshara.rateValue)}. {labels.pendingConfirmation}
          </p>
        ) : null}
        <p>{labels.sourceReportingOnly}</p>
        {risks ? (
          <p>
            {labels.risksNoRules}. {risks.ruleCount === 0 ? labels.noRule : ''}
          </p>
        ) : null}
      </article>
      ) : null}

      {tab === 'catalog' ? (
      <article className="card">
        <h2>{labels.catalog}</h2>
        <CatalogList title={labels.products} rows={products.filter((product) => product.nameHe !== 'מוצר מנוהל').map((product) => ({ ...product, detail: String(product.ruleCount) }))} pending={saveSettings.isPending} onAdd={(name) => addNamed('/api/settings/products', name)} />
        <CatalogList title={labels.institutions} rows={institutions.map((item) => ({ id: item.id, nameHe: item.nameHe, detail: item.institutionTypeName ?? labels.waiting }))} pending={saveSettings.isPending} onAdd={(name) => addNamed('/api/settings/institutions', name)} />
        <p className="meta">{labels.institutionTypes}: {types.map((type) => type.nameHe).join(', ')}</p>
        <CatalogList title={labels.sources} rows={sources} pending={saveSettings.isPending} onAdd={(name) => addNamed('/api/settings/sources', name)} />
        <CatalogList title={labels.statuses} rows={statuses} pending={saveSettings.isPending} onAdd={(name) => addNamed('/api/settings/statuses', name)} />
        <CatalogList title={labels.dealKinds} rows={dealKinds.map((item) => ({ ...item, detail: item.countsAsRaise ? 'נחשב לגיוס' : 'לא נחשב לגיוס' }))} pending={saveSettings.isPending} onAdd={(name) => addNamed('/api/settings/deal-kinds', name)} />
        <CatalogList title={labels.investmentTrack} rows={tracks.map((item) => ({ id: item.id, nameHe: item.nameHe }))} pending={saveSettings.isPending} onAdd={(name) => addNamed('/api/settings/investment-tracks', name)} />
        <TaskKindEditor kinds={taskKinds} />
      </article>
      ) : null}

      {tab === 'rates' ? (
      <article className="card">
        <h2>{labels.rates} <HelpTip text={labels.companyRateHelp} /></h2>
        {detail && !detail.rates.some((rate) => rate.productName === 'מוצר מובנה' && rate.kind === 'scope') ? (
          <p>
            {labels.structuredScopeNote} <HelpTip text={labels.structuredIssuanceHelp} />
          </p>
        ) : null}
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{labels.products}</th>
                <th>סוג עמלה</th>
                <th>{labels.institutions}</th>
                <th>{labels.rates}</th>
              </tr>
            </thead>
            <tbody>
              {detail?.rates.filter((rate) => !(rate.productName === 'מוצר מובנה' && rate.kind === 'trailing')).map((rate) => (
                <tr key={rate.id}>
                  <td data-label={labels.products}>
                    {rate.productName}
                    {rate.variantName ? ` · ${rate.variantName}` : ''}
                  </td>
                  <td data-label="סוג עמלה">{rate.kindLabel}</td>
                  <td data-label={labels.institutions}>{rate.institutionName ?? rate.institutionTypeName ?? 'כללי'}</td>
                  <td data-label={labels.rates}>
                    {rate.productName === 'מוצר מובנה' && rate.kind === 'scope' ? (
                      <p>
                        {labels.structuredScopeNote} <HelpTip text={labels.structuredIssuanceHelp} />
                      </p>
                    ) : (
                    <RateEditor
                      rate={rate}
                      vatRate={detail.version.vatRate}
                      hqRate={detail.version.hqOverheadRate}
                      partnerSplitRate={detail.version.partnerSplitRate}
                      period={rateViews[rateViewKey(rate)]?.period ?? 'monthly'}
                      basis={rateViews[rateViewKey(rate)]?.basis ?? 'net'}
                      notice={rateViews[rateViewKey(rate)]?.notice ?? null}
                      onView={(next) => setRateViews((current) => ({ ...current, [rateViewKey(rate)]: { period: next.period, basis: next.basis, notice: next.notice } }))}
                      onSave={async (next) => {
                        await saveSettings.mutateAsync({
                          path: '/api/settings/rates',
                          init: { method: 'PUT', body: JSON.stringify(next) },
                        });
                      }}
                      onDelete={async () => {
                        await saveSettings.mutateAsync({
                          path: `/api/settings/rates/${rate.id}`,
                          init: { method: 'DELETE' },
                        });
                      }}
                    />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {detail ? (
          <AddRate
            vatRate={detail.version.vatRate}
            hqRate={detail.version.hqOverheadRate}
            partnerSplitRate={detail.version.partnerSplitRate}
            products={products}
            variants={variants}
            institutions={institutions}
            types={types}
            onSave={async (body) => {
              await saveSettings.mutateAsync({
                path: '/api/settings/rates',
                init: { method: 'PUT', body: JSON.stringify(body) },
              });
            }}
          />
        ) : null}
      </article>
      ) : null}

      {tab === 'quote' ? (
      <article className="card">
        <h2>{labels.quote}</h2>
        <form onSubmit={runQuote} className="form-sheet">
          <div className="form-grid two">
            <div>
              <label htmlFor="quote-product">{labels.products}</label>
              <select id="quote-product" value={productId} onChange={(event) => setProductId(event.target.value)}>
                {products.filter((product) => product.nameHe !== 'מוצר מנוהל').map((product) => (
                  <option key={product.id} value={product.id}>{product.nameHe}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="quote-variant">מסלול</label>
              <select id="quote-variant" value={variantId} onChange={(event) => setVariantId(event.target.value)}>
                <option value="">ללא מסלול</option>
                {variants.filter((variant) => variant.productId === productId).map((variant) => (
                  <option key={variant.id} value={variant.id}>{variant.nameHe}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="quote-institution">{labels.institutions}</label>
              <select id="quote-institution" value={institutionId} onChange={(event) => setInstitutionId(event.target.value)}>
                {institutions.map((institution) => (
                  <option key={institution.id} value={institution.id}>{institution.nameHe}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="quote-kind">סוג עמלה</label>
              <select id="quote-kind" value={kind} onChange={(event) => setKind(event.target.value as CommissionKind)}>
                {kinds.map((item) => (
                  <option key={item} value={item}>{labels.kind[item]}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="quote-date">תאריך</label>
              <DateField id="quote-date" value={dealDate} onChange={setDealDate} ariaLabel="תאריך" />
            </div>
            <div>
              <label htmlFor="quote-amount">סכום בשקלים</label>
              <input id="quote-amount" value={shekels} onChange={(event) => setShekels(event.target.value)} inputMode="numeric" />
            </div>
          </div>
          <PendingButton className="btn btn-primary" type="submit" pending={quoting} pendingLabel="מחשב...">{labels.howCalculated}</PendingButton>
        </form>
        {quoteLines.length > 0 ? (
          <div className="preview">
            {quoteLines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        ) : null}
      </article>
      ) : null}

      {tab === 'feedback' ? <FeedbackNotes /> : null}

      {tab === 'versions' ? (
      <article className="card">
        <h2>{labels.versions}</h2>
        <ul className="version-pills">
          {versions.map((version) => (
            <li key={version.id}>
              <button
                className={`btn btn-ghost version-pill${(pickedVersionId ?? openVersionId) === version.id ? ' active' : ''}`}
                type="button"
                aria-pressed={(pickedVersionId ?? openVersionId) === version.id}
                onClick={() => setPickedVersionId(version.id)}
              >
                {formatDate(version.validFrom)}
                {version.validTo ? ` – ${formatDate(version.validTo)}` : ` · ${labels.openVersion}`}
              </button>
            </li>
          ))}
        </ul>
      </article>
      ) : null}
    </section>
  );
}

function ClawbackBaseEditor({ value, onSave }: { value: 'gross_incl_vat' | 'agent_net'; onSave: (value: 'gross_incl_vat' | 'agent_net') => Promise<void> }) {
  const [current, setCurrent] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const gate = useFormPending();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void gate.run(() => onSave(current).catch((caught: Error) => setError(caught.message)));
      }}
    >
      <label htmlFor="clawback-base">{labels.decision.clawback_base}</label>
      <select id="clawback-base" value={current} onChange={(event) => setCurrent(event.target.value as 'gross_incl_vat' | 'agent_net')}>
        <option value="gross_incl_vat">{labels.clawbackBase.gross_incl_vat}</option>
        <option value="agent_net">{labels.clawbackBase.agent_net}</option>
      </select>
      <PendingButton className="btn btn-ghost" type="submit" pending={gate.pending}>{labels.save}</PendingButton>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}

function TaskKindEditor({ kinds }: { kinds: TaskKind[] }) {
  const [name, setName] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const saveSettings = useAppMutation('saveSettings', (input: { path: string; init: RequestInit }) => api(input.path, input.init));

  async function add(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) return;
    setError(null);
    try {
      await saveSettings.mutateAsync({
        path: '/api/settings/task-kinds',
        init: { method: 'POST', body: JSON.stringify({ nameHe: name.trim() }) },
      });
      setName('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הוספת סוג המשימה נכשלה');
    }
  }

  async function save(kind: TaskKind, active: boolean) {
    const nameHe = (drafts[kind.id] ?? kind.nameHe).trim();
    if (nameHe.length < 2) return;
    setError(null);
    try {
      await saveSettings.mutateAsync({
        path: `/api/settings/task-kinds/${kind.id}`,
        init: { method: 'PATCH', body: JSON.stringify({ nameHe, active }) },
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון סוג המשימה נכשל');
    }
  }

  return (
    <div>
      <h3>{labels.taskKinds}</h3>
      <ul className="task-kind-list">
        {kinds.map((kind) => (
          <li key={kind.id} className="task-kind-row">
            <input
              aria-label={kind.nameHe}
              value={drafts[kind.id] ?? kind.nameHe}
              onChange={(event) => setDrafts((current) => ({ ...current, [kind.id]: event.target.value }))}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={kind.active}
                onChange={(event) => void save({ ...kind, nameHe: drafts[kind.id] ?? kind.nameHe }, event.target.checked)}
              />
              {labels.tasks.active}
            </label>
            <PendingButton className="btn btn-secondary" type="button" pending={saveSettings.isPending} onClick={() => void save(kind, kind.active)}>
              {labels.save}
            </PendingButton>
          </li>
        ))}
      </ul>
      <form className="actions" onSubmit={add}>
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label={labels.taskKinds} />
        <PendingButton className="btn btn-secondary" type="submit" pending={saveSettings.isPending}>{labels.add}</PendingButton>
      </form>
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}

function CatalogList({
  title,
  rows,
  pending = false,
  onAdd,
}: {
  title: string;
  rows: Array<{ id: string; nameHe: string; detail?: string }>;
  pending?: boolean;
  onAdd: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  return (
    <div>
      <h3>{title}</h3>
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            {row.nameHe}
            {row.detail ? ` · ${row.detail}` : ''}
          </li>
        ))}
      </ul>
      <form
        className="actions"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim().length < 2) return;
          void onAdd(name.trim()).then(() => setName(''));
        }}
      >
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label={title} />
        <PendingButton className="btn btn-secondary" type="submit" pending={pending}>{labels.add}</PendingButton>
      </form>
    </div>
  );
}

function SplitEditor({ rate, onSave }: { versionId: string; rate: string; onSave: (decimal: string) => Promise<void> }) {
  const [value, setValue] = useState(percentPoints(rate));
  const [error, setError] = useState<string | null>(null);
  const gate = useFormPending();
  return (
    <form
      className="actions"
      onSubmit={(event) => {
        event.preventDefault();
        void gate.run(async () => {
          try {
            await onSave(percentPointsToDecimal(value));
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'האחוז לא תקין');
          }
        });
      }}
    >
      <label htmlFor="split-rate">חלק היועץ באחוזים</label>
      <input id="split-rate" value={value} onChange={(event) => setValue(event.target.value)} inputMode="decimal" />
      <PendingButton className="btn btn-secondary" type="submit" pending={gate.pending}>{labels.save}</PendingButton>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}

function ClawbackTierEditor({
  tiers,
  institutions,
  onSave,
}: {
  tiers: ClawbackTier[];
  institutions: Institution[];
  onSave: (tiers: Array<{ fromMonth: number; toMonth: number | null; percent: string; productScope: string; institutionId: string | null }>) => Promise<void>;
}) {
  const scopes = ['pension', 'provident', 'study_fund', 'investment_provident', 'savings'] as const;
  const [rows, setRows] = useState(() =>
    scopes.flatMap((scope) => {
      const stored = tiers.filter((tier) => tier.productScope === scope && tier.institutionId == null);
      const first = stored.find((tier) => tier.fromMonth === 0) ?? stored[0];
      const second = stored.find((tier) => tier.fromMonth === 12);
      return [
        { productScope: scope, fromMonth: 0, toMonth: 12, percent: first ? percentPoints(first.percent) : '100', institutionId: '' },
        { productScope: scope, fromMonth: 12, toMonth: 24, percent: second ? percentPoints(second.percent) : '50', institutionId: '' },
      ];
    }),
  );
  const [institutionId, setInstitutionId] = useState('');
  const [overrideEarly, setOverrideEarly] = useState('');
  const [overrideLate, setOverrideLate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const gate = useFormPending();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void gate.run(async () => {
        try {
          const general = rows
            .filter((row) => row.percent.trim() !== '' && row.percent.trim() !== '0')
            .map((row) => ({
              fromMonth: row.fromMonth,
              toMonth: row.toMonth,
              percent: percentPointsToDecimal(row.percent),
              productScope: row.productScope,
              institutionId: null,
            }));
          const overrides =
            institutionId && (overrideEarly.trim() || overrideLate.trim())
              ? scopes.flatMap((scope) =>
                  [
                    overrideEarly.trim()
                      ? { fromMonth: 0, toMonth: 12, percent: percentPointsToDecimal(overrideEarly), productScope: scope, institutionId }
                      : null,
                    overrideLate.trim()
                      ? { fromMonth: 12, toMonth: 24, percent: percentPointsToDecimal(overrideLate), productScope: scope, institutionId }
                      : null,
                  ].filter((row): row is NonNullable<typeof row> => row != null),
                )
              : [];
          await onSave([...general, ...overrides]);
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : 'המדרגה לא תקינה');
        }
        });
      }}
    >
      {scopes.map((scope) => (
        <div key={scope}>
          <h3>{labels.clawbackScope[scope]}</h3>
          {rows
            .filter((row) => row.productScope === scope)
            .map((row) => (
              <div className="actions" key={`${scope}-${row.fromMonth}`}>
                <span>{row.fromMonth}–{row.toMonth} חודשים</span>
                <input
                  aria-label={`${labels.clawbackScope[scope]} ${row.fromMonth}`}
                  value={row.percent}
                  inputMode="decimal"
                  onChange={(event) =>
                    setRows((current) =>
                      current.map((item) =>
                        item.productScope === scope && item.fromMonth === row.fromMonth ? { ...item, percent: event.target.value } : item,
                      ),
                    )
                  }
                />
                <span>%</span>
              </div>
            ))}
        </div>
      ))}
      <label htmlFor="clawback-institution">דריסה לבית השקעות</label>
      <select id="clawback-institution" value={institutionId} onChange={(event) => setInstitutionId(event.target.value)}>
        <option value="">כל המוסדות</option>
        {institutions.map((institution) => (
          <option key={institution.id} value={institution.id}>{institution.nameHe}</option>
        ))}
      </select>
      <div className="actions">
        <input aria-label="אחוז דריסה 0 עד 12" value={overrideEarly} onChange={(event) => setOverrideEarly(event.target.value)} placeholder="0–12" inputMode="decimal" />
        <input aria-label="אחוז דריסה 12 עד 24" value={overrideLate} onChange={(event) => setOverrideLate(event.target.value)} placeholder="12–24" inputMode="decimal" />
      </div>
      <PendingButton className="btn btn-secondary" type="submit" pending={gate.pending}>{labels.save}</PendingButton>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}

function RateEditor({
  rate,
  vatRate,
  hqRate,
  partnerSplitRate,
  period,
  basis,
  notice,
  onView,
  onSave,
  onDelete,
}: {
  rate: RateRow;
  vatRate: string;
  hqRate: string;
  partnerSplitRate: string;
  period: RatePeriod;
  basis: RateBasis;
  notice: string | null;
  onView: (next: { period: RatePeriod; basis: RateBasis; notice: string | null }) => void;
  onSave: (body: object) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const trailing = rate.kind === 'trailing';
  const splitRate = trailingSplitRate(rate, partnerSplitRate);
  const [rateType, setRateType] = useState(rate.rateType);
  const [typed, setTyped] = useState(false);
  const [value, setValue] = useState(
    trailing && rate.rateType === 'percent' && rate.rateValue
      ? pointsFor(rate.rateValue, period, basis, vatRate, hqRate, splitRate)
      : rate.rateType === 'percent'
        ? percentPoints(rate.rateValue)
        : (rate.rateValue ?? ''),
  );
  const [cap, setCap] = useState(rate.capShekels ?? '');
  const [base, setBase] = useState(rate.calculationBase ?? '');
  const [frequency, setFrequency] = useState(rate.paymentFrequency);
  const [error, setError] = useState<string | null>(null);
  const [highRateWarn, setHighRateWarn] = useState<{ canonical: string; preview: string } | null>(null);
  const gate = useFormPending();
  useEffect(() => {
    if (typed || !trailing || rateType !== 'percent' || !rate.rateValue) return;
    setValue(pointsFor(rate.rateValue, period, basis, vatRate, hqRate, splitRate));
  }, [typed, trailing, rateType, rate.rateValue, period, basis, vatRate, hqRate, splitRate]);

  function canonicalForSave(): string | null {
    if (trailing && rateType === 'percent') {
      return typed || !rate.rateValue
        ? toCanonicalAnnualGross({ percentPoints: value, period, basis, vatRate, hqRate, partnerSplitRate: splitRate })
        : rate.rateValue;
    }
    return rateInputToStored(rateType, value);
  }

  function previewLine(): string | null {
    if (!(trailing && rateType === 'percent')) return null;
    try {
      const canonical = canonicalForSave();
      if (typeof canonical !== 'string' || canonical === '') return null;
      return trailingSavePreviewLine({ canonical, vatRate, hqRate, partnerSplitRate: splitRate });
    } catch {
      return null;
    }
  }

  async function persist(canonical: string | null) {
    await onSave({
      ruleId: rate.id,
      productId: rate.productId,
      variantId: rate.variantId,
      institutionTypeId: rate.institutionTypeId,
      institutionId: rate.institutionId,
      kind: rate.kind,
      rateType,
      rateValue: canonical,
      capShekels: cap.trim() === '' ? null : cap.replace(/,/g, ''),
      calculationBase: base || null,
      paymentFrequency: frequency,
      requiresManualAmount: rate.requiresManualAmount,
    });
    setTyped(false);
    setHighRateWarn(null);
    if (trailing && rateType === 'percent' && typeof canonical === 'string') {
      const shown = pointsFor(canonical, period, basis, vatRate, hqRate, splitRate);
      const monthlyNet = pointsFor(canonical, 'monthly', 'net', vatRate, hqRate, splitRate);
      const periodLabel = period === 'annual' ? 'שנתי' : 'חודשי';
      const basisLabel = basis === 'gross' ? 'ברוטו' : 'נטו';
      onView({ period, basis, notice: `נשמר: ${shown}% ${periodLabel} ${basisLabel} (= ${monthlyNet}% חודשי נטו)` });
      setValue(shown);
    }
  }

  const savePreview = previewLine();

  return (
    <form
      className="actions rate-entry rate-card"
      onSubmit={(event) => {
        event.preventDefault();
        void gate.run(async () => {
        try {
          const canonical = canonicalForSave();
          if (trailing && rateType === 'percent' && typeof canonical === 'string' && trailingAnnualGrossExceedsWarn(canonical)) {
            setHighRateWarn({
              canonical,
              preview: trailingSavePreviewLine({ canonical, vatRate, hqRate, partnerSplitRate: splitRate }),
            });
            return;
          }
          await persist(canonical);
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : 'התעריף לא תקין');
        }
        });
      }}
    >
      <span>{trailing && rateType === 'percent' ? `${value}%` : showRate(rate.rateType, rate.rateValue)}</span>
      <div className="rate-value-cluster">
        <div className="rate-value-input">
          <input
            aria-label={rate.institutionName ?? rate.productName}
            value={value}
            onChange={(event) => {
              setTyped(true);
              setValue(event.target.value);
            }}
          />
          {rateType === 'percent' ? <span className="muted">%</span> : null}
        </div>
        {trailing && rateType === 'percent' ? (
          <>
            <div className="rate-unit-block">
              <p className="field-label" id={`rate-period-${rate.id}`}>{labels.ratePeriod}</p>
              <div className="segmented seg rate-unit rate-unit-prominent" role="group" aria-labelledby={`rate-period-${rate.id}`} aria-label={labels.ratePeriod}>
                <button
                  type="button"
                  className={period === 'monthly' ? 'active' : undefined}
                  aria-pressed={period === 'monthly'}
                  onClick={() => onView({ period: 'monthly', basis, notice: null })}
                >
                  {labels.periodMonthly}
                </button>
                <button
                  type="button"
                  className={period === 'annual' ? 'active' : undefined}
                  aria-pressed={period === 'annual'}
                  onClick={() => onView({ period: 'annual', basis, notice: null })}
                >
                  {labels.periodAnnual}
                </button>
              </div>
            </div>
            <div className="rate-unit-block">
              <p className="field-label" id={`rate-basis-${rate.id}`}>{labels.rateBasis}</p>
              <div className="segmented seg rate-unit rate-unit-prominent" role="group" aria-labelledby={`rate-basis-${rate.id}`} aria-label={labels.rateBasis}>
                <button
                  type="button"
                  className={basis === 'net' ? 'active' : undefined}
                  aria-pressed={basis === 'net'}
                  onClick={() => onView({ period, basis: 'net', notice: null })}
                >
                  נטו
                </button>
                <button
                  type="button"
                  className={basis === 'gross' ? 'active' : undefined}
                  aria-pressed={basis === 'gross'}
                  onClick={() => onView({ period, basis: 'gross', notice: null })}
                >
                  {labels.basisGross}
                </button>
              </div>
            </div>
            <HelpTip text={labels.trailingEntryHelp} />
          </>
        ) : null}
      </div>
      {savePreview ? <p className="rate-save-preview" data-testid="rate-save-preview">{savePreview}</p> : null}
      {trailing && rate.productName === 'ניהול תיקים' ? <p className="meta">{labels.trailingPortfolioGrossNote}</p> : null}
      <select aria-label="סוג תעריף" value={rateType} onChange={(event) => setRateType(event.target.value as RateRow['rateType'])}>
        <option value="per_million">₪ למיליון</option>
        <option value="percent">אחוז</option>
        <option value="fixed">₪ קבוע</option>
        <option value="none">ללא תעריף</option>
      </select>
      <input aria-label="תקרה" value={cap} onChange={(event) => setCap(event.target.value)} placeholder="תקרה" />
      <select aria-label="בסיס" value={base} onChange={(event) => setBase(event.target.value)}>
        <option value="">ללא בסיס</option>
        <option value="aum">יתרה</option>
        <option value="annual_deposits">הפקדות שנתיות</option>
        <option value="deposit">{labels.depositPercent}</option>
        <option value="premium">פרמיה</option>
      </select>
      <select aria-label="תדירות" value={frequency} onChange={(event) => setFrequency(event.target.value as RateRow['paymentFrequency'])}>
        <option value="one_time">חד-פעמי</option>
        <option value="annual">שנתי</option>
        <option value="monthly">חודשי</option>
      </select>
      <PendingButton className="btn btn-secondary" type="submit" pending={gate.pending}>{labels.save}</PendingButton>
      <PendingButton className="btn btn-ghost" type="button" pending={gate.pending} onClick={() => void gate.run(() => onDelete().catch((caught: Error) => setError(caught.message)))}>מחיקה</PendingButton>
      {rate.pendingConfirmation ? <span>{labels.pendingConfirmation}</span> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {highRateWarn ? (
        <Dialog.Root open onOpenChange={(open) => { if (!open) setHighRateWarn(null); }}>
          <Dialog.Portal>
            <Dialog.Overlay className="overlay" />
            <Dialog.Content className="rate-warn-dialog" aria-modal="true" aria-describedby={`rate-warn-preview-${rate.id}`}>
              <Dialog.Title>{labels.trailingHighRateWarning}</Dialog.Title>
              <p id={`rate-warn-preview-${rate.id}`}>{highRateWarn.preview}</p>
              <div className="actions">
                <button className="btn btn-ghost" type="button" onClick={() => setHighRateWarn(null)}>
                  {labels.trailingHighRateCancel}
                </button>
                <PendingButton
                  className="btn btn-primary"
                  type="button"
                  pending={gate.pending}
                  onClick={() => {
                    void gate.run(async () => {
                      try {
                        await persist(highRateWarn.canonical);
                      } catch (caught) {
                        setError(caught instanceof Error ? caught.message : 'התעריף לא תקין');
                      }
                    });
                  }}
                >
                  {labels.trailingHighRateConfirm}
                </PendingButton>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      ) : null}
    </form>
  );
}

function AddRate({
  vatRate,
  hqRate,
  partnerSplitRate,
  products,
  variants,
  institutions,
  types,
  onSave,
}: {
  vatRate: string;
  hqRate: string;
  partnerSplitRate: string;
  products: Product[];
  variants: Variant[];
  institutions: Institution[];
  types: InstitutionType[];
  onSave: (body: object) => Promise<void>;
}) {
  const [productId, setProductId] = useState(products[0]?.id ?? '');
  const [variantId, setVariantId] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [typeId, setTypeId] = useState('');
  const [kind, setKind] = useState<CommissionKind>('scope');
  const [rateType, setRateType] = useState<RateRow['rateType']>('per_million');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const gate = useFormPending();
  return (
    <form
      className="form-sheet"
      onSubmit={(event) => {
        event.preventDefault();
        if (!productId) return;
        void gate.run(async () => {
        try {
          await onSave({
            productId,
            variantId: variantId || null,
            institutionTypeId: typeId || null,
            institutionId: institutionId || null,
            kind,
            rateType,
            rateValue:
              kind === 'trailing' && rateType === 'percent'
                ? toCanonicalAnnualGross({
                    percentPoints: value,
                    period: 'monthly',
                    basis: 'net',
                    vatRate,
                    hqRate,
                    partnerSplitRate: products.find((product) => product.id === productId)?.nameHe === 'ניהול תיקים' ? partnerSplitRate : null,
                  })
                : rateInputToStored(rateType, value),
            paymentFrequency: kind === 'trailing' ? 'monthly' : 'one_time',
            calculationBase: kind === 'ongoing_deposits' ? 'annual_deposits' : 'aum',
          });
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : 'התעריף לא תקין');
        }
        });
      }}
    >
      <h3>תעריף חדש</h3>
      <div className="form-grid two">
        <div>
          <label htmlFor="new-rate-product">{labels.products}</label>
          <select id="new-rate-product" value={productId} onChange={(event) => setProductId(event.target.value)}>
            {products.filter((product) => product.nameHe !== 'מוצר מנוהל').map((product) => <option key={product.id} value={product.id}>{product.nameHe}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="new-rate-variant">מסלול</label>
          <select id="new-rate-variant" value={variantId} onChange={(event) => setVariantId(event.target.value)}>
            <option value="">ללא מסלול</option>
            {variants.filter((variant) => variant.productId === productId).map((variant) => (
              <option key={variant.id} value={variant.id}>{variant.nameHe}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="new-rate-type">{labels.institutionTypes}</label>
          <select id="new-rate-type" value={typeId} onChange={(event) => setTypeId(event.target.value)}>
            <option value="">ללא סוג</option>
            {types.map((type) => <option key={type.id} value={type.id}>{type.nameHe}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="new-rate-institution">{labels.institutions}</label>
          <select id="new-rate-institution" value={institutionId} onChange={(event) => setInstitutionId(event.target.value)}>
            <option value="">כללי</option>
            {institutions.map((institution) => <option key={institution.id} value={institution.id}>{institution.nameHe}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="new-rate-kind">סוג עמלה</label>
          <select id="new-rate-kind" value={kind} onChange={(event) => setKind(event.target.value as CommissionKind)}>
            {kinds.map((item) => <option key={item} value={item}>{labels.kind[item]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="new-rate-unit">יחידה</label>
          <select id="new-rate-unit" value={rateType} onChange={(event) => setRateType(event.target.value as RateRow['rateType'])}>
            <option value="per_million">₪ למיליון</option>
            <option value="percent">אחוז</option>
            <option value="fixed">₪ קבוע</option>
          </select>
        </div>
        <div>
          <label htmlFor="new-rate-value">ערך</label>
          <input id="new-rate-value" value={value} onChange={(event) => setValue(event.target.value)} />
        </div>
      </div>
      <PendingButton className="btn btn-primary" type="submit" pending={gate.pending}>{labels.add}</PendingButton>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}
