'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { labels, type CommissionKind } from '../../../shared/labels';
import { DateField } from '../../components/DateField';
import { FeedbackNotes } from '../../components/FeedbackNotes';
import { Shell } from '../../components/Shell';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';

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
  productName: string;
  variantName: string | null;
  institutionTypeName: string | null;
  institutionName: string | null;
  kindLabel: string;
  rateValue: string | null;
  pendingConfirmation: boolean;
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
  clawback: { withinMonths: number; percent: string } | null;
  decisions: DecisionRow[];
}

interface QuoteResult {
  lines: Array<{ text: string }>;
  noRule: boolean;
}

const kinds: CommissionKind[] = ['scope', 'ongoing_deposits', 'trailing'];

export default function SettingsPage() {
  return <Shell>{() => <SettingsBody />}</Shell>;
}

function SettingsBody() {
  const [products, setProducts] = useState<Product[]>([]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [types, setTypes] = useState<InstitutionType[]>([]);
  const [sources, setSources] = useState<Named[]>([]);
  const [statuses, setStatuses] = useState<Named[]>([]);
  const [dealKinds, setDealKinds] = useState<Named[]>([]);
  const [taskKinds, setTaskKinds] = useState<TaskKind[]>([]);
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [detail, setDetail] = useState<VersionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quoteLines, setQuoteLines] = useState<string[]>([]);
  const [productId, setProductId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [institutionId, setInstitutionId] = useState('');
  const [kind, setKind] = useState<CommissionKind>('scope');
  const [dealDate, setDealDate] = useState('2024-06-01');
  const [shekels, setShekels] = useState('1000000');
  const [tab, setTab] = useState<'decisions' | 'catalog' | 'rates' | 'quote' | 'versions' | 'feedback'>('decisions');

  async function load() {
    const [productPayload, institutionPayload, sourcePayload, statusPayload, kindPayload, taskPayload, versionPayload] = await Promise.all([
      api<{ products: Product[]; variants: Variant[] }>('/api/settings/products'),
      api<{ institutions: Institution[]; institutionTypes: InstitutionType[] }>('/api/settings/institutions'),
      api<{ sources: Named[] }>('/api/settings/sources'),
      api<{ statuses: Named[] }>('/api/settings/statuses'),
      api<{ dealKinds: Named[] }>('/api/settings/deal-kinds'),
      api<{ taskKinds: TaskKind[] }>('/api/settings/task-kinds'),
      api<{ versions: VersionSummary[] }>('/api/settings/versions'),
    ]);
    setProducts(productPayload.products);
    setVariants(productPayload.variants);
    setInstitutions(institutionPayload.institutions);
    setTypes(institutionPayload.institutionTypes);
    setSources(sourcePayload.sources);
    setStatuses(statusPayload.statuses);
    setDealKinds(kindPayload.dealKinds);
    setTaskKinds(taskPayload.taskKinds);
    setVersions(versionPayload.versions);
    const open = versionPayload.versions.find((version) => version.validTo == null) ?? versionPayload.versions[0];
    if (open) {
      setDetail(await api<VersionDetail>(`/api/settings/versions/${open.id}`));
    }
    setProductId((current) => current || productPayload.products[0]?.id || '');
    setInstitutionId((current) => current || institutionPayload.institutions[0]?.id || '');
  }

  useEffect(() => {
    load().catch((caught: Error) => setError(caught.message));
  }, []);

  async function addNamed(path: string, nameHe: string) {
    setError(null);
    try {
      await api(path, { method: 'POST', body: JSON.stringify({ nameHe, institutionTypeId: null, countsAsRaise: true }) });
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'השמירה נכשלה');
    }
  }

  async function saveRate(rate: RateRow, rateValue: string) {
    if (!detail) return;
    setError(null);
    try {
      const next = await api<VersionDetail>(`/api/settings/versions/${detail.version.id}/rates`, {
        method: 'PUT',
        body: JSON.stringify({ ruleId: rate.id, rateValue }),
      });
      setDetail(next);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון התעריף נכשל');
    }
  }

  async function runQuote(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      if (!/^\d+$/.test(shekels)) {
        setError('הסכום צריך להיות מספר שלם של שקלים');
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
      setError(caught instanceof ApiError ? caught.message : 'החישוב נכשל');
    }
  }

  const openDecisions =
    detail?.decisions.filter((decision) => {
      if (decision.status !== 'open') return false;
      if (decision.key === 'success_fee_base') return false;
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
      {error ? <p className="error">{error}</p> : null}
      <div className="tabs" role="group" aria-label="חלקי ההגדרות">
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
                      const next = await api<VersionDetail>(`/api/settings/versions/${detail.version.id}/decisions`, {
                        method: 'PUT',
                        body: JSON.stringify({ key: 'clawback_base', status: 'open', value }),
                      });
                      setDetail(next);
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
        <p>{labels.splitAllProducts}{detail?.split ? ` ${detail.split.rate}` : ''}</p>
        <p>{labels.trailingVatOnly}</p>
        <p>{labels.precedenceDecided}</p>
        {decided.map((decision) => (
          <p key={decision.key}>
            {decision.label}: {decision.valueLabel ?? decision.value}
          </p>
        ))}
        {detail?.clawbackEnabled ? (
          <p>
            {labels.clawback}: {detail.clawback ? `${detail.clawback.withinMonths} חודשים, ${detail.clawback.percent}` : '—'}
          </p>
        ) : null}
        {hachshara ? (
          <p>
            {hachshara.institutionName} {hachshara.productName}: {hachshara.rateValue} {labels.perMillion}. {labels.pendingConfirmation}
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
        <CatalogList title={labels.products} rows={products.map((product) => ({ ...product, detail: String(product.ruleCount) }))} onAdd={(name) => addNamed('/api/settings/products', name)} />
        <CatalogList title={labels.institutions} rows={institutions.map((item) => ({ id: item.id, nameHe: item.nameHe, detail: item.institutionTypeName ?? labels.waiting }))} onAdd={(name) => addNamed('/api/settings/institutions', name)} />
        <p className="meta">{labels.institutionTypes}: {types.map((type) => type.nameHe).join(', ')}</p>
        <CatalogList title={labels.sources} rows={sources} onAdd={(name) => addNamed('/api/settings/sources', name)} />
        <CatalogList title={labels.statuses} rows={statuses} onAdd={(name) => addNamed('/api/settings/statuses', name)} />
        <CatalogList title={labels.dealKinds} rows={dealKinds.map((item) => ({ ...item, detail: item.countsAsRaise ? 'נחשב לגיוס' : 'לא נחשב לגיוס' }))} onAdd={(name) => addNamed('/api/settings/deal-kinds', name)} />
        <TaskKindEditor
          kinds={taskKinds}
          onSaved={(next) => setTaskKinds(next)}
        />
      </article>
      ) : null}

      {tab === 'rates' ? (
      <article className="card">
        <h2>{labels.rates}</h2>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>{labels.products}</th>
                <th>{labels.kind.scope}</th>
                <th>{labels.institutions}</th>
                <th>{labels.rates}</th>
              </tr>
            </thead>
            <tbody>
              {detail?.rates.map((rate) => (
                <tr key={rate.id}>
                  <td data-label={labels.products}>
                    {rate.productName}
                    {rate.variantName ? ` · ${rate.variantName}` : ''}
                  </td>
                  <td data-label={labels.kind.scope}>{rate.kindLabel}</td>
                  <td data-label={labels.institutions}>{rate.institutionName ?? rate.institutionTypeName ?? 'כללי'}</td>
                  <td data-label={labels.rates}>
                    {rate.institutionId && rate.rateValue ? (
                      <RateEditor rate={rate} onSave={saveRate} />
                    ) : (
                      <span>
                        {rate.rateValue ?? '—'}
                        {rate.pendingConfirmation ? ` · ${labels.pendingConfirmation}` : ''}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
                {products.map((product) => (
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
          <button className="btn btn-primary" type="submit">{labels.howCalculated}</button>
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
        <ul>
          {versions.map((version) => (
            <li key={version.id}>
              <button className="btn btn-ghost" type="button" onClick={() => api<VersionDetail>(`/api/settings/versions/${version.id}`).then(setDetail)}>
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
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(current).catch((caught: Error) => setError(caught.message));
      }}
    >
      <label htmlFor="clawback-base">{labels.decision.clawback_base}</label>
      <select id="clawback-base" value={current} onChange={(event) => setCurrent(event.target.value as 'gross_incl_vat' | 'agent_net')}>
        <option value="gross_incl_vat">{labels.clawbackBase.gross_incl_vat}</option>
        <option value="agent_net">{labels.clawbackBase.agent_net}</option>
      </select>
      <button className="btn btn-ghost" type="submit">{labels.save}</button>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}

function TaskKindEditor({ kinds, onSaved }: { kinds: TaskKind[]; onSaved: (kinds: TaskKind[]) => void }) {
  const [name, setName] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function reload() {
    const payload = await api<{ taskKinds: TaskKind[] }>('/api/settings/task-kinds');
    onSaved(payload.taskKinds);
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) return;
    setError(null);
    try {
      await api('/api/settings/task-kinds', { method: 'POST', body: JSON.stringify({ nameHe: name.trim() }) });
      setName('');
      await reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הוספת סוג המשימה נכשלה');
    }
  }

  async function save(kind: TaskKind, active: boolean) {
    const nameHe = (drafts[kind.id] ?? kind.nameHe).trim();
    if (nameHe.length < 2) return;
    setError(null);
    try {
      await api(`/api/settings/task-kinds/${kind.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ nameHe, active }),
      });
      await reload();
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
            <button className="btn btn-secondary" type="button" onClick={() => void save(kind, kind.active)}>
              {labels.save}
            </button>
          </li>
        ))}
      </ul>
      <form className="actions" onSubmit={add}>
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label={labels.taskKinds} />
        <button className="btn btn-secondary" type="submit">{labels.add}</button>
      </form>
      {error ? <p className="error">{error}</p> : null}
    </div>
  );
}

function CatalogList({
  title,
  rows,
  onAdd,
}: {
  title: string;
  rows: Array<{ id: string; nameHe: string; detail?: string }>;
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
        <button className="btn btn-secondary" type="submit">{labels.add}</button>
      </form>
    </div>
  );
}

function RateEditor({ rate, onSave }: { rate: RateRow; onSave: (rate: RateRow, value: string) => Promise<void> }) {
  const [value, setValue] = useState(rate.rateValue ?? '');
  return (
    <form
      className="actions"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(rate, value);
      }}
    >
      <input value={value} onChange={(event) => setValue(event.target.value)} aria-label={rate.institutionName ?? labels.rates} />
      <button className="btn btn-secondary" type="submit">{labels.save}</button>
      {rate.pendingConfirmation ? <span>{labels.pendingConfirmation}</span> : null}
    </form>
  );
}
