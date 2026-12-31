'use client';

import { ChevronDown } from 'lucide-react';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { TableSkeleton } from '../../components/TableSkeleton';
import { Pager } from '../../components/Pager';
import { RefetchMark } from '../../components/RefetchMark';
import { RouteLoading } from '../../components/RouteLoading';
import { useClientOptions, useDealKinds, useDealsList, useHoldings, useInstitutions, useInvestmentTracks, useProducts } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { PAGE_SIZE } from '../../lib/endpoints';
import { useRouter, useSearchParams } from 'next/navigation';
import { legacyExplanation } from '../../../shared/explanations';
import { labels, productName } from '../../../shared/labels';
import { DepositKindFields, type DepositChoice } from '../../components/DepositKindFields';
import { blankProduct, dealPayload, depositBody, issuanceFeeError, isBankInstitution, ProductBlock, type ProductDraft } from './product-block';
import { DateField } from '../../components/DateField';
import { Drawer } from '../../components/Drawer';
import { DealClientFilter } from '../../components/DealClientFilter';
import { DealKindFields } from '../../components/DealKindFields';
import { HelpTip } from '../../components/HelpTip';
import { PendingButton } from '../../components/PendingButton';
import { Shell } from '../../components/Shell';
import { api, ApiError } from '../../lib/api';
import { visibleBreakdownLines } from '../../lib/dealBreakdown';
import { detailDealAmounts, visibleDealAmounts, type AmountRow } from '../../lib/dealCardAmounts';
import { formatDate, formatIls, shekelsToAgorot } from '../../lib/format';
import type { Client, Deal, Preview } from '../../lib/types';

interface InstitutionOption {
  id: string;
  nameHe: string;
  institutionTypeName?: string | null;
  outsideSystem?: boolean;
}

interface CatalogProduct {
  id: string;
  nameHe: string;
  active: boolean;
  allowsInvestmentTrack?: boolean;
}

interface CatalogVariant {
  id: string;
  productId: string;
  nameHe: string;
}

interface DealKindOption {
  id: string;
  nameHe: string;
  countsAsRaise: boolean;
}

function kindFromDeal(deal: Deal): DepositChoice {
  if (deal.depositType === 'monthly' || deal.depositType === 'one_time' || deal.depositType === 'both') return deal.depositType;
  return 'one_time';
}

function sameName(left: string, right: string): boolean {
  return left.trim().replace(/\s+/g, ' ') === right.trim().replace(/\s+/g, ' ');
}

function ClientChoice({
  clients,
  mode,
  clientId,
  query,
  fullName,
  idNumber,
  phone,
  acquisition,
  duplicate,
  onMode,
  onClientId,
  onQuery,
  onFullName,
  onIdNumber,
  onPhone,
  onAcquisition,
  onUseExisting,
  onStartNew,
}: {
  clients: Client[];
  mode: 'existing' | 'new';
  clientId: string;
  query: string;
  fullName: string;
  idNumber: string;
  phone: string;
  acquisition: 'גיוס אישי' | 'גיוס שותפות' | '';
  duplicate: { id: string; fullName: string; reason: 'id' | 'name' | 'phone' } | null;
  onMode: (mode: 'existing' | 'new') => void;
  onClientId: (id: string) => void;
  onQuery: (value: string) => void;
  onFullName: (value: string) => void;
  onIdNumber: (value: string) => void;
  onPhone: (value: string) => void;
  onAcquisition: (value: 'גיוס אישי' | 'גיוס שותפות') => void;
  onUseExisting: (id: string) => void;
  onStartNew: (name: string) => void;
}) {
  const typed = query.trim();
  const exact = typed.length > 0 && clients.some((client) => sameName(client.fullName, typed));
  const visible = clients.filter((client) => client.id === clientId || typed === '' || client.fullName.includes(typed));
  const duplicateText =
    duplicate?.reason === 'name'
      ? 'כבר קיים לקוח עם השם הזה'
      : duplicate?.reason === 'phone'
        ? 'כבר קיים לקוח עם מספר הטלפון הזה'
        : 'כבר קיים לקוח עם תעודת זהות זו';
  return (
    <div className="client-picker">
      <span id="client-mode-label">לקוח</span>
      <div className="segmented seg" role="group" aria-labelledby="client-mode-label" data-testid="client-mode">
        <button type="button" className={mode === 'existing' ? 'active' : undefined} aria-pressed={mode === 'existing'} onClick={() => onMode('existing')}>
          לקוח קיים
        </button>
        <button type="button" className={mode === 'new' ? 'active' : undefined} aria-pressed={mode === 'new'} onClick={() => onMode('new')}>
          + לקוח חדש
        </button>
      </div>
      {mode === 'existing' ? (
        <>
          <label htmlFor="client-search-deal">חיפוש לקוח</label>
          <input id="client-search-deal" value={query} onChange={(event) => onQuery(event.target.value)} autoComplete="off" />
          {typed.length >= 2 && !exact ? (
            <button className="btn btn-ghost quick-create" type="button" data-testid="create-named-client" onClick={() => onStartNew(typed)}>
              {`+ צור לקוח חדש "${typed}"`}
            </button>
          ) : null}
          <label htmlFor="clientId">לקוח</label>
          <select id="clientId" value={clientId} onChange={(event) => onClientId(event.target.value)} required>
            <option value="">בחירה</option>
            {visible.map((client) => (
              <option key={client.id} value={client.id}>
                {client.fullName}
              </option>
            ))}
          </select>
        </>
      ) : (
        <div className="new-client-fields">
          <div>
            <label htmlFor="new-client-name">שם מלא</label>
            <input id="new-client-name" value={fullName} onChange={(event) => onFullName(event.target.value)} required />
          </div>
          <div>
            <label htmlFor="new-client-id">ת.ז</label>
            <input id="new-client-id" value={idNumber} onChange={(event) => onIdNumber(event.target.value)} inputMode="numeric" required />
          </div>
          <div>
            <label htmlFor="new-client-phone">טלפון</label>
            <input id="new-client-phone" value={phone} onChange={(event) => onPhone(event.target.value)} inputMode="tel" />
          </div>
          <div>
            <span id="acquisition-label">סוג גיוס</span>
            <div className="segmented seg" role="group" aria-labelledby="acquisition-label" data-testid="acquisition-type">
              <button type="button" className={acquisition === 'גיוס אישי' ? 'active' : undefined} aria-pressed={acquisition === 'גיוס אישי'} onClick={() => onAcquisition('גיוס אישי')}>
                גיוס אישי
              </button>
              <button type="button" className={acquisition === 'גיוס שותפות' ? 'active' : undefined} aria-pressed={acquisition === 'גיוס שותפות'} onClick={() => onAcquisition('גיוס שותפות')}>
                גיוס שותפות
              </button>
            </div>
          </div>
          {duplicate ? (
            <p className="duplicate-note" data-testid="duplicate-client-notice" style={{ gridColumn: '1 / -1' }}>
              {duplicateText}
              <button className="btn btn-secondary" type="button" onClick={() => onUseExisting(duplicate.id)}>
                בחירת הלקוח הקיים
              </button>
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default function DealsPage() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Shell>{(session) => <DealsBody today={session.today} />}</Shell>
    </Suspense>
  );
}

function DealsBody({ today }: { today: string }) {
  const router = useRouter();
  const search = useSearchParams();
  const focus = search.get('deal');
  const month = search.get('month');
  const year = search.get('year');
  const statusParam = search.get('dealStatus');
  const dealStatus = statusParam === 'SUBMITTED' || statusParam === 'ABSORBED' || statusParam === 'CHURNED' ? statusParam : undefined;
  const urlClientIds = (search.get('clients') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const [selectedClientIds, setSelectedClientIds] = useState(urlClientIds);
  const filterLabel = month && /^\d{4}-\d{2}$/.test(month) ? `מסונן לחודש ${month}` : year && /^\d{4}$/.test(year) ? `מסונן לשנת ${year}` : null;
  const [dealPage, setDealPage] = useState(1);
  const dealsQuery = useDealsList({
    ...(month && /^\d{4}-\d{2}$/.test(month) ? { month } : {}),
    ...(year && /^\d{4}$/.test(year) && !(month && /^\d{4}-\d{2}$/.test(month)) ? { year } : {}),
    ...(dealStatus ? { dealStatus } : {}),
    ...(selectedClientIds.length > 0 ? { clients: selectedClientIds.join(',') } : {}),
    page: dealPage,
  });
  const deals = dealsQuery.data?.deals ?? [];
  const clawbackEnabled = dealsQuery.data?.clawbackEnabled ?? false;
  const clients = useClientOptions().data ?? [];
  const manufacturers = (useInstitutions().data?.institutions ?? []) as InstitutionOption[];
  const productPayload = useProducts().data;
  const products = ((productPayload?.products ?? []).filter((product) => product.active)) as CatalogProduct[];
  const variants = (productPayload?.variants ?? []) as CatalogVariant[];
  const kinds = (useDealKinds().data?.dealKinds ?? []) as DealKindOption[];
  const tracks = (useInvestmentTracks().data?.tracks ?? []).filter((track) => track.active);
  const create = useAppMutation(
    'saveDeal',
    (body: { clientId: string; batch: boolean; payload: object }) =>
      api(body.batch ? '/api/deals/batch' : '/api/deals', { method: 'POST', body: JSON.stringify(body.payload) }),
    (body) => ({ clientId: body.clientId }),
  );
  const presetClient = search.get('client') ?? '';
  const presetAmount = search.get('amount') ?? '';
  const followUpId = search.get('followUp') ?? '';
  const [clientId, setClientId] = useState(presetClient);
  const [clientMode, setClientMode] = useState<'existing' | 'new'>('existing');
  const [clientQuery, setClientQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [newIdNumber, setNewIdNumber] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [acquisition, setAcquisition] = useState<'גיוס אישי' | 'גיוס שותפות' | ''>('');
  const [duplicate, setDuplicate] = useState<{ id: string; fullName: string; reason: 'id' | 'name' | 'phone' } | null>(null);
  const [intake, setIntake] = useState<'pending' | 'absorbed'>('pending');
  const holdings = useHoldings(clientId);
  const existingAssets = (holdings.data?.assets ?? []).filter((asset) => asset.status === 'active' && asset.outsideSystem !== true);
  const [dealDate, setDealDate] = useState(today);
  const [blocks, setBlocks] = useState<ProductDraft[]>(() => [blankProduct({ amount: presetAmount })]);
  const [nextKey, setNextKey] = useState(2);
  const [previews, setPreviews] = useState<Record<string, Preview | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Deal | null>(null);
  const [openDealIds, setOpenDealIds] = useState<string[]>([]);

  useEffect(() => {
    setSelectedClientIds(urlClientIds);
  }, [urlClientIds.join(',')]);

  useEffect(() => {
    setDealPage(1);
  }, [month, year, dealStatus, selectedClientIds.join(',')]);

  useEffect(() => {
    if (!focus) return;
    setOpenDealIds((current) => (current.includes(focus) ? current : [...current, focus]));
  }, [focus]);

  useEffect(() => {
    setBlocks((current) => current.map((block) => ({ ...block, target: 'new', existingAssetId: '' })));
  }, [clientId]);

  useEffect(() => {
    if (clientMode !== 'new') {
      setDuplicate(null);
      return;
    }
    const name = newName.trim().replace(/\s+/g, ' ');
    const phoneDigits = newPhone.replace(/\D/g, '');
    const byName = name.length >= 2 ? clients.find((client) => client.fullName.trim().replace(/\s+/g, ' ') === name) : undefined;
    if (byName) {
      setDuplicate({ id: byName.id, fullName: byName.fullName, reason: 'name' });
      return;
    }
    const byPhone = phoneDigits.length >= 7 ? clients.find((client) => (client.phone ?? '').replace(/\D/g, '') === phoneDigits) : undefined;
    if (byPhone) {
      setDuplicate({ id: byPhone.id, fullName: byPhone.fullName, reason: 'phone' });
      return;
    }
    const digits = newIdNumber.replace(/\D/g, '');
    if (digits.length < 5) {
      setDuplicate(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<{ clients: Client[] }>(`/api/clients?q=${encodeURIComponent(digits)}&pageSize=5`)
        .then((page) => {
          if (cancelled) return;
          const hit = page.clients.find((client) => client.id) ?? null;
          setDuplicate(hit ? { id: hit.id, fullName: hit.fullName, reason: 'id' } : null);
        })
        .catch(() => {
          if (!cancelled) setDuplicate(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [clientMode, newName, newIdNumber, newPhone, clients]);

  useEffect(() => {
    const fresh = kinds.find((kind) => kind.nameHe === 'כסף חדש')?.id || kinds[0]?.id || '';
    if (!fresh) return;
    setBlocks((current) => {
      if (current.every((block) => block.dealKindId)) return current;
      return current.map((block) => (block.dealKindId ? block : { ...block, dealKindId: fresh }));
    });
  }, [kinds]);

  useEffect(() => {
    if (!focus) return;
    document.getElementById(`deal-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus, deals]);

  function patchBlock(key: string, patch: Partial<ProductDraft>) {
    setBlocks((current) => current.map((block) => (block.key === key ? { ...block, ...patch } : block)));
  }

  function addProduct() {
    const kindId = kinds.find((kind) => kind.nameHe === 'כסף חדש')?.id || kinds[0]?.id || '';
    setBlocks((current) => [...current, { ...blankProduct({ dealKindId: kindId }), key: String(nextKey) }]);
    setNextKey((value) => value + 1);
  }

  const many = blocks.length > 1;
  const ready = blocks.every((block) => previews[block.key]?.ready);
  const gathering = blocks.reduce((sum, block) => {
    if (block.depositKind === 'monthly') return sum;
    const amount = Number(block.expectedAmount);
    return Number.isFinite(amount) ? sum + amount : sum;
  }, 0);
  const scopeTotal = blocks.reduce((sum, block) => sum + (previews[block.key]?.netScope ?? 0), 0);
  const trailingTotal = blocks.reduce((sum, block) => sum + (previews[block.key]?.netMonthlyOngoing ?? 0), 0);

  function selectStatus(next: 'SUBMITTED' | 'ABSORBED' | null) {
    const params = new URLSearchParams(search.toString());
    if (next) params.set('dealStatus', next);
    else params.delete('dealStatus');
    const query = params.toString();
    router.replace(query ? `/deals?${query}` : '/deals');
  }

  function selectClients(ids: string[]) {
    setSelectedClientIds(ids);
    const params = new URLSearchParams(search.toString());
    if (ids.length > 0) params.set('clients', ids.join(','));
    else params.delete('clients');
    const query = params.toString();
    router.replace(query ? `/deals?${query}` : '/deals');
  }

  function toggleDeal(id: string) {
    setOpenDealIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function keepDealOpen(id: string) {
    setOpenDealIds((current) => (current.includes(id) ? current : [...current, id]));
  }

  async function createDeal(event: FormEvent) {
    event.preventDefault();
    if (create.isPending) return;
    setError(null);
    for (const block of blocks) {
      const name = products.find((product) => product.id === block.productId)?.nameHe;
      if (name === 'מוצר מובנה') {
        const problem = issuanceFeeError(block.issuanceFeePct);
        if (problem) {
          setError(problem);
          return;
        }
      }
    }
    if (clientMode === 'new' && (!newName.trim() || !newIdNumber.trim() || !acquisition)) {
      setError('מלאו שם מלא, תעודת זהות וסוג גיוס');
      return;
    }
    const items = blocks.map((block) =>
      dealPayload(block, dealDate, products.find((product) => product.id === block.productId)?.nameHe === 'מוצר מובנה'),
    );
    const absorbImmediately = intake === 'absorbed';
    const clientBody =
      clientMode === 'new'
        ? {
            newClient: {
              fullName: newName.trim(),
              idNumber: newIdNumber.trim(),
              phone: newPhone.trim() || null,
              acquisitionType: acquisition,
            },
          }
        : { clientId };
    try {
      if (items.length === 1) {
        await create.mutateAsync({
          clientId: clientMode === 'existing' ? clientId : '',
          batch: false,
          payload: {
            ...clientBody,
            ...items[0],
            absorbImmediately,
            ...(followUpId ? { followUpId } : {}),
          },
        });
      } else {
        await create.mutateAsync({
          clientId: clientMode === 'existing' ? clientId : '',
          batch: true,
          payload: {
            ...clientBody,
            absorbImmediately,
            ...(followUpId ? { followUpId } : {}),
            deals: items,
          },
        });
      }
      setIntake('pending');
      const kindId = kinds.find((kind) => kind.nameHe === 'כסף חדש')?.id || kinds[0]?.id || '';
      setBlocks([blankProduct({ dealKindId: kindId })]);
      setPreviews({});
      setNextKey(2);
      if (clientMode === 'new') {
        setClientMode('existing');
        setClientId('');
        setNewName('');
        setNewIdNumber('');
        setNewPhone('');
        setAcquisition('');
        setDuplicate(null);
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.client) {
        setDuplicate({ id: caught.client.id, fullName: caught.client.fullName, reason: 'id' });
      }
      setError(caught instanceof ApiError ? caught.message : 'שמירת העסקה נכשלה');
    }
  }

  function useExistingClient(id: string) {
    setClientMode('existing');
    setClientId(id);
    setClientQuery('');
    setDuplicate(null);
  }

  function startNewClient(name: string) {
    setClientMode('new');
    setClientId('');
    setNewName(name.trim());
    setClientQuery('');
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">
            עסקאות והלימה
            <RefetchMark active={dealsQuery.isFetching && !dealsQuery.isPending} />
          </h1>
        </div>
      </header>
      <div className="split-page">
        <form className="card rise deal-form" onSubmit={createDeal}>
          <h2>עסקה חדשה</h2>
          <div className="deal-head">
            <div>
              <label htmlFor="dealDate">תאריך</label>
              <DateField id="dealDate" value={dealDate} onChange={setDealDate} required ariaLabel="תאריך" />
            </div>
            <ClientChoice
              clients={clients}
              mode={clientMode}
              clientId={clientId}
              query={clientQuery}
              fullName={newName}
              idNumber={newIdNumber}
              phone={newPhone}
              acquisition={acquisition}
              duplicate={duplicate}
              onMode={(mode) => {
                setClientMode(mode);
                if (mode === 'new') setClientId('');
              }}
              onClientId={setClientId}
              onQuery={setClientQuery}
              onFullName={setNewName}
              onIdNumber={setNewIdNumber}
              onPhone={setNewPhone}
              onAcquisition={setAcquisition}
              onUseExisting={useExistingClient}
              onStartNew={startNewClient}
            />
            <div className="intake-toggle">
              <span id="intake-label">{labels.intake.choice}</span>
              <div className="segmented seg" role="group" aria-labelledby="intake-label" data-testid="intake-toggle">
                <button
                  type="button"
                  className={intake === 'pending' ? 'active' : undefined}
                  aria-pressed={intake === 'pending'}
                  onClick={() => setIntake('pending')}
                >
                  {labels.dealStatus.SUBMITTED}
                </button>
                <button
                  type="button"
                  className={intake === 'absorbed' ? 'active' : undefined}
                  aria-pressed={intake === 'absorbed'}
                  onClick={() => setIntake('absorbed')}
                >
                  {labels.intake.already}
                </button>
              </div>
            </div>
          </div>
          <div className={many ? 'deal-products is-many' : 'deal-products'}>
            {blocks.map((block, index) => (
              <ProductBlock
                key={block.key}
                block={block}
                index={index}
                many={many}
                dealDate={dealDate}
                clientId={clientId}
                manufacturers={manufacturers}
                products={products}
                variants={variants}
                kinds={kinds}
                tracks={tracks}
                existingAssets={existingAssets}
                onChange={(patch) => patchBlock(block.key, patch)}
                onRemove={() => {
                  setBlocks((current) => current.filter((item) => item.key !== block.key));
                  setPreviews((current) => {
                    const next = { ...current };
                    delete next[block.key];
                    return next;
                  });
                }}
                onPreview={(preview) => setPreviews((current) => ({ ...current, [block.key]: preview }))}
                onPreviewError={(message) => setError(message)}
                renderPreview={(preview) => <PreviewCard preview={preview} />}
              />
            ))}
          </div>
          <button className="btn btn-ghost deal-add" type="button" onClick={addProduct}>
            {labels.addProduct}
          </button>
          {many ? (
            <div className="deal-batch-summary" data-testid="deal-batch-summary">
              <p className="summary-head">
                סיכום
                <HelpTip text={labels.batchHelp} />
              </p>
              <p><span>{labels.gatheringTotal}</span><strong>{formatIls(gathering)}</strong></p>
              <p><span>{labels.scopeTotal}</span><strong>{formatIls(scopeTotal)}</strong></p>
              <p><span>{labels.trailingTotal}</span><strong>{formatIls(trailingTotal)}</strong></p>
            </div>
          ) : null}
          {error ? <p className="error">{error}</p> : null}
          <PendingButton className="btn btn-primary" type="submit" disabled={!ready} pending={create.isPending}>
            {intake === 'absorbed' ? (many ? labels.intake.saveBatchAbsorbed : labels.intake.saveAbsorbed) : many ? labels.saveDeals : 'שמירת עסקה'}
          </PendingButton>
        </form>
        <div className="card-stack">
          <div className="deal-status-tabs">
            <div className="segmented seg" role="tablist" aria-label={labels.intake.filter}>
              <button type="button" role="tab" aria-selected={dealStatus == null} className={dealStatus == null ? 'active' : undefined} onClick={() => selectStatus(null)}>
                {labels.intake.all} ({dealsQuery.data?.intake.all ?? 0})
              </button>
              <button type="button" role="tab" aria-selected={dealStatus === 'SUBMITTED'} className={dealStatus === 'SUBMITTED' ? 'active' : undefined} onClick={() => selectStatus('SUBMITTED')}>
                {labels.dealStatus.SUBMITTED} ({dealsQuery.data?.intake.submitted ?? 0})
              </button>
              <button type="button" role="tab" aria-selected={dealStatus === 'ABSORBED'} className={dealStatus === 'ABSORBED' ? 'active' : undefined} onClick={() => selectStatus('ABSORBED')}>
                {labels.dealStatus.ABSORBED} ({dealsQuery.data?.intake.absorbed ?? 0})
              </button>
            </div>
            <DealClientFilter
              clients={dealsQuery.data?.dealClients ?? []}
              selectedIds={selectedClientIds}
              onChange={selectClients}
            />
          </div>
          {dealsQuery.data ? (
            <section
              className="pending-strip"
              data-testid="pending-summary"
              data-count={dealsQuery.data.intake.submitted}
              data-scope={dealsQuery.data.intake.pendingNetScope}
              data-trailing={dealsQuery.data.intake.pendingNetMonthly}
            >
              <p className="summary-head">
                <strong>{labels.dealStatus.SUBMITTED}</strong>
                <HelpTip text={labels.intake.help} />
              </p>
              <div className="pending-stats">
                <p><span>{labels.intake.count}</span><strong>{dealsQuery.data.intake.submitted}</strong></p>
                <p><span>{labels.intake.pendingAmount}</span><strong>{formatIls(dealsQuery.data.intake.pendingAmount)}</strong></p>
                <p><span>{labels.intake.expectedScope}</span><strong>{formatIls(dealsQuery.data.intake.pendingNetScope)}</strong><small>{labels.basis.pendingDeals}</small></p>
                <p><span>{labels.intake.expectedTrailing}</span><strong>{formatIls(dealsQuery.data.intake.pendingNetMonthly)}</strong><small>{labels.basis.pendingDeals}</small></p>
              </div>
            </section>
          ) : null}
          {filterLabel ? <p className="meta">{filterLabel}</p> : null}
          {dealsQuery.isPending ? (
            <>
              <LoadingIndicator />
              <TableSkeleton />
            </>
          ) : null}
          {!dealsQuery.isPending && deals.length === 0 ? (
            <p className="empty">
              {selectedClientIds.length > 0 ? labels.dealCard.emptyClients : filterLabel ? 'אין עסקאות בטווח הזה' : 'עדיין אין עסקאות'}
            </p>
          ) : null}
          {deals.map((deal) => (
            <DealCard
              key={deal.id}
              deal={deal}
              today={today}
              focused={focus === deal.id}
              open={openDealIds.includes(deal.id)}
              clawbackEnabled={clawbackEnabled}
              onToggle={() => toggleDeal(deal.id)}
              onKeepOpen={() => keepDealOpen(deal.id)}
              onChange={async () => undefined}
              onEdit={() => {
                keepDealOpen(deal.id);
                setEditing(deal);
              }}
            />
          ))}
          <Pager page={dealPage} pageSize={PAGE_SIZE} total={dealsQuery.data?.total ?? 0} onPage={setDealPage} />
        </div>
      </div>
      {editing ? (
        <EditDeal
          deal={editing}
          clients={clients}
          manufacturers={manufacturers}
          products={products}
          variants={variants}
          kinds={kinds}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            keepDealOpen(editing.id);
            setEditing(null);
          }}
        />
      ) : null}
    </>
  );
}

function FigureList({
  rows,
  className = 'preview',
}: {
  rows: AmountRow[];
  className?: string;
}) {
  return (
    <div className={className}>
      {rows.map((row) => (
        <p key={row.key} data-amount={row.key}>
          <span>{row.label}</span>
          <strong>
            <span className="deal-amount-value">{row.value}</span>
            {row.explanation ? <HelpTip text={row.explanation} /> : null}
          </strong>
          {row.note ? <small className="deal-amount-note muted">{row.note}</small> : null}
        </p>
      ))}
    </div>
  );
}

function BreakdownLines({
  breakdown,
  message,
}: {
  breakdown: Array<{ text: string }>;
  message?: string | null;
}) {
  const lines = visibleBreakdownLines(breakdown, message);
  if (lines.length === 0) return null;
  return (
    <div className="preview">
      {lines.map((line, index) => (
        <p key={`${index}:${line.text}`}>{line.text}</p>
      ))}
    </div>
  );
}

function CalculationDetails({
  source,
  breakdown,
  message,
  includeBreakdown = true,
}: {
  source: Deal | Preview;
  breakdown: Array<{ text: string }>;
  message?: string | null;
  includeBreakdown?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panelId = `quote-breakdown-${'id' in source && source.id ? source.id : 'preview'}`;
  return (
    <div className={open ? 'quote-breakdown is-open' : 'quote-breakdown'}>
      <button
        className="quote-breakdown-toggle"
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span>איך זה מחושב</span>
        <ChevronDown className="quote-breakdown-chevron" aria-hidden="true" size={18} />
      </button>
      <div id={panelId} hidden={!open}>
        <FigureList rows={detailDealAmounts(source)} />
        {includeBreakdown ? <BreakdownLines breakdown={breakdown} message={message} /> : null}
      </div>
    </div>
  );
}

function PreviewCard({ preview }: { preview: Preview }) {
  return (
    <section className="quote-preview">
      {preview.message ? <p className="preview">{preview.message}</p> : null}
      <FigureList className="preview deal-card-amounts" rows={visibleDealAmounts(preview)} />
      <CalculationDetails source={preview} breakdown={preview.breakdown} message={preview.message} includeBreakdown={false} />
      {preview.raiseLabel ? <p className="meta">{preview.raiseLabel}</p> : null}
      <BreakdownLines breakdown={preview.breakdown} message={preview.message} />
      {preview.entersAum ? null : <p>הסכום לא נכנס לשווי התיק</p>}
    </section>
  );
}

function dealSubtitle(deal: Deal): string {
  const parts = [deal.manufacturerName, deal.productLabel, deal.variantLabel, deal.dealKindLabel, deal.inheritanceOrigin].filter(
    (part): part is string => Boolean(part && part.trim()),
  );
  const deposit = deal.depositTypeLabel
    ? [
        deal.depositTypeLabel,
        deal.oneTimeAmount != null ? formatIls(deal.oneTimeAmount) : null,
        deal.monthlyDeposit != null ? `${formatIls(deal.monthlyDeposit)} ${labels.deposits.monthlyPerMonth}` : null,
      ]
        .filter(Boolean)
        .join(' ')
    : deal.actualAmount != null
      ? formatIls(deal.actualAmount)
      : formatIls(deal.expectedAmount);
  return [...parts, deposit].filter(Boolean).join(' · ');
}

function DealCard({
  deal,
  today,
  focused,
  open,
  clawbackEnabled,
  onToggle,
  onKeepOpen,
  onChange,
  onEdit,
}: {
  deal: Deal;
  today: string;
  focused: boolean;
  open: boolean;
  clawbackEnabled: boolean;
  onToggle: () => void;
  onKeepOpen: () => void;
  onChange: () => Promise<void>;
  onEdit: () => void;
}) {
  const [absorbedOn, setAbsorbedOn] = useState(today);
  const [note, setNote] = useState(deal.note ?? '');
  const [received, setReceived] = useState('');
  const [leftOn, setLeftOn] = useState(today);
  const [notice, setNotice] = useState<string | null>(null);
  const saveDeal = useAppMutation(
    'saveDeal',
    (input: { path: string; init: RequestInit }) => api<unknown>(input.path, input.init),
    { clientId: deal.clientId },
  );
  const [error, setError] = useState<string | null>(null);
  const clawback = deal.lines.find((line) => line.kind === 'clawback');

  async function absorb() {
    if (saveDeal.isPending) return;
    setError(null);
    try {
      await saveDeal.mutateAsync({
        path: `/api/deals/${deal.id}/absorb`,
        init: {
          method: 'POST',
          body: JSON.stringify(absorbedOn ? { absorbedOn } : {}),
        },
      });
      onKeepOpen();
      await onChange();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הקליטה נכשלה');
    }
  }

  async function reconcile(status: 'MATCHED' | 'DISCREPANCY') {
    setError(null);
    try {
      await saveDeal.mutateAsync({
        path: `/api/deals/${deal.id}/reconciliation`,
        init: { method: 'POST', body: JSON.stringify({ status, ...(note ? { note } : {}) }) },
      });
      onKeepOpen();
      await onChange();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון ההלימה נכשל');
    }
  }

  async function saveReceipt(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const agorot = shekelsToAgorot(received);
      if (agorot == null) {
        setError('צריך להזין סכום שהתקבל');
        return;
      }
      await saveDeal.mutateAsync({
        path: `/api/deals/${deal.id}/receipt`,
        init: { method: 'PATCH', body: JSON.stringify({ receivedAgorot: String(agorot) }) },
      });
      setReceived('');
      onKeepOpen();
      await onChange();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת הסכום שהתקבל נכשלה');
    }
  }

  async function markLeft(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const result = (await saveDeal.mutateAsync({
        path: `/api/deals/${deal.id}/client-left`,
        init: { method: 'POST', body: JSON.stringify({ leftOn }) },
      })) as { applied: boolean; message: string };
      setNotice(result.message);
      onKeepOpen();
      await onChange();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון העזיבה נכשל');
    }
  }

  const chipClass = deal.reconciliationStatus === 'DISCREPANCY' ? 'chip warn' : deal.reconciliationStatus === 'MATCHED' ? 'chip ok' : 'chip';

  return (
    <article id={`deal-${deal.id}`} className={`${focused ? 'card card-focus rise' : 'card rise'} deal-card${open ? ' is-open' : ' is-collapsed'}${deal.dealStatus === 'SUBMITTED' ? ' deal-pending' : deal.dealStatus === 'ABSORBED' ? ' deal-absorbed' : ''}`}>
      <button
        className="deal-card-accordion"
        type="button"
        aria-expanded={open}
        aria-controls={`deal-body-${deal.id}`}
        onClick={onToggle}
      >
        <span className="deal-card-accordion-main">
          <span className="deal-card-head">
            <strong>{deal.clientName}</strong>
            <span>{formatDate(deal.dealDate)}</span>
          </span>
          <span className="meta">{dealSubtitle(deal)}</span>
          <span className="chips">
            <span className={deal.dealStatus === 'SUBMITTED' ? 'chip review' : deal.dealStatus === 'ABSORBED' ? 'chip ok' : 'chip'}>{deal.dealStatusLabel}</span>
            <span className={chipClass}>{deal.reconciliationStatusLabel}</span>
            {deal.raiseLabel ? <span className="chip">{deal.raiseLabel}</span> : null}
          </span>
        </span>
        <ChevronDown className="deal-card-chevron" aria-hidden="true" size={18} />
      </button>
      <FigureList className="preview deal-card-amounts" rows={visibleDealAmounts(deal)} />
      <div className="deal-card-body" id={`deal-body-${deal.id}`} hidden={!open}>
        {deal.dealStatus === 'SUBMITTED' ? (
          <div className="pending-actions">
            <div>
              <label htmlFor={`absorbed-on-${deal.id}`}>{labels.intake.absorbedOn}</label>
              <DateField id={`absorbed-on-${deal.id}`} value={absorbedOn} onChange={setAbsorbedOn} ariaLabel={labels.intake.absorbedOn} />
            </div>
            <PendingButton className="btn btn-primary" type="button" onClick={() => void absorb()} pending={saveDeal.isPending}>
              {labels.dealStatus.ABSORBED}
            </PendingButton>
          </div>
        ) : null}
        <CalculationDetails source={deal} breakdown={deal.breakdown} />
        {deal.note ? <p>{deal.note}</p> : null}
        {clawbackEnabled && clawback ? (
          <p className="meta">
            {clawback.kindLabel}: {clawback.amountLabel}
            {clawback.explanation ? <HelpTip text={clawback.explanation} /> : null}
            {clawback.leftOn ? ` · ${formatDate(clawback.leftOn)}` : ''}
          </p>
        ) : null}
        {notice ? <p>{notice}</p> : null}
        {deal.dealStatus === 'SUBMITTED' || deal.dealStatus === 'ABSORBED' ? (
          <button className="btn btn-ghost" type="button" onClick={onEdit}>
            עריכה
          </button>
        ) : null}
        {deal.dealStatus === 'SUBMITTED' ? (
          <>
            <div className="pending-figures">
              <p>
                <span>{labels.intake.rowScope}</span>
                <strong>{formatIls(deal.expectedNetScope)}</strong>
                <small>{labels.basis.pendingDeals}</small>
              </p>
              <p>
                <span>{labels.intake.rowTrailing}</span>
                <strong>{formatIls(deal.expectedNetMonthlyOngoing)}</strong>
                <small>{labels.basis.pendingDeals}</small>
              </p>
            </div>
          </>
        ) : null}
        {deal.reconciliationStatus === 'PENDING_REVIEW' || deal.reconciliationStatus === 'DISCREPANCY' ? (
          <>
            <label htmlFor={`note-${deal.id}`}>הערה</label>
            <textarea id={`note-${deal.id}`} value={note} onChange={(event) => setNote(event.target.value)} />
            <div className="actions">
              <PendingButton className="btn btn-ok" type="button" pending={saveDeal.isPending} onClick={() => void reconcile('MATCHED')}>
                תואם
              </PendingButton>
              <PendingButton className="btn btn-danger" type="button" pending={saveDeal.isPending} onClick={() => void reconcile('DISCREPANCY')}>
                פער
              </PendingButton>
            </div>
          </>
        ) : null}
        {deal.dealStatus !== 'CHURNED' ? (
          <>
            <form onSubmit={saveReceipt}>
              <label htmlFor={`received-${deal.id}`}>{labels.received}</label>
              <input id={`received-${deal.id}`} inputMode="decimal" value={received} onChange={(event) => setReceived(event.target.value)} />
              <PendingButton className="btn btn-ghost" type="submit" pending={saveDeal.isPending}>
                {labels.saveReceipt}
              </PendingButton>
            </form>
            {clawbackEnabled ? (
              <form onSubmit={markLeft}>
                <label htmlFor={`left-${deal.id}`}>{labels.leaveDate}</label>
                <DateField id={`left-${deal.id}`} value={leftOn} onChange={setLeftOn} required ariaLabel={labels.leaveDate} />
                <PendingButton className="btn btn-danger" type="submit" pending={saveDeal.isPending}>
                  {labels.clientLeft}
                </PendingButton>
              </form>
            ) : null}
          </>
        ) : null}
        {error ? <p className="error">{error}</p> : null}
      </div>
    </article>
  );
}

function EditDeal({
  deal,
  clients,
  manufacturers,
  products,
  variants,
  kinds,
  onClose,
  onSaved,
}: {
  deal: Deal;
  clients: Client[];
  manufacturers: InstitutionOption[];
  products: CatalogProduct[];
  variants: CatalogVariant[];
  kinds: DealKindOption[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const submitted = deal.dealStatus === 'SUBMITTED';
  const [clientId, setClientId] = useState(deal.clientId);
  const [manufacturerId, setManufacturerId] = useState(deal.manufacturerId);
  const [productId, setProductId] = useState(deal.productId ?? '');
  const [variantId, setVariantId] = useState(deal.variantId ?? '');
  const [dealKindId, setDealKindId] = useState(deal.dealKindId ?? '');
  const [inheritanceOrigin, setInheritanceOrigin] = useState(deal.inheritanceOrigin ?? '');
  const [dealDate, setDealDate] = useState(deal.dealDate);
  const [depositKind, setDepositKind] = useState<DepositChoice>(kindFromDeal(deal));
  const [expectedAmount, setExpectedAmount] = useState(deal.depositType ? (deal.oneTimeAmount != null ? String(deal.oneTimeAmount) : '') : String(deal.expectedAmount));
  const [monthlyDeposit, setMonthlyDeposit] = useState(deal.monthlyDeposit != null ? String(deal.monthlyDeposit) : '');
  const [calculationBaseAmount, setCalculationBaseAmount] = useState(deal.calculationBaseAmount != null ? String(deal.calculationBaseAmount) : '');
  const [manualAmount, setManualAmount] = useState(deal.manualAmount != null ? String(deal.manualAmount) : '');
  const [actualAmount, setActualAmount] = useState(deal.actualAmount != null ? String(deal.actualAmount) : '');
  const [status, setStatus] = useState(deal.reconciliationStatus);
  const [note, setNote] = useState(deal.note ?? '');
  const [issuanceFeePct, setIssuanceFeePct] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saveEdit = useAppMutation(
    'saveDeal',
    (body: object) => api(`/api/deals/${deal.id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    () => ({ clientId }),
  );
  const quoteDate = submitted ? dealDate : (deal.absorbedOn ?? deal.dealDate);
  const quoteAmount = submitted ? expectedAmount : actualAmount;
  const productVariants = variants.filter((variant) => variant.productId === productId);
  const productName = products.find((product) => product.id === productId)?.nameHe ?? deal.productLabel;
  const structured = productName === 'מוצר מובנה';
  const institutionChoices = structured ? manufacturers.filter((item) => isBankInstitution(item)) : manufacturers;

  const legacyUntouched =
    deal.legacy &&
    submitted &&
    manufacturerId === deal.manufacturerId &&
    productId === (deal.productId ?? '') &&
    variantId === (deal.variantId ?? '') &&
    dealKindId === (deal.dealKindId ?? '') &&
    inheritanceOrigin === (deal.inheritanceOrigin ?? '') &&
    dealDate === deal.dealDate &&
    expectedAmount === (deal.depositType ? (deal.oneTimeAmount != null ? String(deal.oneTimeAmount) : '') : String(deal.expectedAmount)) &&
    monthlyDeposit === (deal.monthlyDeposit != null ? String(deal.monthlyDeposit) : '') &&
    calculationBaseAmount === (deal.calculationBaseAmount != null ? String(deal.calculationBaseAmount) : '') &&
    manualAmount === (deal.manualAmount != null ? String(deal.manualAmount) : '');

  useEffect(() => {
    if (legacyUntouched) {
      setPreview(null);
      return;
    }
    const hasQuoteAmount = deal.depositType || depositKind !== 'one_time' ? expectedAmount !== '' || monthlyDeposit !== '' : quoteAmount !== '';
    if (!hasQuoteAmount || !manufacturerId || (!productId && !deal.productType)) {
      setPreview(null);
      return;
    }
    if (!submitted && deal.reconciliationStatus === 'MATCHED') {
      setPreview(null);
      return;
    }
    const handle = window.setTimeout(() => {
      const body: Record<string, unknown> = {
        manufacturerId,
        dealDate: quoteDate,
        ...(deal.depositType || depositKind !== 'one_time' ? depositBody(depositKind, expectedAmount, monthlyDeposit) : { expectedAmount: quoteAmount }),
        ...(productId ? { productId, variantId: variantId || null } : { productType: deal.productType }),
        ...(dealKindId ? { dealKindId } : {}),
        inheritanceOrigin: inheritanceOrigin || null,
      };
      if (calculationBaseAmount !== '') body.calculationBaseAmount = calculationBaseAmount;
      if (manualAmount !== '') body.manualAmount = manualAmount;
      if (structured && issuanceFeePct.trim() !== '') body.issuanceFeePct = issuanceFeePct.trim();
      api<Preview>('/api/commission/preview', { method: 'POST', body: JSON.stringify(body) })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [calculationBaseAmount, deal.depositType, deal.productType, deal.reconciliationStatus, dealKindId, inheritanceOrigin, depositKind, expectedAmount, issuanceFeePct, legacyUntouched, manualAmount, manufacturerId, monthlyDeposit, productId, quoteAmount, quoteDate, structured, submitted, variantId]);

  async function save(event: FormEvent) {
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
      const body = submitted
        ? {
            clientId,
            manufacturerId,
            ...(productId ? { productId, variantId: variantId || null } : { productType: deal.productType }),
            ...(dealKindId ? { dealKindId } : {}),
            inheritanceOrigin: inheritanceOrigin || null,
            dealDate,
            ...(deal.depositType || depositKind !== 'one_time' ? depositBody(depositKind, expectedAmount, monthlyDeposit) : { expectedAmount }),
            calculationBaseAmount: calculationBaseAmount === '' ? null : calculationBaseAmount,
            manualAmount: manualAmount === '' ? null : manualAmount,
            ...(structured ? { issuanceFeePct: issuanceFeePct.trim(), depositType: 'one_time' as const, oneTimeAmount: expectedAmount, monthlyDeposit: null } : {}),
          }
        : {
            reconciliationStatus: status,
            note: note.trim() === '' ? null : note.trim(),
            ...(deal.reconciliationStatus !== 'MATCHED'
              ? {
                  actualAmount,
                  calculationBaseAmount: calculationBaseAmount === '' ? null : calculationBaseAmount,
                  manualAmount: manualAmount === '' ? null : manualAmount,
                }
              : {}),
          };
      await saveEdit.mutateAsync(body);
      await onSaved();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון העסקה נכשל');
    }
  }

  return (
    <Drawer title={submitted ? labels.intake.editPending : labels.intake.editAbsorbed} onClose={onClose}>
      <form onSubmit={save}>
        {submitted ? (
          <>
            <label htmlFor="edit-client">לקוח</label>
            <select id="edit-client" value={clientId} onChange={(event) => setClientId(event.target.value)} required>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.fullName}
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
              kindId="edit-kind"
              originName="edit-inheritance"
              productNameHe={products.find((product) => product.id === productId)?.nameHe ?? deal.productLabel}
            />
            <label htmlFor="edit-maker">{labels.institution}</label>
            <select id="edit-maker" value={manufacturerId} onChange={(event) => setManufacturerId(event.target.value)} required>
              {(structured ? institutionChoices : manufacturers).map((manufacturer) => (
                <option key={manufacturer.id} value={manufacturer.id}>
                  {manufacturer.nameHe}
                </option>
              ))}
            </select>
            <label htmlFor="edit-product">{labels.products}</label>
            {productId || products.length > 0 ? (
              <select id="edit-product" value={productId} onChange={(event) => { setProductId(event.target.value); setVariantId(''); }} required>
                {products.filter((product) => product.nameHe !== 'מוצר מנוהל').map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.nameHe}
                  </option>
                ))}
              </select>
            ) : (
              <p>{deal.productLabel}</p>
            )}
            {productVariants.length > 0 ? (
              <>
                <label htmlFor="edit-variant">{labels.assets.variant}</label>
                <select id="edit-variant" value={variantId} onChange={(event) => setVariantId(event.target.value)}>
                  <option value="">{labels.assets.noVariant}</option>
                  {productVariants.map((variant) => (
                    <option key={variant.id} value={variant.id}>
                      {variant.nameHe}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <label htmlFor="edit-date">תאריך</label>
            <DateField id="edit-date" value={dealDate} onChange={setDealDate} required ariaLabel="תאריך" />
            <DepositKindFields
              kind={structured ? 'one_time' : depositKind}
              onKind={(kind) => {
                if (!structured) setDepositKind(kind);
              }}
              oneTime={expectedAmount}
              monthly={monthlyDeposit}
              onOneTime={setExpectedAmount}
              onMonthly={setMonthlyDeposit}
              oneTimeId="edit-expected"
              monthlyId="edit-monthly"
              locked={structured}
            />
            {structured ? (
              <>
                <label htmlFor="edit-issuance">{labels.issuanceFee}</label>
                <input id="edit-issuance" inputMode="decimal" min="3" step="0.01" required value={issuanceFeePct} onChange={(event) => setIssuanceFeePct(event.target.value)} />
                <HelpTip text={labels.structuredIssuanceHelp} />
              </>
            ) : null}
          </>
        ) : (
          <>
            <p className="muted">
              {deal.clientName} · {deal.manufacturerName} · {deal.productLabel} · נקלט {formatDate(deal.absorbedOn)}
            </p>
            <label htmlFor="edit-status">סטטוס הלימה</label>
            <select id="edit-status" value={status} onChange={(event) => setStatus(event.target.value as Deal['reconciliationStatus'])}>
              <option value="PENDING_REVIEW">ממתין לאימות</option>
              <option value="MATCHED">תואם</option>
              <option value="DISCREPANCY">פער</option>
            </select>
            <label htmlFor="edit-note">הערת הלימה</label>
            <textarea id="edit-note" value={note} onChange={(event) => setNote(event.target.value)} />
            {deal.reconciliationStatus !== 'MATCHED' ? (
              <>
                <label htmlFor="edit-actual">תיקון סכום קליטה</label>
                <input id="edit-actual" inputMode="decimal" value={actualAmount} onChange={(event) => setActualAmount(event.target.value)} required />
              </>
            ) : null}
          </>
        )}
        {(submitted || deal.reconciliationStatus !== 'MATCHED') && (preview?.showSeparateBase || deal.showSeparateBase) ? (
          <>
            <label htmlFor="edit-base">{preview?.calculationBaseLabel ?? deal.calculationBaseLabel ?? labels.separateBase}</label>
            <input id="edit-base" inputMode="decimal" value={calculationBaseAmount} onChange={(event) => setCalculationBaseAmount(event.target.value)} />
          </>
        ) : null}
        {(submitted || deal.reconciliationStatus !== 'MATCHED') && (preview?.showManualAmount || deal.requiresManualAmount) ? (
          <>
            <label htmlFor="edit-manual">{labels.manualRequired}</label>
            <input id="edit-manual" inputMode="decimal" value={manualAmount} onChange={(event) => setManualAmount(event.target.value)} />
          </>
        ) : null}
        {preview ? <PreviewCard preview={preview} /> : deal.legacy ? <PreviewCard preview={emptyLegacyPreview(deal)} /> : null}
        {error ? <p className="error">{error}</p> : null}
        <PendingButton className="btn btn-primary" type="submit" disabled={Boolean(preview && !preview.ready)} pending={saveEdit.isPending}>
          שמירת עדכון
        </PendingButton>
      </form>
    </Drawer>
  );
}

function emptyLegacyPreview(deal: Deal): Preview {
  return {
    ready: true,
    message: legacyExplanation,
    showSeparateBase: deal.showSeparateBase,
    showManualAmount: deal.requiresManualAmount,
    calculationBaseLabel: deal.calculationBaseLabel,
    entersAum: deal.entersAum,
    grossScope: deal.recognizedGrossScope ?? deal.expectedGrossScope,
    netScope: deal.recognizedNetScope ?? deal.expectedNetScope,
    grossMonthlyOngoing: deal.recognizedGrossMonthlyOngoing ?? deal.expectedGrossMonthlyOngoing,
    netMonthlyOngoing: null,
    annualPaceGross: null,
    annualPaceNet: deal.recognizedAnnualPaceNet,
    breakdown: deal.breakdown,
    countsAsRaise: deal.countsAsRaise ?? true,
    raiseLabel: deal.raiseLabel ?? '',
    scopeLabel: deal.scopeLabel,
    trailingLabel: deal.trailingLabel,
    trailingNetLabel: deal.trailingNetLabel,
    trailingAnnualLabel: deal.trailingAnnualLabel,
    ongoingAnnualLabel: deal.ongoingAnnualLabel,
    agencyShareLabel: deal.agencyShareLabel,
    myShareLabel: deal.myShareLabel,
    receivedLabel: deal.receivedLabel,
    remainingLabel: deal.remainingLabel,
    explanations: deal.explanations,
  };
}
