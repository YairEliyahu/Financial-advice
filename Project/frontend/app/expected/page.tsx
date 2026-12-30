'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { Pager } from '../../components/Pager';
import { RefetchMark } from '../../components/RefetchMark';
import { TableSkeleton } from '../../components/TableSkeleton';
import { useClientOptions, useDealKinds, useExpectedDeals, useInstitutions, useProducts } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { PAGE_SIZE } from '../../lib/endpoints';
import { labels } from '../../../shared/labels';
import { DateField } from '../../components/DateField';
import { PendingButton } from '../../components/PendingButton';
import { DealKindFields } from '../../components/DealKindFields';
import { DepositKindFields } from '../../components/DepositKindFields';
import { isBankInstitution, issuanceFeeError } from '../deals/product-block';
import { Drawer } from '../../components/Drawer';
import { HelpTip } from '../../components/HelpTip';
import { Shell } from '../../components/Shell';
import { api, ApiError } from '../../lib/api';
import { formatDate, jerusalemToday } from '../../lib/format';
import type { Client } from '../../lib/types';

const text = labels.expectedDeals;

interface Option {
  id: string;
  nameHe: string;
  institutionTypeName?: string | null;
  outsideSystem?: boolean;
}

interface ProductOption {
  id: string;
  nameHe: string;
  active: boolean;
}

interface Estimate {
  ready: boolean;
  warning: string | null;
  scopeLabel: string | null;
  ongoingLabel: string | null;
  commissionLabel: string;
  scopeExplanation: string;
  ongoingExplanation: string | null;
  commissionExplanation: string;
  trailingLabel: string | null;
  trailingExplanation: string | null;
}

interface ExpectedDeal {
  id: string;
  clientId: string;
  clientName: string;
  companyName: string;
  fromCompanyName: string | null;
  productLabel: string;
  depositLabel: string;
  expectedDate: string;
  expectedAmountAgorot: number;
  expectedAmountLabel: string;
  amountExplanation: string;
  status: 'expected' | 'in_progress' | 'executed' | 'cancelled';
  statusLabel: string;
  readOnly: boolean;
  commissionLabel: string;
  commissionExplanation: string;
  scopeLabel: string | null;
  scopeExplanation: string;
  ongoingLabel: string | null;
  ongoingExplanation: string | null;
  warning: string | null;
}

interface Total {
  status: ExpectedDeal['status'];
  label: string;
  count: number;
  amountLabel: string;
  amountExplanation: string;
  commissionLabel: string;
  commissionExplanation: string;
}

const filters: Array<ExpectedDeal['status'] | 'all'> = ['all', 'expected', 'in_progress', 'executed', 'cancelled'];

function shekelsInput(agorot: number): string {
  const whole = Math.trunc(agorot / 100);
  const fraction = String(Math.abs(agorot % 100)).padStart(2, '0');
  return `${whole}.${fraction}`;
}

export default function ExpectedPage() {
  return (
    <Shell>
      {() => <ExpectedBody />}
    </Shell>
  );
}

function ExpectedBody() {
  const search = useSearchParams();
  const requested = search.get('status');
  const initial = filters.find((item) => item === requested) ?? 'all';
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<(typeof filters)[number]>(initial);
  const pipeline = useExpectedDeals({ page, ...(filter === 'all' ? {} : { status: filter }) });
  const deals = (pipeline.data?.deals ?? []) as unknown as ExpectedDeal[];
  const totals = (pipeline.data?.totals ?? []) as unknown as Total[];
  const clients = useClientOptions().data ?? [];
  const companies = (useInstitutions().data?.institutions ?? []) as Option[];
  const products = ((useProducts().data?.products ?? []).filter((product) => product.active)) as ProductOption[];
  const cancelDeal = useAppMutation('cancelExpected', (id: string) => api(`/api/expected-deals/${id}/cancel`, { method: 'POST' }));
  const moveDeal = useAppMutation('saveExpected', (input: { id: string; status: string }) =>
    api(`/api/expected-deals/${input.id}`, { method: 'PATCH', body: JSON.stringify({ status: input.status }) }),
  );
  const [adding, setAdding] = useState(false);
  const [executeId, setExecuteId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [filter]);

  const executing = deals.find((deal) => deal.id === executeId) ?? null;

  async function act(task: () => Promise<unknown>) {
    setError(null);
    try {
      await task();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'השמירה נכשלה');
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <h1 className="page-title">
            {text.title}
            <RefetchMark active={pipeline.isFetching && !pipeline.isPending} />
          </h1>
          <p className="summary">עסקאות שעדיין בדרך, והעמלה המשוערת לפי ההסכם.</p>
        </div>
        <button className="btn btn-primary" type="button" onClick={() => setAdding(true)}>
          {text.add}
        </button>
      </header>
      {error ? <p className="error">{error}</p> : null}
      <div className="tabs" role="group" aria-label="סינון סטטוס">
        {filters.map((item) => (
          <button key={item} type="button" className={filter === item ? 'active' : undefined} onClick={() => setFilter(item)}>
            {item === 'all' ? text.all : text.status[item]}
          </button>
        ))}
      </div>
      <div className="totals-grid">
        {totals.map((total) => (
          <article key={total.status} className="panel">
            <h2>{total.label}</h2>
            <p>
              {text.amountTotal} {total.amountLabel}
              <HelpTip text={total.amountExplanation} />
            </p>
            <p>
              {text.commissionTotal} {total.commissionLabel}
              <HelpTip text={total.commissionExplanation} />
            </p>
          </article>
        ))}
      </div>
      {!pipeline.isPending && deals.length === 0 ? <p className="empty-card">{text.empty}</p> : null}
      <div className="table-scroll card expected-board">
        <table className="data-table">
          <thead>
            <tr>
              <th>לקוח</th>
              <th>{text.date}</th>
              <th>{text.fromCompany}</th>
              <th>{text.targetCompany}</th>
              <th>{text.product}</th>
              <th>{text.deposit}</th>
              <th>{text.amount}</th>
              <th>{text.commission}</th>
              <th>סטטוס</th>
              <th>פעולות</th>
            </tr>
          </thead>
          <tbody>
            {pipeline.isPending ? (
              <tr>
                <td colSpan={6}>
                  <LoadingIndicator />
                  <TableSkeleton rows={4} />
                </td>
              </tr>
            ) : null}
            {deals.map((deal) => (
              <tr key={deal.id}>
                <td data-label="לקוח">{deal.clientName}</td>
                <td className="expected-date" data-label={text.date}>{formatDate(deal.expectedDate)}</td>
                <td data-label={text.fromCompany}>{deal.fromCompanyName ?? text.noFromCompany}</td>
                <td data-label={text.targetCompany}>{deal.companyName}</td>
                <td data-label={text.product}>{deal.productLabel}</td>
                <td data-label={text.deposit}>{deal.depositLabel}</td>
                <td data-label={text.amount}>
                  {deal.expectedAmountLabel}
                  <HelpTip text={deal.amountExplanation} />
                </td>
                <td data-label={text.commission}>
                  {deal.commissionLabel}
                  <HelpTip text={deal.commissionExplanation} />
                  {deal.scopeLabel ? (
                    <span className="meta">
                      {' '}
                      {text.scope} {deal.scopeLabel}
                      <HelpTip text={deal.scopeExplanation} />
                    </span>
                  ) : null}
                  {deal.ongoingLabel ? (
                    <span className="meta">
                      {' '}
                      {text.ongoing} {deal.ongoingLabel}
                      {deal.ongoingExplanation ? <HelpTip text={deal.ongoingExplanation} /> : null}
                    </span>
                  ) : null}
                  {deal.warning ? <span className="error">{deal.warning}</span> : null}
                </td>
                <td data-label="סטטוס">
                  <span className={`chip status-${deal.status}`}>{deal.statusLabel}</span>
                </td>
                <td className="row-actions" data-label="פעולות">
                  {deal.readOnly ? (
                    <span className="muted">{deal.status === 'executed' ? text.readOnly : deal.statusLabel}</span>
                  ) : (
                    <div className="actions">
                      <button className="btn btn-primary" type="button" onClick={() => setExecuteId(deal.id)}>
                        {text.execute}
                      </button>
                      <button className="btn btn-ghost" type="button" onClick={() => setCancelId(deal.id)}>
                        {text.cancelDeal}
                      </button>
                      <PendingButton
                        className="btn btn-ghost"
                        type="button"
                        pending={cancelDeal.isPending || moveDeal.isPending}
                        onClick={() =>
                          void act(() =>
                            moveDeal.mutateAsync({
                              id: deal.id,
                              status: deal.status === 'in_progress' ? 'expected' : 'in_progress',
                            }),
                          )
                        }
                      >
                        {deal.status === 'in_progress' ? text.backToExpected : text.inProgress}
                      </PendingButton>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pageSize={PAGE_SIZE} total={pipeline.data?.total ?? 0} onPage={setPage} />
      {adding ? (
        <AddExpected
          clients={clients}
          companies={companies}
          products={products}
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
          }}
        />
      ) : null}
      {executing ? (
        <ExecuteExpected
          deal={executing}
          onClose={() => setExecuteId(null)}
          onSaved={async () => {
            setExecuteId(null);
          }}
        />
      ) : null}
      {cancelId ? (
        <Drawer title={text.cancelTitle} onClose={() => { if (!cancelDeal.isPending) setCancelId(null); }}>
          <p>{text.cancelConfirm}</p>
          <div className="actions">
            <button className="btn btn-ghost" type="button" disabled={cancelDeal.isPending} onClick={() => setCancelId(null)}>
              {text.keepDeal}
            </button>
            <PendingButton
              className="btn btn-danger"
              type="button"
              pending={cancelDeal.isPending}
              pendingLabel="מבטל..."
              onClick={() =>
                void act(async () => {
                  await cancelDeal.mutateAsync(cancelId);
                  setCancelId(null);
                })
              }
            >
              {text.confirmCancel}
            </PendingButton>
          </div>
        </Drawer>
      ) : null}
    </>
  );
}

function AddExpected({
  clients,
  companies,
  products,
  onClose,
  onSaved,
}: {
  clients: Client[];
  companies: Option[];
  products: ProductOption[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [clientId, setClientId] = useState('');
  const [expectedDate, setExpectedDate] = useState(jerusalemToday());
  const [fromCompanyId, setFromCompanyId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [productId, setProductId] = useState('');
  const [depositKind, setDepositKind] = useState<'one_time' | 'monthly'>('one_time');
  const [amount, setAmount] = useState('');
  const [issuanceFeePct, setIssuanceFeePct] = useState('');
  const [dealKindId, setDealKindId] = useState('');
  const [inheritanceOrigin, setInheritanceOrigin] = useState('');
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const createExpected = useAppMutation(
    'saveExpected',
    (body: object) => api('/api/expected-deals', { method: 'POST', body: JSON.stringify(body) }),
    { clientId },
  );

  const kinds = (useDealKinds().data?.dealKinds ?? []) as Array<{ id: string; nameHe: string }>;
  const structured = products.find((product) => product.id === productId)?.nameHe === 'מוצר מובנה';
  const companyChoices = structured ? companies.filter((company) => isBankInstitution(company)) : companies;

  useEffect(() => {
    if (!structured) return;
    setDepositKind('one_time');
    const current = companies.find((company) => company.id === companyId);
    if (!current || !isBankInstitution(current)) {
      const bank = companies.find((company) => company.nameHe.startsWith('מנוהל בבנק')) ?? companies.find((company) => isBankInstitution(company));
      if (bank) setCompanyId(bank.id);
    }
  }, [structured, companyId, companies]);

  useEffect(() => {
    if (dealKindId) return;
    const fresh = kinds.find((kind) => kind.nameHe === 'כסף חדש')?.id;
    if (fresh) setDealKindId(fresh);
  }, [dealKindId, kinds]);

  useEffect(() => {
    if (!companyId || !productId || !expectedDate || !/^\d+(\.\d{1,2})?$/.test(amount)) {
      setEstimate(null);
      return;
    }
    let cancelled = false;
    api<Estimate>('/api/expected-deals/estimate', {
      method: 'POST',
      body: JSON.stringify({
        companyId,
        productId,
        depositKind,
        amountShekels: amount,
        expectedDate,
        ...(clientId ? { clientId } : {}),
        ...(structured && issuanceFeePct.trim() ? { issuanceFeePct: issuanceFeePct.trim() } : {}),
        ...(dealKindId ? { dealKindId } : {}),
        ...(inheritanceOrigin ? { inheritanceOrigin } : {}),
      }),
    })
      .then((next) => {
        if (!cancelled) setEstimate(next);
      })
      .catch((caught: Error) => {
        if (!cancelled) {
          setEstimate(null);
          setError(caught.message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, productId, depositKind, amount, expectedDate, clientId, structured, issuanceFeePct, dealKindId, inheritanceOrigin]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (structured) {
      const problem = issuanceFeeError(issuanceFeePct);
      if (problem) {
        setError(problem);
        return;
      }
    }
    try {
      await createExpected.mutateAsync({
          clientId,
          companyId,
          fromCompanyId: fromCompanyId || null,
          productId,
          depositKind,
          amountShekels: amount,
          expectedDate,
          ...(structured ? { issuanceFeePct: issuanceFeePct.trim(), depositKind: 'one_time' } : {}),
          ...(dealKindId ? { dealKindId } : {}),
          ...(inheritanceOrigin ? { inheritanceOrigin } : {}),
      });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'השמירה נכשלה');
    }
  }

  return (
    <Drawer title={text.add} onClose={onClose}>
      <form onSubmit={(event) => void submit(event)}>
        <label htmlFor="expected-client">{text.client}</label>
        <select id="expected-client" value={clientId} required onChange={(event) => setClientId(event.target.value)}>
          <option value="">{text.chooseClient}</option>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.fullName}
            </option>
          ))}
        </select>
        <label htmlFor="expected-date">{text.date}</label>
        <DateField id="expected-date" value={expectedDate} required onChange={setExpectedDate} ariaLabel={text.date} />
        <label htmlFor="expected-from">{text.fromCompany}</label>
        <select id="expected-from" value={fromCompanyId} onChange={(event) => setFromCompanyId(event.target.value)}>
          <option value="">{text.noFromCompany}</option>
          {companies.map((company) => (
            <option key={company.id} value={company.id}>
              {company.nameHe}
            </option>
          ))}
        </select>
        <label htmlFor="expected-company">{text.targetCompany}</label>
        <select id="expected-company" value={companyId} required onChange={(event) => setCompanyId(event.target.value)}>
          <option value="">{text.chooseCompany}</option>
          {companyChoices.map((company) => (
            <option key={company.id} value={company.id}>
              {company.nameHe}
            </option>
          ))}
        </select>
        <label htmlFor="expected-product">{text.product}</label>
        <select id="expected-product" value={productId} required onChange={(event) => setProductId(event.target.value)}>
          <option value="">{text.chooseProduct}</option>
          {products.filter((product) => product.nameHe !== 'מוצר מנוהל').map((product) => (
            <option key={product.id} value={product.id}>
              {product.nameHe}
            </option>
          ))}
        </select>
        <DealKindFields
          kinds={kinds}
          dealKindId={dealKindId}
          inheritanceOrigin={inheritanceOrigin}
          onDealKindId={(id) => {
            setDealKindId(id);
            setInheritanceOrigin('');
          }}
          onInheritanceOrigin={setInheritanceOrigin}
          kindId="expected-kind"
          originName="expected-inheritance"
          productNameHe={products.find((product) => product.id === productId)?.nameHe ?? null}
        />
        <DepositKindFields
          allowBoth={false}
          locked={structured}
          kind={structured ? 'one_time' : depositKind}
          onKind={(next) => {
            if (next === 'both') return;
            setDepositKind(next);
          }}
          oneTime={amount}
          monthly={amount}
          onOneTime={setAmount}
          onMonthly={setAmount}
          oneTimeId="expected-amount"
          monthlyId="expected-monthly"
          required
        />
        {structured ? (
          <>
            <label htmlFor="expected-issuance">
              {labels.issuanceFee} <HelpTip text={labels.structuredIssuanceHelp} />
            </label>
            <input id="expected-issuance" inputMode="decimal" min="3" step="0.01" required value={issuanceFeePct} onChange={(event) => setIssuanceFeePct(event.target.value)} />
          </>
        ) : null}
        {estimate ? (
          <div className="preview">
            <p>
              {text.scope} {estimate.scopeLabel ?? '—'}
              <HelpTip text={estimate.scopeExplanation} />
            </p>
            {estimate.ongoingLabel ? (
              <p>
                {text.ongoing} {estimate.ongoingLabel}
                {estimate.ongoingExplanation ? <HelpTip text={estimate.ongoingExplanation} /> : null}
              </p>
            ) : null}
            <p>
              שכר בסיס (נפרעים) {estimate.trailingLabel ?? '—'}
              {estimate.trailingExplanation ? <HelpTip text={estimate.trailingExplanation} /> : null}
            </p>
            <p>
              <strong>
                {text.commission} {estimate.commissionLabel}
              </strong>
              <HelpTip text={estimate.commissionExplanation} />
            </p>
            {estimate.warning ? <p className="error">{estimate.warning}</p> : null}
          </div>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
        <PendingButton className="btn btn-primary" type="submit" pending={createExpected.isPending}>
          {text.save}
        </PendingButton>
      </form>
    </Drawer>
  );
}

function ExecuteExpected({
  deal,
  onClose,
  onSaved,
}: {
  deal: ExpectedDeal;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [amount, setAmount] = useState(shekelsInput(deal.expectedAmountAgorot));
  const [error, setError] = useState<string | null>(null);
  const execute = useAppMutation(
    'executeExpected',
    (actualAmount: string) =>
      api(`/api/expected-deals/${deal.id}/execute`, { method: 'POST', body: JSON.stringify({ actualAmount }) }),
    { clientId: deal.clientId },
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await execute.mutateAsync(amount);
      await onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הקליטה נכשלה');
    }
  }

  return (
    <Drawer title={text.executeTitle} onClose={onClose}>
      <form onSubmit={(event) => void submit(event)}>
        <p>
          {deal.clientName} · {deal.productLabel} · {deal.companyName}
        </p>
        <label htmlFor="actual-amount">{text.actualAmount}</label>
        <input id="actual-amount" inputMode="decimal" value={amount} required onChange={(event) => setAmount(event.target.value)} />
        {error ? <p className="error">{error}</p> : null}
        <PendingButton className="btn btn-primary" type="submit" pending={execute.isPending}>
          {text.confirmExecute}
        </PendingButton>
      </form>
    </Drawer>
  );
}
