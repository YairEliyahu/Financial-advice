'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { labels, productName } from '../../../shared/labels';
import { ClientAssets } from '../../components/ClientAssets';
import { ClientProducts, productsPayload, type ProductDraft, type ProductRowError } from '../../components/ClientProducts';
import { ClientTimeline } from '../../components/ClientTimeline';
import { ClientTasks } from '../../components/ClientTasks';
import { DateField } from '../../components/DateField';
import { Drawer } from '../../components/Drawer';
import { HelpTip } from '../../components/HelpTip';
import { MoreMenu } from '../../components/MoreMenu';
import { PendingButton } from '../../components/PendingButton';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { Pager } from '../../components/Pager';
import { RefetchMark } from '../../components/RefetchMark';
import { Shell } from '../../components/Shell';
import { TableSkeleton } from '../../components/TableSkeleton';
import { useClient, useClientsList, usePrefetchClient, useSources, useStatuses } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { api, ApiError, downloadFile } from '../../lib/api';
import { PAGE_SIZE } from '../../lib/endpoints';
import { formatDate, jerusalemToday } from '../../lib/format';
import type { Client, ClientDetail } from '../../lib/types';

const text = labels.clientsPage;

interface Named {
  id: string;
  nameHe: string;
}

export default function ClientsPage() {
  return <Shell>{() => <ClientsBody />}</Shell>;
}

function ClientsBody() {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [needsReview, setNeedsReview] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [statusId, setStatusId] = useState('');
  const [sort, setSort] = useState<'name' | 'age' | 'joined' | 'nextAction'>('name');
  const [manufacturerId, setManufacturerId] = useState('');
  const [productId, setProductId] = useState('');
  const [archived, setArchived] = useState(false);
  const [quietMonths, setQuietMonths] = useState<3 | 6 | null>(null);
  const [staleQuarter, setStaleQuarter] = useState(false);
  const [overdueNext, setOverdueNext] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Client | null>(null);
  const [page, setPage] = useState(1);
  const list = useClientsList({
    q: query,
    needsReview,
    sourceId,
    statusId,
    manufacturerId,
    productId,
    sort,
    archived,
    ...(quietMonths ? { quietMonths } : {}),
    ...(staleQuarter ? { staleQuarter: true } : {}),
    ...(overdueNext ? { overdueNextAction: true } : {}),
    page,
    pageSize: PAGE_SIZE,
  });
  const sources = useSources().data?.sources ?? [];
  const statuses = useStatuses().data?.statuses ?? [];
  const clients = list.data?.clients ?? [];
  const total = list.data?.total ?? 0;
  const allCount = list.data?.allCount ?? 0;
  const manufacturers = list.data?.manufacturers ?? [];
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = useClient(detailId).data?.client ?? null;
  const prefetchClient = usePrefetchClient();
  const patchClient = useAppMutation(
    'saveClient',
    (input: { id: string; body: object }) => api(`/api/clients/${input.id}`, { method: 'PATCH', body: JSON.stringify(input.body) }),
    (input) => ({ clientId: input.id }),
  );
  const archiveClient = useAppMutation('archiveClient', (id: string) => api(`/api/clients/${id}/archive`, { method: 'POST' }), (id) => ({ clientId: id }));
  const restoreClientAction = useAppMutation(
    'restoreClient',
    (id: string) => api(`/api/clients/${id}/restore`, { method: 'POST' }),
    (id) => ({ clientId: id }),
  );
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [merging, setMerging] = useState(false);
  const [savingNextId, setSavingNextId] = useState<string | null>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(handle);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [query, needsReview, sourceId, statusId, sort, manufacturerId, productId, archived, quietMonths, staleQuarter, overdueNext]);

  useEffect(() => {
    setSelected((current) => current.filter((id) => clients.some((client) => client.id === id)));
  }, [list.data]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('client');
    if (id) setDetailId(id);
    const maker = new URLSearchParams(window.location.search).get('manufacturerId');
    const product = new URLSearchParams(window.location.search).get('productId');
    if (maker) setManufacturerId(maker);
    if (product) setProductId(product);
  }, []);

  function toggleSelected(id: string) {
    setSelected((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= 2) return [current[1] ?? id, id];
      return [...current, id];
    });
  }

  async function saveName(client: Client) {
    const next = nameDraft.trim();
    setEditingId(null);
    if (!next || next === client.fullName) return;
    setError(null);
    try {
      await patchClient.mutateAsync({ id: client.id, body: { fullName: next } });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון השם נכשל');
    }
  }

  async function onExport() {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (needsReview) params.set('needsReview', 'true');
    if (sourceId) params.set('sourceId', sourceId);
    if (statusId) params.set('statusId', statusId);
    if (manufacturerId) params.set('manufacturerId', manufacturerId);
    if (productId) params.set('productId', productId);
    if (archived) params.set('archived', 'true');
    params.set('sort', sort);
    setError(null);
    try {
      await downloadFile(`/api/clients/export?${params.toString()}`, 'לקוחות.xlsx');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הייצוא נכשל');
    }
  }

  async function restoreClient(client: Client) {
    setError(null);
    try {
      await restoreClientAction.mutateAsync(client.id);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'השחזור נכשל');
    }
  }

  async function saveNextAction(client: Client, nextActionText: string, nextActionDate: string) {
    setSavingNextId(client.id);
    setError(null);
    try {
      await patchClient.mutateAsync({
        id: client.id,
        body: { nextActionText: nextActionText.trim() || null, nextActionDate: nextActionDate || null },
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת הפעולה הבאה נכשלה');
    } finally {
      setSavingNextId(null);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setError(null);
    try {
      await archiveClient.mutateAsync(pendingDelete.id);
      setPendingDelete(null);
      setDetailId(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'מחיקת הלקוח נכשלה');
    }
  }

  function openDetail(client: Client) {
    setError(null);
    setDetailId(client.id);
  }

  const picked = selected
    .map((id) => clients.find((client) => client.id === id))
    .filter((client): client is Client => client != null);

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">
            {archived ? text.archived : text.title}
            <RefetchMark active={list.isFetching && !list.isPending} />
          </h1>
          <p className="summary">{list.data ? `${total} לקוחות ברשימה` : ''}</p>
        </div>
        <div className="head-actions">
          <button
            className={archived ? 'btn btn-primary' : 'btn btn-ghost'}
            type="button"
            aria-pressed={archived}
            onClick={() => setArchived((value) => !value)}
          >
            {text.archived}
          </button>
          <button className="btn btn-secondary" type="button" onClick={() => setCreating(true)}>
            {text.newClient}
          </button>
          <Link className="btn btn-secondary" href="/import">
            {text.importFile}
          </Link>
          <button className="btn btn-ghost" type="button" onClick={() => void onExport()}>
            {text.exportFile}
          </button>
        </div>
      </header>

      {error ? <p className="error">{error}</p> : null}
      {clients.some((client) => client.needsReview) && !needsReview ? (
        <p className="review-banner">יש לקוחות שמסומנים כ{text.needsReview}. השם לא אוחד אוטומטית.</p>
      ) : null}

      <div className="card client-tools">
        <div>
          <label htmlFor="client-search">{text.search}</label>
          <input id="client-search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <div>
          <label htmlFor="client-source">{text.source}</label>
          <select id="client-source" value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
            <option value="">{text.allSources}</option>
            {sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.nameHe}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="client-status">{text.status}</label>
          <select id="client-status" value={statusId} onChange={(event) => setStatusId(event.target.value)}>
            <option value="">{text.allStatuses}</option>
            {statuses.map((status) => (
              <option key={status.id} value={status.id}>
                {status.nameHe}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="client-sort">{text.sort}</label>
          <select id="client-sort" value={sort} onChange={(event) => setSort(event.target.value as 'name' | 'age' | 'joined' | 'nextAction')}>
            <option value="name">{text.sortName}</option>
            <option value="age">{text.sortAge}</option>
            <option value="joined">{text.sortJoined}</option>
            <option value="nextAction">{text.sortNextAction}</option>
          </select>
        </div>
      </div>

      <div className="scroll-chips" role="group" aria-label={text.allManufacturers}>
        <button type="button" aria-pressed={manufacturerId === '' && productId === ''} onClick={() => { setPage(1); setManufacturerId(''); setProductId(''); }}>
          {text.allManufacturers} {allCount}
        </button>
        {manufacturers.map((maker) => (
          <button
            key={maker.id}
            type="button"
            aria-pressed={manufacturerId === maker.id}
            onClick={() => {
              setPage(1);
              setManufacturerId(maker.id);
            }}
          >
            {maker.nameHe} {maker.count}
          </button>
        ))}
      </div>

      {productId ? (
        <p className="inline-note meta">
          {text.filterProduct}
          <button className="btn btn-ghost" type="button" onClick={() => { setPage(1); setProductId(''); }}>
            {text.clearFilters}
          </button>
        </p>
      ) : null}

      <div className="table-tools filter-pills">
        <button
          className={needsReview ? 'btn btn-primary' : 'btn btn-ghost'}
          type="button"
          aria-pressed={needsReview}
          onClick={() => setNeedsReview((value) => !value)}
        >
          {text.needsReview}
        </button>
        <button
          className={quietMonths === 3 ? 'btn btn-primary' : 'btn btn-ghost'}
          type="button"
          aria-pressed={quietMonths === 3}
          onClick={() => setQuietMonths((value) => (value === 3 ? null : 3))}
        >
          {text.quiet3}
        </button>
        <button
          className={quietMonths === 6 ? 'btn btn-primary' : 'btn btn-ghost'}
          type="button"
          aria-pressed={quietMonths === 6}
          onClick={() => setQuietMonths((value) => (value === 6 ? null : 6))}
        >
          {text.quiet6}
        </button>
        <button
          className={staleQuarter ? 'btn btn-primary' : 'btn btn-ghost'}
          type="button"
          aria-pressed={staleQuarter}
          onClick={() => setStaleQuarter((value) => !value)}
        >
          {text.staleQuarter}
        </button>
        <button
          className={overdueNext ? 'btn btn-primary' : 'btn btn-ghost'}
          type="button"
          aria-pressed={overdueNext}
          onClick={() => setOverdueNext((value) => !value)}
        >
          {text.nextActionOverdue}
        </button>
        {archived ? null : (
          <button className="btn btn-secondary" type="button" disabled={picked.length !== 2} onClick={() => setMerging(true)}>
            {text.merge}
          </button>
        )}
      </div>
      {picked.length === 1 ? <p className="muted">{text.selectTwo}</p> : null}

      <p className="clients-column-help">
        {text.lastContact}
        <HelpTip text={text.lastContactHelp} label="הסבר על קשר אחרון" />
      </p>
      <div className="table-scroll card clients-board">
        {list.isPending ? (
          <>
            <LoadingIndicator />
            <TableSkeleton />
          </>
        ) : null}
        {!list.isPending && clients.length === 0 ? (
          <div className="empty-card">
            <p className="empty">
              {archived && !query && !needsReview && !sourceId && !statusId && !manufacturerId && !productId && !staleQuarter && !overdueNext
                ? text.emptyArchived
                : query || needsReview || sourceId || statusId || manufacturerId || productId || staleQuarter || overdueNext || quietMonths
                  ? text.emptyFilter
                  : text.empty}
            </p>
            {!archived && !query && !needsReview && !sourceId && !statusId && !manufacturerId && !productId && !staleQuarter && !overdueNext && !quietMonths ? (
              <button className="btn btn-primary" type="button" onClick={() => setCreating(true)}>
                {text.newClient}
              </button>
            ) : null}
          </div>
        ) : null}
        {clients.length > 0 ? (
          <table className="data-table clients-table">
            <thead>
              <tr>
                <th>בחירה</th>
                <th>שם</th>
                <th>{text.age}</th>
                <th>{text.source}</th>
                <th>{text.status}</th>
                <th>{text.needsReview}</th>
                <th>
                  <span className="th-with-help">
                    {text.lastContact}
                    <HelpTip text={text.lastContactHelp} label="הסבר על קשר אחרון" />
                  </span>
                </th>
                <th>{text.nextAction}</th>
                <th>{text.nextActionDate}</th>
                <th>פעולות</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr
                  key={client.id}
                  className={selected.includes(client.id) ? 'client-row selected' : 'client-row'}
                  tabIndex={0}
                  aria-label={`פתיחת כרטיס ${client.fullName}`}
                  onFocus={() => prefetchClient(client.id)}
                  onClick={(event) => {
                    const target = event.target;
                    if (!(target instanceof Element)) return;
                    if (target.closest('button, a, input, select, textarea, label, .row-menu')) return;
                    openDetail(client);
                  }}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      openDetail(client);
                    }
                  }}
                >
                  <td data-label="בחירה" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.includes(client.id)}
                      aria-label={`בחירת ${client.fullName}`}
                      onClick={(event) => event.stopPropagation()}
                      onChange={() => toggleSelected(client.id)}
                    />
                  </td>
                  <td data-label="שם">
                    {editingId === client.id ? (
                      <input
                        className="inline-name"
                        aria-label={text.editName}
                        value={nameDraft}
                        autoFocus
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setNameDraft(event.target.value)}
                        onBlur={() => void saveName(client)}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === 'Enter') event.currentTarget.blur();
                          if (event.key === 'Escape') setEditingId(null);
                        }}
                      />
                    ) : (
                      <button
                        className="name-button"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setEditingId(client.id);
                          setNameDraft(client.fullName);
                        }}
                      >
                        {client.fullName}
                      </button>
                    )}
                    {client.reviewReason ? <p className="meta">{client.reviewReason}</p> : null}
                  </td>
                  <td data-label={text.age}>{client.age ?? '—'}</td>
                  <td data-label={text.source}>{client.sourceLabel ?? '—'}</td>
                  <td data-label={text.status}>
                    <span className={client.status === 'ACTIVE' ? 'chip ok' : 'chip'}>{client.statusLabel}</span>
                  </td>
                  <td data-label={text.needsReview}>
                    {client.needsReview ? <span className="chip review">{text.needsReview}</span> : <span className="muted">{text.no}</span>}
                    {client.staleQuarter ? <span className="chip warn">{text.staleQuarter}</span> : null}
                  </td>
                  <td data-label={text.lastContact}>{formatDate(client.latestActivityOn)}</td>
                  {archived ? (
                    <>
                      <td data-label={text.nextAction}>{client.nextActionText || '—'}</td>
                      <td data-label={text.nextActionDate} className={overdue(client.nextActionDate) ? 'overdue-date' : undefined}>
                        {formatDate(client.nextActionDate)}
                      </td>
                    </>
                  ) : (
                    <NextActionEditor
                      client={client}
                      pending={savingNextId === client.id}
                      onSave={(nextActionText, nextActionDate) => saveNextAction(client, nextActionText, nextActionDate)}
                    />
                  )}
                  <td data-label="פעולות" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                    <div className="actions" onClick={(event) => event.stopPropagation()}>
                      {archived ? (
                        <PendingButton className="btn btn-primary" type="button" pending={restoreClientAction.isPending} onClick={() => void restoreClient(client)}>
                          {text.restore}
                        </PendingButton>
                      ) : (
                        <>
                          <button className="btn btn-ghost" type="button" onClick={() => void openDetail(client)}>
                            {text.details}
                          </button>
                          <MoreMenu label={text.moreActions}>
                            {(close) => (
                              <button
                                className="btn btn-danger"
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  close();
                                  setPendingDelete(client);
                                }}
                              >
                                {text.deleteClient}
                              </button>
                            )}
                          </MoreMenu>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
      <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />

      {creating ? (
        <NewClient
          sources={sources}
          statuses={statuses}
          onClose={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false);
          }}
        />
      ) : null}
      {detail ? (
        <EditClient
          client={detail}
          sources={sources}
          statuses={statuses}
          onClose={() => setDetailId(null)}
          onDelete={() => setPendingDelete(detail)}
          onSaved={async () => {
            setDetailId(null);
          }}
        />
      ) : null}
      {merging && picked.length === 2 && picked[0] && picked[1] ? (
        <MergeDialog
          first={picked[0]}
          second={picked[1]}
          onClose={() => setMerging(false)}
          onMerged={async () => {
            setMerging(false);
            setSelected([]);
          }}
        />
      ) : null}
      {pendingDelete ? (
        <Drawer title={text.deleteClient} onClose={() => setPendingDelete(null)}>
          <p>{text.deleteConfirm}</p>
          <div className="actions">
            <button className="btn btn-ghost" type="button" onClick={() => setPendingDelete(null)}>
              {text.cancel}
            </button>
            <PendingButton className="btn btn-danger" type="button" pending={archiveClient.isPending} onClick={() => void confirmDelete()}>
              {text.confirmDelete}
            </PendingButton>
          </div>
        </Drawer>
      ) : null}
    </>
  );
}

function NewClient({
  sources,
  statuses,
  onClose,
  onSaved,
}: {
  sources: Named[];
  statuses: Named[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [fullName, setFullName] = useState('');
  const [idNumber, setIdNumber] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [statusId, setStatusId] = useState('');
  const [isBasePortfolio, setIsBasePortfolio] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ProductDraft[]>([]);
  const [rowErrors, setRowErrors] = useState<ProductRowError[]>([]);
  const createClient = useAppMutation('saveClient', (body: object) => api('/api/clients', { method: 'POST', body: JSON.stringify(body) }));

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setRowErrors([]);
    let products: ReturnType<typeof productsPayload> = [];
    try {
      if (rows.length > 0) products = productsPayload(rows);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'פרטי המוצר לא תקינים');
      return;
    }
    try {
      await createClient.mutateAsync({
          fullName,
          idNumber,
          isBasePortfolio,
          ...(products.length > 0 ? { products } : {}),
          ...(birthDate ? { birthDate } : {}),
          ...(phone ? { phone } : {}),
          ...(email ? { email } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(statusId ? { statusId } : {}),
      });
      await onSaved();
    } catch (caught) {
      if (caught instanceof ApiError && caught.rows.length > 0) setRowErrors(caught.rows);
      setError(caught instanceof ApiError ? caught.message : 'שמירת הלקוח נכשלה');
    }
  }

  return (
    <Drawer title={text.newClient} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <label htmlFor="fullName">שם</label>
        <input id="fullName" value={fullName} onChange={(event) => setFullName(event.target.value)} required />
        <label htmlFor="idNumber">תעודת זהות</label>
        <input id="idNumber" value={idNumber} onChange={(event) => setIdNumber(event.target.value)} required />
        <label htmlFor="birthDate">תאריך לידה</label>
        <DateField id="birthDate" value={birthDate} onChange={setBirthDate} />
        <label htmlFor="phone">{text.phone}</label>
        <input id="phone" value={phone} onChange={(event) => setPhone(event.target.value)} />
        <label htmlFor="email">{text.email}</label>
        <input id="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        <label htmlFor="new-source">{text.source}</label>
        <select id="new-source" value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
          <option value="">ללא</option>
          {sources.map((source) => (
            <option key={source.id} value={source.id}>
              {source.nameHe}
            </option>
          ))}
        </select>
        <p className="muted">{labels.sourceReportingOnly}</p>
        <label htmlFor="new-status">{text.status}</label>
        <select id="new-status" value={statusId} onChange={(event) => setStatusId(event.target.value)}>
          <option value="">פעיל</option>
          {statuses.map((status) => (
            <option key={status.id} value={status.id}>
              {status.nameHe}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={isBasePortfolio} onChange={(event) => setIsBasePortfolio(event.target.checked)} />
          תיק בסיס
        </label>
        <ClientProducts rows={rows} onChange={setRows} errors={rowErrors} />
        {error ? <p className="error">{error}</p> : null}
        <PendingButton className="btn btn-primary" type="submit" pending={createClient.isPending} pendingLabel={text.saving}>
          הוספת לקוח
        </PendingButton>
      </form>
    </Drawer>
  );
}

function RecordContact({ clientId }: { clientId: string }) {
  const [open, setOpen] = useState(false);
  const [happenedOn, setHappenedOn] = useState(jerusalemToday());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const record = useAppMutation(
    'recordContact',
    (body: { happenedOn: string; note: string | null }) =>
      api(`/api/clients/${clientId}/contact`, { method: 'POST', body: JSON.stringify(body) }),
    { clientId },
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await record.mutateAsync({ happenedOn, note: note.trim() || null });
      setNote('');
      setHappenedOn(jerusalemToday());
      setOpen(false);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת הקשר נכשלה');
    }
  }

  if (!open) {
    return (
      <button className="btn btn-primary record-contact" type="button" onClick={() => setOpen(true)}>
        {text.recordContact}
      </button>
    );
  }

  return (
    <form className="task-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="contact-date">{text.recordContactDate}</label>
      <DateField id="contact-date" value={happenedOn} max={jerusalemToday()} required ariaLabel={text.recordContactDate} onChange={setHappenedOn} />
      <label htmlFor="contact-note">{text.recordContactNote}</label>
      <input id="contact-note" value={note} maxLength={120} onChange={(event) => setNote(event.target.value)} />
      {error ? <p className="error">{error}</p> : null}
      <div className="actions">
        <button className="btn btn-ghost" type="button" onClick={() => setOpen(false)}>
          {text.cancel}
        </button>
        <PendingButton className="btn btn-primary" type="submit" pending={record.isPending} pendingLabel={text.saving}>
          {text.recordContactSave}
        </PendingButton>
      </div>
    </form>
  );
}

function EditClient({
  client,
  sources,
  statuses,
  onClose,
  onSaved,
  onDelete,
}: {
  client: ClientDetail;
  sources: Named[];
  statuses: Named[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDelete: () => void;
}) {
  const [fullName, setFullName] = useState(client.fullName);
  const [birthDate, setBirthDate] = useState(client.birthDate ?? '');
  const [phone, setPhone] = useState(client.phone ?? '');
  const [email, setEmail] = useState(client.email ?? '');
  const [joinedOn, setJoinedOn] = useState(client.joinedOn ?? '');
  const [sourceId, setSourceId] = useState(client.sourceId ?? '');
  const [statusId, setStatusId] = useState(client.statusId ?? '');
  const [notes, setNotes] = useState(client.notes ?? '');
  const [nextActionText, setNextActionText] = useState(client.nextActionText ?? '');
  const [nextActionDate, setNextActionDate] = useState(client.nextActionDate ?? '');
  const [isBasePortfolio, setIsBasePortfolio] = useState(client.isBasePortfolio);
  const [idNumber, setIdNumber] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<ProductDraft[]>([]);
  const [rowErrors, setRowErrors] = useState<ProductRowError[]>([]);
  const saveClient = useAppMutation(
    'saveClient',
    (body: object) => api(`/api/clients/${client.id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    { clientId: client.id },
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setRowErrors([]);
    let products: ReturnType<typeof productsPayload> = [];
    try {
      if (rows.length > 0) products = productsPayload(rows);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'פרטי המוצר לא תקינים');
      return;
    }
    try {
      await saveClient.mutateAsync({
          fullName,
          birthDate: birthDate || null,
          phone: phone || null,
          email: email || null,
          joinedOn: joinedOn || null,
          sourceId: sourceId || null,
          statusId: statusId || null,
          notes: notes || null,
          nextActionText: nextActionText.trim() || null,
          nextActionDate: nextActionDate || null,
          isBasePortfolio,
          ...(idNumber.trim() ? { idNumber: idNumber.trim() } : {}),
          ...(products.length > 0 ? { products } : {}),
      });
      await onSaved();
    } catch (caught) {
      if (caught instanceof ApiError && caught.rows.length > 0) setRowErrors(caught.rows);
      setError(caught instanceof ApiError ? caught.message : 'עדכון הלקוח נכשל');
    }
  }

  async function markReviewed() {
    setError(null);
    try {
      await saveClient.mutateAsync({ needsReview: false });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון הבדיקה נכשל');
    }
  }

  return (
    <Drawer title="כרטיס לקוח" wide onClose={onClose}>
      <section className="contact-log" aria-label={text.lastContact}>
        <p data-testid="timeline-last-contact">
          {text.lastContact} בציר: {formatDate(client.latestActivityOn)}
          <HelpTip text={text.lastContactHelp} label="הסבר על קשר אחרון" />
        </p>
        <RecordContact clientId={client.id} />
        <label htmlFor="edit-next-action">{text.nextAction}</label>
        <input id="edit-next-action" aria-label={text.nextAction} value={nextActionText} maxLength={120} onChange={(event) => setNextActionText(event.target.value)} />
        <label htmlFor="edit-next-action-date">{text.nextActionDate}</label>
        <DateField id="edit-next-action-date" ariaLabel={text.nextActionDate} value={nextActionDate} onChange={setNextActionDate} />
      </section>
      <ClientAssets clientId={client.id} />
      <ClientTimeline clientId={client.id} />
      <ClientTasks clientId={client.id} />
      <form onSubmit={save}>
        <label htmlFor="edit-name">שם</label>
        <input id="edit-name" value={fullName} onChange={(event) => setFullName(event.target.value)} required />
        <p className="meta">
          גיל {client.age ?? '—'} · תעודת זהות {client.idNumberMasked}
        </p>
        {client.needsReview ? (
          <p className="review-banner">
            {text.needsReview}
            {client.reviewReason ? `: ${client.reviewReason}` : ''}
          </p>
        ) : null}
        <label htmlFor="edit-birth">תאריך לידה</label>
        <DateField id="edit-birth" value={birthDate} onChange={setBirthDate} />
        <label htmlFor="edit-phone">{text.phone}</label>
        <input id="edit-phone" value={phone} onChange={(event) => setPhone(event.target.value)} />
        <label htmlFor="edit-email">{text.email}</label>
        <input id="edit-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        <label htmlFor="edit-joined">{text.joinedOn}</label>
        <DateField id="edit-joined" value={joinedOn} onChange={setJoinedOn} />
        <label htmlFor="edit-source">{text.source}</label>
        <select id="edit-source" value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
          <option value="">ללא</option>
          {sources.map((source) => (
            <option key={source.id} value={source.id}>
              {source.nameHe}
            </option>
          ))}
        </select>
        <p className="muted">{labels.sourceReportingOnly}</p>
        <label htmlFor="edit-status">{text.status}</label>
        <select id="edit-status" value={statusId} onChange={(event) => setStatusId(event.target.value)}>
          <option value="">{client.statusLabel}</option>
          {statuses.map((status) => (
            <option key={status.id} value={status.id}>
              {status.nameHe}
            </option>
          ))}
        </select>
        <label htmlFor="edit-notes">{text.notes}</label>
        <textarea id="edit-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
        <label className="check">
          <input type="checkbox" checked={isBasePortfolio} onChange={(event) => setIsBasePortfolio(event.target.checked)} />
          תיק בסיס
        </label>
        <ClientProducts clientId={client.id} rows={rows} onChange={setRows} errors={rowErrors} />
        <label htmlFor="edit-id">תעודת זהות חדשה</label>
        <input id="edit-id" value={idNumber} placeholder="השאר ריק כדי לא לשנות" onChange={(event) => setIdNumber(event.target.value)} />
        <p className="muted">
          {text.dealsKept}: {client.dealCount}. {text.importRowsKept}: {client.importLineCount}.
          {client.birthDate ? ` תאריך לידה שמור: ${formatDate(client.birthDate)}.` : ''}
        </p>
        {error ? <p className="error">{error}</p> : null}
        <div className="actions">
          {client.needsReview ? (
            <PendingButton className="btn btn-ghost" type="button" pending={saveClient.isPending} pendingLabel={text.saving} onClick={() => void markReviewed()}>
              {text.markReviewed}
            </PendingButton>
          ) : null}
          <PendingButton className="btn btn-primary" type="submit" pending={saveClient.isPending} pendingLabel={text.saving}>
            {labels.save}
          </PendingButton>
          <MoreMenu label={text.moreActions}>
            {(close) => (
              <button
                className="btn btn-danger"
                type="button"
                role="menuitem"
                onClick={() => {
                  close();
                  onDelete();
                }}
              >
                {text.deleteClient}
              </button>
            )}
          </MoreMenu>
        </div>
      </form>
    </Drawer>
  );
}

function MergeDialog({
  first,
  second,
  onClose,
  onMerged,
}: {
  first: Client;
  second: Client;
  onClose: () => void;
  onMerged: () => Promise<void>;
}) {
  const [survivorId, setSurvivorId] = useState(first.id);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const merge = useAppMutation(
    'mergeClients',
    (input: { survivorId: string; absorbClientId: string }) =>
      api(`/api/clients/${input.survivorId}/merge`, { method: 'POST', body: JSON.stringify({ absorbClientId: input.absorbClientId }) }),
    (input) => ({ clientId: input.survivorId }),
  );
  const survivor = survivorId === first.id ? first : second;
  const absorb = survivorId === first.id ? second : first;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await merge.mutateAsync({ survivorId: survivor.id, absorbClientId: absorb.id });
      await onMerged();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'המיזוג נכשל');
      setBusy(false);
    }
  }

  return (
    <Drawer title={text.mergeConfirm} onClose={onClose}>
      <p>
        למזג את {absorb.fullName} אל {survivor.fullName}? הרשומה של {absorb.fullName} תישאר שמורה ולא תימחק. העסקאות ושורות
        הייבוא יעברו אל {survivor.fullName}.
      </p>
      <label htmlFor="survivor">הלקוח שנשאר ברשימה</label>
      <select id="survivor" value={survivorId} onChange={(event) => setSurvivorId(event.target.value)}>
        <option value={first.id}>{first.fullName}</option>
        <option value={second.id}>{second.fullName}</option>
      </select>
      {error ? <p className="error">{error}</p> : null}
      <div className="actions">
        <button className="btn btn-ghost" type="button" onClick={onClose}>
          ביטול
        </button>
        <button className="btn btn-primary" type="button" disabled={busy} onClick={() => void confirm()}>
          {busy ? 'ממזג…' : text.merge}
        </button>
      </div>
    </Drawer>
  );
}

function LeaveOrDelete({
  onClose,
  onMistake,
  onLeft,
}: {
  onClose: () => void;
  onMistake: () => void;
  onLeft: (leftOn: string) => Promise<void>;
}) {
  const [leftOn, setLeftOn] = useState(jerusalemToday());
  return (
    <Drawer title={text.deleteClient} onClose={onClose}>
      <p>{text.deleteConfirm}</p>
      <label htmlFor="left-on">תאריך עזיבה</label>
      <DateField id="left-on" value={leftOn} max={jerusalemToday()} onChange={setLeftOn} />
      <div className="actions">
        <button className="btn btn-ghost" type="button" onClick={onClose}>
          {text.cancel}
        </button>
        <button className="btn btn-primary" type="button" onClick={() => void onLeft(leftOn)}>
          {text.clientLeft}
        </button>
        <button className="btn btn-danger" type="button" onClick={onMistake}>
          {text.mistakeDelete}
        </button>
      </div>
    </Drawer>
  );
}

function overdue(date: string | null): boolean {
  return Boolean(date && date < jerusalemToday());
}

function NextActionEditor({
  client,
  pending,
  onSave,
}: {
  client: Client;
  pending: boolean;
  onSave: (text: string, date: string) => Promise<void>;
}) {
  const [nextActionText, setNextActionText] = useState(client.nextActionText ?? '');
  const [nextActionDate, setNextActionDate] = useState(client.nextActionDate ?? '');
  useEffect(() => {
    setNextActionText(client.nextActionText ?? '');
    setNextActionDate(client.nextActionDate ?? '');
  }, [client.nextActionText, client.nextActionDate]);
  const dirty = nextActionText !== (client.nextActionText ?? '') || nextActionDate !== (client.nextActionDate ?? '');
  return (
    <>
      <td data-label={text.nextAction} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
        <input
          aria-label={text.nextAction}
          value={nextActionText}
          maxLength={120}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => setNextActionText(event.target.value)}
        />
      </td>
      <td data-label={text.nextActionDate} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
        <input
          type="date"
          className={overdue(nextActionDate) ? 'overdue-date' : undefined}
          aria-label={text.nextActionDate}
          value={nextActionDate}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => setNextActionDate(event.target.value)}
        />
        <PendingButton
          className="btn btn-secondary"
          type="button"
          pending={pending}
          pendingLabel={text.saving}
          disabled={!dirty}
          onClick={() => void onSave(nextActionText, nextActionDate)}
        >
          {labels.save}
        </PendingButton>
      </td>
    </>
  );
}
