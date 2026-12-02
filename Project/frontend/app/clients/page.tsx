'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { labels, productName } from '../../../shared/labels';
import { ClientAssets } from '../../components/ClientAssets';
import { ClientTasks } from '../../components/ClientTasks';
import { DateField } from '../../components/DateField';
import { Drawer } from '../../components/Drawer';
import { Shell } from '../../components/Shell';
import { api, apiForm, ApiError, downloadFile } from '../../lib/api';
import { formatDate } from '../../lib/format';
import type { Client, ClientDetail, ClientImportSummary } from '../../lib/types';

const text = labels.clientsPage;

interface Named {
  id: string;
  nameHe: string;
}

export default function ClientsPage() {
  return <Shell>{() => <ClientsBody />}</Shell>;
}

function ClientsBody() {
  const [clients, setClients] = useState<Client[]>([]);
  const [sources, setSources] = useState<Named[]>([]);
  const [statuses, setStatuses] = useState<Named[]>([]);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [needsReview, setNeedsReview] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [statusId, setStatusId] = useState('');
  const [sort, setSort] = useState<'name' | 'age' | 'joined'>('name');
  const [manufacturerId, setManufacturerId] = useState('');
  const [archived, setArchived] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Client | null>(null);
  const [manufacturers, setManufacturers] = useState<Array<{ id: string; nameHe: string; count: number }>>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [allCount, setAllCount] = useState(0);
  const pageSize = 50;
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ClientImportSummary | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [detail, setDetail] = useState<ClientDetail | null>(null);
  const [creating, setCreating] = useState(false);
  const [merging, setMerging] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const handle = window.setTimeout(() => setQuery(search.trim()), 250);
    return () => window.clearTimeout(handle);
  }, [search]);

  async function load() {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (needsReview) params.set('needsReview', 'true');
    if (sourceId) params.set('sourceId', sourceId);
    if (statusId) params.set('statusId', statusId);
    if (manufacturerId) params.set('manufacturerId', manufacturerId);
    if (archived) params.set('archived', 'true');
    params.set('sort', sort);
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    const payload = await api<{
      clients: Client[];
      total: number;
      allCount: number;
      manufacturers: Array<{ id: string; nameHe: string; count: number }>;
    }>(`/api/clients?${params.toString()}`);
    setClients(payload.clients);
    setTotal(payload.total);
    setAllCount(payload.allCount);
    setManufacturers(payload.manufacturers);
    setSelected((current) => current.filter((id) => payload.clients.some((client) => client.id === id)));
  }

  useEffect(() => {
    Promise.all([
      api<{ sources: Named[] }>('/api/settings/sources'),
      api<{ statuses: Named[] }>('/api/settings/statuses'),
    ])
      .then(([sourcePayload, statusPayload]) => {
        setSources(sourcePayload.sources);
        setStatuses(statusPayload.statuses);
      })
      .catch((caught: Error) => setError(caught.message));
  }, []);

  useEffect(() => {
    setPage(1);
  }, [query, needsReview, sourceId, statusId, sort, archived]);

  useEffect(() => {
    load().catch((caught: Error) => setError(caught.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, needsReview, sourceId, statusId, sort, manufacturerId, page, archived]);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('client');
    if (!id) return;
    api<ClientDetail>(`/api/clients/${id}`)
      .then(setDetail)
      .catch((caught: Error) => setError(caught.message));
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
      await api(`/api/clients/${client.id}`, { method: 'PATCH', body: JSON.stringify({ fullName: next }) });
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון השם נכשל');
    }
  }

  async function onImport(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const body = new FormData();
      body.set('file', file);
      const payload = await apiForm<{ summary: ClientImportSummary }>('/api/clients/import', body);
      setSummary(payload.summary);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הייבוא נכשל');
    } finally {
      setBusy(false);
    }
  }

  async function onExport() {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (needsReview) params.set('needsReview', 'true');
    if (sourceId) params.set('sourceId', sourceId);
    if (statusId) params.set('statusId', statusId);
    if (manufacturerId) params.set('manufacturerId', manufacturerId);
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
      await api(`/api/clients/${client.id}/restore`, { method: 'POST' });
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'השחזור נכשל');
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setError(null);
    try {
      await api(`/api/clients/${pendingDelete.id}/archive`, { method: 'POST' });
      setPendingDelete(null);
      setDetail(null);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'מחיקת הלקוח נכשלה');
    }
  }

  async function openDetail(client: Client) {
    setError(null);
    try {
      const payload = await api<{ client: ClientDetail }>(`/api/clients/${client.id}`);
      setDetail(payload.client);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'טעינת הלקוח נכשלה');
    }
  }

  const picked = selected
    .map((id) => clients.find((client) => client.id === id))
    .filter((client): client is Client => client != null);

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">{archived ? text.archived : text.title}</h1>
          <p className="summary">{total} לקוחות ברשימה</p>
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
          <label className="btn btn-secondary file-button">
            {busy ? 'מייבא…' : text.importFile}
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              aria-label={text.importFile}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void onImport(file);
              }}
            />
          </label>
          <button className="btn btn-ghost" type="button" onClick={() => void onExport()}>
            {text.exportFile}
          </button>
        </div>
      </header>

      {error ? <p className="error">{error}</p> : null}
      {summary ? <ImportSummary summary={summary} /> : null}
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
          <select id="client-sort" value={sort} onChange={(event) => setSort(event.target.value as 'name' | 'age' | 'joined')}>
            <option value="name">{text.sortName}</option>
            <option value="age">{text.sortAge}</option>
            <option value="joined">{text.sortJoined}</option>
          </select>
        </div>
      </div>

      <div className="scroll-chips" role="group" aria-label={text.allManufacturers}>
        <button type="button" aria-pressed={manufacturerId === ''} onClick={() => { setPage(1); setManufacturerId(''); }}>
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

      <div className="table-tools">
        <button
          className={needsReview ? 'btn btn-primary' : 'btn btn-ghost'}
          type="button"
          aria-pressed={needsReview}
          onClick={() => setNeedsReview((value) => !value)}
        >
          {text.needsReview}
        </button>
        {archived ? null : (
          <button className="btn btn-secondary" type="button" disabled={picked.length !== 2} onClick={() => setMerging(true)}>
            {text.merge}
          </button>
        )}
      </div>
      {picked.length === 1 ? <p className="muted">{text.selectTwo}</p> : null}

      <div className="table-scroll card">
        {clients.length === 0 ? (
          <p className="empty">
            {archived && !query && !needsReview && !sourceId && !statusId && !manufacturerId
              ? text.emptyArchived
              : query || needsReview || sourceId || statusId || manufacturerId
                ? text.emptyFilter
                : text.empty}
          </p>
        ) : null}
        {clients.length > 0 ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>בחירה</th>
                <th>שם</th>
                <th>{text.age}</th>
                <th>{text.source}</th>
                <th>{text.status}</th>
                <th>{text.needsReview}</th>
                <th>פעולות</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id} className={selected.includes(client.id) ? 'selected' : undefined}>
                  <td data-label="בחירה">
                    <input
                      type="checkbox"
                      checked={selected.includes(client.id)}
                      aria-label={`בחירת ${client.fullName}`}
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
                        onChange={(event) => setNameDraft(event.target.value)}
                        onBlur={() => void saveName(client)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                          if (event.key === 'Escape') setEditingId(null);
                        }}
                      />
                    ) : (
                      <button
                        className="name-button"
                        type="button"
                        onClick={() => {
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
                  </td>
                  <td data-label="פעולות">
                    <div className="actions">
                      {archived ? (
                        <button className="btn btn-primary" type="button" onClick={() => void restoreClient(client)}>
                          {text.restore}
                        </button>
                      ) : (
                        <>
                          <button className="btn btn-ghost" type="button" onClick={() => void openDetail(client)}>
                            {text.details}
                          </button>
                          <button className="btn btn-danger" type="button" onClick={() => setPendingDelete(client)}>
                            {text.deleteClient}
                          </button>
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
      {total > pageSize ? (
        <div className="table-tools">
          <button className="btn btn-ghost" type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>
            {text.previousPage}
          </button>
          <span>
            {page} / {Math.max(1, Math.ceil(total / pageSize))}
          </span>
          <button
            className="btn btn-ghost"
            type="button"
            disabled={page * pageSize >= total}
            onClick={() => setPage((current) => current + 1)}
          >
            {text.nextPage}
          </button>
        </div>
      ) : null}

      {creating ? (
        <NewClient
          sources={sources}
          statuses={statuses}
          onClose={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false);
            await load();
          }}
        />
      ) : null}
      {detail ? (
        <EditClient
          client={detail}
          sources={sources}
          statuses={statuses}
          onClose={() => setDetail(null)}
          onDelete={() => setPendingDelete(detail)}
          onSaved={async () => {
            setDetail(null);
            await load();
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
            await load();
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
            <button className="btn btn-danger" type="button" onClick={() => void confirmDelete()}>
              {text.confirmDelete}
            </button>
          </div>
        </Drawer>
      ) : null}
    </>
  );
}

function ImportSummary({ summary }: { summary: ClientImportSummary }) {
  if (summary.alreadyImported) {
    return <p className="import-banner">הקובץ הזה כבר יובא בעבר. לא נוספו לקוחות חדשים.</p>;
  }
  return (
    <p className="import-banner">
      נוספו {summary.created} לקוחות, שוחזרו {summary.reused}, אוחדו {summary.merged} שמות זהים, דולגו {summary.skipped} שורות
      ריקות, ו-{summary.needsReview} לקוחות דורשים בדיקה.
    </p>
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

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api('/api/clients', {
        method: 'POST',
        body: JSON.stringify({
          fullName,
          idNumber,
          isBasePortfolio,
          ...(birthDate ? { birthDate } : {}),
          ...(phone ? { phone } : {}),
          ...(email ? { email } : {}),
          ...(sourceId ? { sourceId } : {}),
          ...(statusId ? { statusId } : {}),
        }),
      });
      await onSaved();
    } catch (caught) {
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
        {error ? <p className="error">{error}</p> : null}
        <button className="btn btn-primary" type="submit">
          הוספת לקוח
        </button>
      </form>
    </Drawer>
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
  const [lastContactOn, setLastContactOn] = useState(client.lastContactOn ?? '');
  const [nextContactOn, setNextContactOn] = useState(client.nextContactOn ?? '');
  const [isBasePortfolio, setIsBasePortfolio] = useState(client.isBasePortfolio);
  const [idNumber, setIdNumber] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api(`/api/clients/${client.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName,
          birthDate: birthDate || null,
          phone: phone || null,
          email: email || null,
          joinedOn: joinedOn || null,
          sourceId: sourceId || null,
          statusId: statusId || null,
          notes: notes || null,
          lastContactOn: lastContactOn || null,
          nextContactOn: nextContactOn || null,
          isBasePortfolio,
          ...(idNumber.trim() ? { idNumber: idNumber.trim() } : {}),
        }),
      });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון הלקוח נכשל');
    }
  }

  async function markReviewed() {
    setError(null);
    try {
      await api(`/api/clients/${client.id}`, { method: 'PATCH', body: JSON.stringify({ needsReview: false }) });
      await onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון הבדיקה נכשל');
    }
  }

  return (
    <Drawer title="כרטיס לקוח" wide onClose={onClose}>
      <ClientAssets clientId={client.id} />
      <ClientTasks
        clientId={client.id}
        onContacts={(lastContactOn, nextContactOn) => {
          setLastContactOn(lastContactOn ?? '');
          setNextContactOn(nextContactOn ?? '');
        }}
      />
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
        <label htmlFor="edit-last">{text.lastContact}</label>
        <DateField id="edit-last" value={lastContactOn} onChange={setLastContactOn} />
        <label htmlFor="edit-next">{text.nextContact}</label>
        <DateField id="edit-next" value={nextContactOn} onChange={setNextContactOn} />
        <label htmlFor="edit-notes">{text.notes}</label>
        <textarea id="edit-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
        <label className="check">
          <input type="checkbox" checked={isBasePortfolio} onChange={(event) => setIsBasePortfolio(event.target.checked)} />
          תיק בסיס
        </label>
        <label htmlFor="edit-id">תעודת זהות חדשה</label>
        <input id="edit-id" value={idNumber} placeholder="השאר ריק כדי לא לשנות" onChange={(event) => setIdNumber(event.target.value)} />
        <p className="muted">
          {text.dealsKept}: {client.dealCount}. {text.importRowsKept}: {client.importLineCount}.
          {client.birthDate ? ` תאריך לידה שמור: ${formatDate(client.birthDate)}.` : ''}
        </p>
        {error ? <p className="error">{error}</p> : null}
        <div className="actions">
          {client.needsReview ? (
            <button className="btn btn-ghost" type="button" onClick={() => void markReviewed()}>
              {text.markReviewed}
            </button>
          ) : null}
          <button className="btn btn-primary" type="submit">
            {labels.save}
          </button>
          <button className="btn btn-danger" type="button" onClick={onDelete}>
            {text.deleteClient}
          </button>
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
  const survivor = survivorId === first.id ? first : second;
  const absorb = survivorId === first.id ? second : first;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/clients/${survivor.id}/merge`, {
        method: 'POST',
        body: JSON.stringify({ absorbClientId: absorb.id }),
      });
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
