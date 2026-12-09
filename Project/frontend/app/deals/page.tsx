'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { TableSkeleton } from '../../components/TableSkeleton';
import { Pager } from '../../components/Pager';
import { RefetchMark } from '../../components/RefetchMark';
import { RouteLoading } from '../../components/RouteLoading';
import { useClientOptions, useDealKinds, useDealsList, useHoldings, useInstitutions, useInvestmentTracks, useProducts } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { PAGE_SIZE } from '../../lib/endpoints';
import { useSearchParams } from 'next/navigation';
import { legacyExplanation } from '../../../shared/explanations';
import { labels, productName } from '../../../shared/labels';
import { DepositKindFields, type DepositChoice } from '../../components/DepositKindFields';
import { Drawer } from '../../components/Drawer';
import { HelpTip } from '../../components/HelpTip';
import { Shell } from '../../components/Shell';
import { api, ApiError } from '../../lib/api';
import { formatDate, formatIls, shekelsToAgorot } from '../../lib/format';
import type { Client, ClientAsset, Deal, Preview } from '../../lib/types';

interface InstitutionOption {
  id: string;
  nameHe: string;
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

function depositBody(kind: DepositChoice, oneTime: string, monthly: string): Record<string, unknown> {
  const one = kind === 'monthly' ? '' : oneTime.trim();
  const month = kind === 'one_time' ? '' : monthly.trim();
  if (!one && !month) return {};
  const depositType = one && month ? 'both' : one ? 'one_time' : 'monthly';
  return {
    depositType,
    expectedAmount: one || '0',
    ...(one ? { oneTimeAmount: one } : {}),
    ...(month ? { monthlyDeposit: month } : {}),
  };
}

function assetOptionLabel(asset: ClientAsset): string {
  return `${asset.institutionName} · ${asset.productName} · ${asset.policyNumber || labels.deposits.noPolicy}`;
}

function kindFromDeal(deal: Deal): DepositChoice {
  if (deal.depositType === 'monthly' || deal.depositType === 'one_time' || deal.depositType === 'both') return deal.depositType;
  return 'one_time';
}

export default function DealsPage() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Shell>{(session) => <DealsBody today={session.today} />}</Shell>
    </Suspense>
  );
}

function DealsBody({ today }: { today: string }) {
  const search = useSearchParams();
  const focus = search.get('deal');
  const month = search.get('month');
  const year = search.get('year');
  const statusParam = search.get('dealStatus');
  const dealStatus = statusParam === 'SUBMITTED' || statusParam === 'ABSORBED' || statusParam === 'CHURNED' ? statusParam : undefined;
  const filterLabel = month && /^\d{4}-\d{2}$/.test(month) ? `מסונן לחודש ${month}` : year && /^\d{4}$/.test(year) ? `מסונן לשנת ${year}` : dealStatus ? 'מסונן לפי סטטוס' : null;
  const [dealPage, setDealPage] = useState(1);
  const dealsQuery = useDealsList({
    ...(month && /^\d{4}-\d{2}$/.test(month) ? { month } : {}),
    ...(year && /^\d{4}$/.test(year) && !(month && /^\d{4}-\d{2}$/.test(month)) ? { year } : {}),
    ...(dealStatus ? { dealStatus } : {}),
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
    (body: object & { clientId: string }) => api('/api/deals', { method: 'POST', body: JSON.stringify(body) }),
    (body) => ({ clientId: body.clientId }),
  );
  const presetClient = search.get('client') ?? '';
  const presetAmount = search.get('amount') ?? '';
  const followUpId = search.get('followUp') ?? '';
  const [clientId, setClientId] = useState(presetClient);
  const [target, setTarget] = useState<'new' | 'existing'>('new');
  const [existingAssetId, setExistingAssetId] = useState('');
  const holdings = useHoldings(clientId);
  const existingAssets = (holdings.data?.assets ?? []).filter((asset) => asset.status === 'active' && asset.outsideSystem !== true);
  const [manufacturerId, setManufacturerId] = useState('');
  const [productId, setProductId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [investmentTrackId, setInvestmentTrackId] = useState('');
  const [dealKindId, setDealKindId] = useState('');
  const [dealDate, setDealDate] = useState(today);
  const [depositKind, setDepositKind] = useState<DepositChoice>(presetAmount ? 'one_time' : 'both');
  const [expectedAmount, setExpectedAmount] = useState(presetAmount);
  const [monthlyDeposit, setMonthlyDeposit] = useState('');
  const [calculationBaseAmount, setCalculationBaseAmount] = useState('');
  const [manualAmount, setManualAmount] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Deal | null>(null);
  const productVariants = variants.filter((variant) => variant.productId === productId);

  useEffect(() => {
    setDealPage(1);
  }, [month, year, dealStatus]);

  useEffect(() => {
    setTarget('new');
    setExistingAssetId('');
  }, [clientId]);

  useEffect(() => {
    if (dealKindId || kinds.length === 0) return;
    setDealKindId(kinds.find((kind) => kind.nameHe === 'כסף חדש')?.id || kinds[0]?.id || '');
  }, [dealKindId, kinds]);

  useEffect(() => {
    if (!focus) return;
    document.getElementById(`deal-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [focus, deals]);

  useEffect(() => {
    const quoted = depositBody(depositKind, expectedAmount, monthlyDeposit);
    if (!manufacturerId || !productId || Object.keys(quoted).length === 0 || !dealKindId) {
      setPreview(null);
      return;
    }
    const handle = window.setTimeout(() => {
      const body: Record<string, unknown> = {
        manufacturerId,
        productId,
        variantId: variantId || null,
        investmentTrackId: investmentTrackId || null,
        dealKindId,
        dealDate,
        clientId: clientId || undefined,
        ...quoted,
      };
      if (calculationBaseAmount !== '') body.calculationBaseAmount = calculationBaseAmount;
      if (manualAmount !== '') body.manualAmount = manualAmount;
      api<Preview>('/api/commission/preview', { method: 'POST', body: JSON.stringify(body) })
        .then(setPreview)
        .catch((caught: Error) => {
          setPreview(null);
          setError(caught.message);
        });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [manufacturerId, productId, variantId, investmentTrackId, dealKindId, dealDate, depositKind, expectedAmount, monthlyDeposit, calculationBaseAmount, manualAmount, clientId]);

  async function createDeal(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await create.mutateAsync({
          clientId,
          manufacturerId,
          productId,
          variantId: variantId || null,
          investmentTrackId: investmentTrackId || null,
          dealKindId,
          dealDate,
          ...depositBody(depositKind, expectedAmount, monthlyDeposit),
          ...(calculationBaseAmount !== '' ? { calculationBaseAmount } : {}),
          ...(manualAmount !== '' ? { manualAmount } : {}),
          ...(followUpId ? { followUpId } : {}),
          ...(target === 'existing' && existingAssetId ? { assetId: existingAssetId, topUp: true } : {}),
      } as object & { clientId: string });
      setExpectedAmount('');
      setMonthlyDeposit('');
      setCalculationBaseAmount('');
      setManualAmount('');
      setPreview(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת העסקה נכשלה');
    }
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
        <form className="card rise" onSubmit={createDeal}>
          <h2>עסקה חדשה</h2>
          <div className="form-grid">
            <div>
              <label htmlFor="dealDate">תאריך</label>
              <input id="dealDate" type="date" value={dealDate} onChange={(event) => setDealDate(event.target.value)} required />
            </div>
            <div>
              <label htmlFor="dealKind">{labels.dealKind}</label>
              <select id="dealKind" value={dealKindId} onChange={(event) => setDealKindId(event.target.value)} required>
                {kinds.map((kind) => (
                  <option key={kind.id} value={kind.id}>
                    {kind.nameHe}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="clientId">לקוח</label>
              <select id="clientId" value={clientId} onChange={(event) => setClientId(event.target.value)} required>
                <option value="">בחירה</option>
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.fullName}
                  </option>
                ))}
              </select>
            </div>
            {existingAssets.length > 0 ? (
              <div className="deposit-kind">
                <div className="deposit-kind-head">
                  <span id="deal-target-label">{labels.deposits.existingProduct}</span>
                  <HelpTip text={labels.deposits.existingHelp} />
                </div>
                <div className="segmented" role="group" aria-labelledby="deal-target-label" data-testid="deal-target">
                  <button type="button" className={target === 'new' ? 'active' : undefined} aria-pressed={target === 'new'} onClick={() => { setTarget('new'); setExistingAssetId(''); }}>
                    {labels.deposits.newProduct}
                  </button>
                  <button type="button" className={target === 'existing' ? 'active' : undefined} aria-pressed={target === 'existing'} onClick={() => setTarget('existing')}>
                    {labels.deposits.existingProduct}
                  </button>
                </div>
                {target === 'existing' ? (
                  <div>
                    <label htmlFor="existingAssetId">{labels.deposits.existingPick}</label>
                    <select
                      id="existingAssetId"
                      value={existingAssetId}
                      required
                      onChange={(event) => {
                        const id = event.target.value;
                        setExistingAssetId(id);
                        const asset = existingAssets.find((item) => item.id === id);
                        if (!asset) return;
                        setManufacturerId(asset.institutionId);
                        setProductId(asset.productId);
                        setVariantId(asset.variantId ?? '');
                        setInvestmentTrackId(asset.investmentTrackId ?? '');
                      }}
                    >
                      <option value="">בחירה</option>
                      {existingAssets.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {assetOptionLabel(asset)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div>
              <label htmlFor="manufacturerId">{labels.institution}</label>
              <select id="manufacturerId" value={manufacturerId} onChange={(event) => setManufacturerId(event.target.value)} required disabled={target === 'existing'}>
                <option value="">בחירה</option>
                {manufacturers.map((manufacturer) => (
                  <option key={manufacturer.id} value={manufacturer.id}>
                    {manufacturer.nameHe}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="productId">{labels.products}</label>
              <select
                id="productId"
                value={productId}
                onChange={(event) => {
                  setProductId(event.target.value);
                  setVariantId('');
                }}
                required
                disabled={target === 'existing'}
              >
                <option value="">בחירה</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.nameHe}
                  </option>
                ))}
              </select>
            </div>
            {products.find((product) => product.id === productId)?.allowsInvestmentTrack ? (
              <div>
                <label htmlFor="investmentTrackId">{labels.investmentTrack}</label>
                <select id="investmentTrackId" value={investmentTrackId} onChange={(event) => setInvestmentTrackId(event.target.value)}>
                  <option value="">{labels.noInvestmentTrack}</option>
                  {tracks.map((track) => (
                    <option key={track.id} value={track.id}>{track.nameHe}</option>
                  ))}
                </select>
              </div>
            ) : null}
            {productVariants.length > 0 ? (
              <div>
                <label htmlFor="variantId">{labels.assets.variant}</label>
                <select id="variantId" value={variantId} onChange={(event) => setVariantId(event.target.value)} disabled={target === 'existing'}>
                  <option value="">{labels.assets.noVariant}</option>
                  {productVariants.map((variant) => (
                    <option key={variant.id} value={variant.id}>
                      {variant.nameHe}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <DepositKindFields
              kind={depositKind}
              onKind={setDepositKind}
              oneTime={expectedAmount}
              monthly={monthlyDeposit}
              onOneTime={setExpectedAmount}
              onMonthly={setMonthlyDeposit}
              oneTimeId="expectedAmount"
              monthlyId="monthlyDeposit"
            />
          </div>
          {preview?.showSeparateBase ? (
            <>
              <label htmlFor="baseAmount">{preview.calculationBaseLabel ?? labels.separateBase}</label>
              <input id="baseAmount" inputMode="decimal" value={calculationBaseAmount} onChange={(event) => setCalculationBaseAmount(event.target.value)} />
            </>
          ) : null}
          {preview?.showManualAmount ? (
            <>
              <label htmlFor="manualAmount">{labels.manualRequired}</label>
              <input id="manualAmount" inputMode="decimal" value={manualAmount} onChange={(event) => setManualAmount(event.target.value)} />
            </>
          ) : null}
          {preview ? <PreviewCard preview={preview} /> : null}
          {error ? <p className="error">{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={!preview?.ready}>
            שמירת עסקה
          </button>
        </form>
        <div className="card-stack">
          {filterLabel ? <p className="meta">{filterLabel}</p> : null}
          {dealsQuery.isPending ? (
            <>
              <LoadingIndicator />
              <TableSkeleton />
            </>
          ) : null}
          {!dealsQuery.isPending && deals.length === 0 ? <p className="empty">{filterLabel ? 'אין עסקאות בטווח הזה' : 'עדיין אין עסקאות'}</p> : null}
          {deals.map((deal) => (
            <DealCard
              key={deal.id}
              deal={deal}
              today={today}
              focused={focus === deal.id}
              clawbackEnabled={clawbackEnabled}
              onChange={async () => undefined}
              onEdit={() => setEditing(deal)}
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
            setEditing(null);
          }}
        />
      ) : null}
    </>
  );
}

function scopeFigure(value: string | null | undefined, explanation: string | null | undefined) {
  return {
    label: explanation === labels.pensionOngoingHelp ? labels.pensionOngoing : labels.scopeFigure,
    value,
    explanation,
  };
}

function ongoingFigure(value: string | null | undefined, explanation: string | null | undefined) {
  return {
    label: explanation === labels.pensionOngoingHelp ? labels.pensionOngoing : labels.kind.ongoing_deposits,
    value,
    explanation,
  };
}

function FigureList({
  rows,
}: {
  rows: Array<{ label: string; value: string | null | undefined; explanation?: string | null }>;
}) {
  return (
    <div className="preview">
      {rows.map((row) => (
        <p key={row.label}>
          <span>{row.label}</span>
          <strong>
            {row.value ?? '—'}
            {row.explanation ? <HelpTip text={row.explanation} /> : null}
          </strong>
        </p>
      ))}
    </div>
  );
}

function PreviewCard({ preview }: { preview: Preview }) {
  return (
    <section>
      <h3>{labels.howCalculated}</h3>
      {preview.message ? <p className="preview">{preview.message}</p> : null}
      <FigureList
        rows={[
          scopeFigure(preview.scopeLabel, preview.explanations.scope),
          { label: labels.forecast.trailingGross, value: preview.trailingLabel, explanation: preview.explanations.trailingMonthly ?? labels.trailingHelp },
          { label: labels.forecast.trailingNet, value: preview.trailingNetLabel, explanation: preview.explanations.trailingNet ?? labels.trailingVatOnly },
          { label: labels.annualTrailing, value: preview.trailingAnnualLabel, explanation: preview.explanations.trailingAnnual },
          ongoingFigure(preview.ongoingAnnualLabel, preview.explanations.ongoingAnnual),
          { label: labels.agencyShare, value: preview.agencyShareLabel, explanation: preview.explanations.agencyShare },
          { label: labels.myShare, value: preview.myShareLabel, explanation: preview.explanations.myShare },
          { label: labels.received, value: preview.receivedLabel, explanation: preview.explanations.received },
          { label: labels.remaining, value: preview.remainingLabel, explanation: preview.explanations.remaining },
        ]}
      />
      {preview.raiseLabel ? <p className="meta">{preview.raiseLabel}</p> : null}
      {preview.breakdown.some((line) => line.text !== preview.message) ? (
        <div className="preview">
          {preview.breakdown
            .filter((line) => line.text !== preview.message)
            .map((line) => (
              <p key={line.text}>{line.text}</p>
            ))}
        </div>
      ) : null}
      {preview.entersAum ? null : <p>הסכום לא נכנס לשווי התיק</p>}
    </section>
  );
}

function DealCard({
  deal,
  today,
  focused,
  clawbackEnabled,
  onChange,
  onEdit,
}: {
  deal: Deal;
  today: string;
  focused: boolean;
  clawbackEnabled: boolean;
  onChange: () => Promise<void>;
  onEdit: () => void;
}) {
  const [depositKind, setDepositKind] = useState<DepositChoice>(kindFromDeal(deal));
  const [actualAmount, setActualAmount] = useState(deal.expectedAmount ? String(deal.expectedAmount) : '');
  const [oneTimeAmount, setOneTimeAmount] = useState(deal.oneTimeAmount != null ? String(deal.oneTimeAmount) : '');
  const [monthlyDeposit, setMonthlyDeposit] = useState(deal.monthlyDeposit != null ? String(deal.monthlyDeposit) : '');
  const [calculationBaseAmount, setCalculationBaseAmount] = useState(deal.calculationBaseAmount != null ? String(deal.calculationBaseAmount) : '');
  const [manualAmount, setManualAmount] = useState(deal.manualAmount != null ? String(deal.manualAmount) : '');
  const [note, setNote] = useState(deal.note ?? '');
  const [received, setReceived] = useState('');
  const [leftOn, setLeftOn] = useState(today);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const saveDeal = useAppMutation(
    'saveDeal',
    (input: { path: string; init: RequestInit }) => api<unknown>(input.path, input.init),
    { clientId: deal.clientId },
  );
  const [error, setError] = useState<string | null>(null);
  const clawback = deal.lines.find((line) => line.kind === 'clawback');

  useEffect(() => {
    const quotedAmount = deal.depositType || depositKind !== 'one_time' ? oneTimeAmount || monthlyDeposit : actualAmount;
    if (deal.dealStatus !== 'SUBMITTED' || quotedAmount === '' || !deal.productId) return;
    const handle = window.setTimeout(() => {
      const body: Record<string, unknown> = {
        manufacturerId: deal.manufacturerId,
        productId: deal.productId,
        variantId: deal.variantId,
        ...(deal.dealKindId ? { dealKindId: deal.dealKindId } : {}),
        dealDate: deal.dealDate,
        ...(deal.depositType || depositKind !== 'one_time' ? depositBody(depositKind, oneTimeAmount, monthlyDeposit) : { expectedAmount: actualAmount }),
      };
      if (calculationBaseAmount !== '') body.calculationBaseAmount = calculationBaseAmount;
      if (manualAmount !== '') body.manualAmount = manualAmount;
      api<Preview>('/api/commission/preview', { method: 'POST', body: JSON.stringify(body) })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [actualAmount, calculationBaseAmount, deal, depositKind, manualAmount, monthlyDeposit, oneTimeAmount]);

  async function absorb() {
    setError(null);
    try {
      await saveDeal.mutateAsync({
        path: `/api/deals/${deal.id}/absorb`,
        init: {
          method: 'POST',
          body: JSON.stringify({
            ...(deal.depositType || depositKind !== 'one_time' ? depositBody(depositKind, oneTimeAmount, monthlyDeposit) : { actualAmount }),
            ...(calculationBaseAmount !== '' ? { calculationBaseAmount } : {}),
            ...(manualAmount !== '' ? { manualAmount } : {}),
          }),
        },
      });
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
      if (agorot == null) return;
      await saveDeal.mutateAsync({
        path: `/api/deals/${deal.id}/receipt`,
        init: { method: 'PATCH', body: JSON.stringify({ receivedAgorot: String(agorot) }) },
      });
      setReceived('');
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
      await onChange();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון העזיבה נכשל');
    }
  }

  const chipClass = deal.reconciliationStatus === 'DISCREPANCY' ? 'chip warn' : deal.reconciliationStatus === 'MATCHED' ? 'chip ok' : 'chip';

  return (
    <article id={`deal-${deal.id}`} className={focused ? 'card card-focus rise' : 'card rise'}>
      <div className="row" style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem' }}>
        <strong>{deal.clientName}</strong>
        <span>{formatDate(deal.dealDate)}</span>
      </div>
      <p className="meta">
        {deal.manufacturerName} · {deal.productLabel}
        {deal.variantLabel ? ` · ${deal.variantLabel}` : ''}
        {deal.dealKindLabel ? ` · ${deal.dealKindLabel}` : ''}
        {deal.depositTypeLabel ? (
          <strong>
            {deal.depositTypeLabel}
            {deal.oneTimeAmount != null ? ` ${formatIls(deal.oneTimeAmount)}` : ''}
            {deal.monthlyDeposit != null ? ` · ${formatIls(deal.monthlyDeposit)} ${labels.deposits.monthlyPerMonth}` : ''}
          </strong>
        ) : (
          <strong>{deal.actualAmount != null ? formatIls(deal.actualAmount) : formatIls(deal.expectedAmount)}</strong>
        )}
      </p>
      <div className="chips">
        <span className="chip">{deal.dealStatusLabel}</span>
        <span className={chipClass}>{deal.reconciliationStatusLabel}</span>
        {deal.raiseLabel ? <span className="chip">{deal.raiseLabel}</span> : null}
      </div>
      <FigureList
        rows={[
          scopeFigure(deal.scopeLabel, deal.explanations.scope),
          { label: labels.forecast.trailingGross, value: deal.trailingLabel, explanation: deal.explanations.trailingMonthly ?? labels.trailingHelp },
          { label: labels.forecast.trailingNet, value: deal.trailingNetLabel, explanation: deal.explanations.trailingNet ?? labels.trailingVatOnly },
          { label: labels.annualTrailing, value: deal.trailingAnnualLabel, explanation: deal.explanations.trailingAnnual },
          ongoingFigure(deal.ongoingAnnualLabel, deal.explanations.ongoingAnnual),
          { label: labels.agencyShare, value: deal.agencyShareLabel, explanation: deal.explanations.agencyShare },
          { label: labels.myShare, value: deal.myShareLabel, explanation: deal.explanations.myShare },
          { label: labels.received, value: deal.receivedLabel, explanation: deal.explanations.received },
          { label: labels.remaining, value: deal.remainingLabel, explanation: deal.explanations.remaining },
        ]}
      />
      {deal.breakdown.length > 0 ? (
        <div className="preview">
          <p>{labels.howCalculated}</p>
          {deal.breakdown.map((line) => (
            <p key={line.text}>{line.text}</p>
          ))}
        </div>
      ) : null}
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
          <DepositKindFields
            kind={depositKind}
            onKind={setDepositKind}
            oneTime={deal.depositType ? oneTimeAmount : actualAmount}
            monthly={monthlyDeposit}
            onOneTime={deal.depositType ? setOneTimeAmount : setActualAmount}
            onMonthly={setMonthlyDeposit}
            oneTimeId={deal.depositType ? `one-time-${deal.id}` : `actual-${deal.id}`}
            monthlyId={`monthly-${deal.id}`}
          />
          {deal.showSeparateBase || preview?.showSeparateBase ? (
            <>
              <label htmlFor={`base-${deal.id}`}>{preview?.calculationBaseLabel ?? deal.calculationBaseLabel ?? labels.separateBase}</label>
              <input id={`base-${deal.id}`} inputMode="decimal" value={calculationBaseAmount} onChange={(event) => setCalculationBaseAmount(event.target.value)} />
            </>
          ) : null}
          {deal.requiresManualAmount || preview?.showManualAmount ? (
            <>
              <label htmlFor={`manual-${deal.id}`}>{labels.manualRequired}</label>
              <input id={`manual-${deal.id}`} inputMode="decimal" value={manualAmount} onChange={(event) => setManualAmount(event.target.value)} />
            </>
          ) : null}
          {preview ? <PreviewCard preview={preview} /> : null}
          <button className="btn btn-primary" type="button" onClick={() => void absorb()} disabled={preview ? !preview.ready : false}>
            אשר וקלוט בתיק · {formatIls(Number((deal.depositType || depositKind !== 'one_time' ? oneTimeAmount || monthlyDeposit : actualAmount) || 0))}
          </button>
        </>
      ) : null}
      {deal.reconciliationStatus === 'PENDING_REVIEW' || deal.reconciliationStatus === 'DISCREPANCY' ? (
        <>
          <label htmlFor={`note-${deal.id}`}>הערה</label>
          <textarea id={`note-${deal.id}`} value={note} onChange={(event) => setNote(event.target.value)} />
          <div className="actions">
            <button className="btn btn-ok" type="button" onClick={() => void reconcile('MATCHED')}>
              תואם
            </button>
            <button className="btn btn-danger" type="button" onClick={() => void reconcile('DISCREPANCY')}>
              פער
            </button>
          </div>
        </>
      ) : null}
      {deal.dealStatus !== 'CHURNED' ? (
        <>
          <form onSubmit={saveReceipt}>
            <label htmlFor={`received-${deal.id}`}>{labels.received}</label>
            <input id={`received-${deal.id}`} inputMode="decimal" value={received} onChange={(event) => setReceived(event.target.value)} />
            <button className="btn btn-ghost" type="submit">
              {labels.saveReceipt}
            </button>
          </form>
          {clawbackEnabled ? (
            <form onSubmit={markLeft}>
              <label htmlFor={`left-${deal.id}`}>{labels.leaveDate}</label>
              <input id={`left-${deal.id}`} type="date" value={leftOn} onChange={(event) => setLeftOn(event.target.value)} required />
              <button className="btn btn-danger" type="submit">
                {labels.clientLeft}
              </button>
            </form>
          ) : null}
        </>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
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
  const [dealDate, setDealDate] = useState(deal.dealDate);
  const [depositKind, setDepositKind] = useState<DepositChoice>(kindFromDeal(deal));
  const [expectedAmount, setExpectedAmount] = useState(deal.depositType ? (deal.oneTimeAmount != null ? String(deal.oneTimeAmount) : '') : String(deal.expectedAmount));
  const [monthlyDeposit, setMonthlyDeposit] = useState(deal.monthlyDeposit != null ? String(deal.monthlyDeposit) : '');
  const [calculationBaseAmount, setCalculationBaseAmount] = useState(deal.calculationBaseAmount != null ? String(deal.calculationBaseAmount) : '');
  const [manualAmount, setManualAmount] = useState(deal.manualAmount != null ? String(deal.manualAmount) : '');
  const [actualAmount, setActualAmount] = useState(deal.actualAmount != null ? String(deal.actualAmount) : '');
  const [status, setStatus] = useState(deal.reconciliationStatus);
  const [note, setNote] = useState(deal.note ?? '');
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

  const legacyUntouched =
    deal.legacy &&
    submitted &&
    manufacturerId === deal.manufacturerId &&
    productId === (deal.productId ?? '') &&
    variantId === (deal.variantId ?? '') &&
    dealKindId === (deal.dealKindId ?? '') &&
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
      };
      if (calculationBaseAmount !== '') body.calculationBaseAmount = calculationBaseAmount;
      if (manualAmount !== '') body.manualAmount = manualAmount;
      api<Preview>('/api/commission/preview', { method: 'POST', body: JSON.stringify(body) })
        .then(setPreview)
        .catch(() => setPreview(null));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [calculationBaseAmount, deal.depositType, deal.productType, deal.reconciliationStatus, dealKindId, depositKind, expectedAmount, legacyUntouched, manualAmount, manufacturerId, monthlyDeposit, productId, quoteAmount, quoteDate, submitted, variantId]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const body = submitted
        ? {
            clientId,
            manufacturerId,
            ...(productId ? { productId, variantId: variantId || null } : { productType: deal.productType }),
            ...(dealKindId ? { dealKindId } : {}),
            dealDate,
            ...(deal.depositType || depositKind !== 'one_time' ? depositBody(depositKind, expectedAmount, monthlyDeposit) : { expectedAmount }),
            calculationBaseAmount: calculationBaseAmount === '' ? null : calculationBaseAmount,
            manualAmount: manualAmount === '' ? null : manualAmount,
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
    <Drawer title={submitted ? 'עריכת עסקה שנרשמה' : 'עדכון עסקה שנקלטה'} onClose={onClose}>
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
            <label htmlFor="edit-kind">{labels.dealKind}</label>
            <select id="edit-kind" value={dealKindId} onChange={(event) => setDealKindId(event.target.value)}>
              {kinds.map((kind) => (
                <option key={kind.id} value={kind.id}>
                  {kind.nameHe}
                </option>
              ))}
            </select>
            <label htmlFor="edit-maker">{labels.institution}</label>
            <select id="edit-maker" value={manufacturerId} onChange={(event) => setManufacturerId(event.target.value)} required>
              {manufacturers.map((manufacturer) => (
                <option key={manufacturer.id} value={manufacturer.id}>
                  {manufacturer.nameHe}
                </option>
              ))}
            </select>
            <label htmlFor="edit-product">{labels.products}</label>
            {productId || products.length > 0 ? (
              <select id="edit-product" value={productId} onChange={(event) => { setProductId(event.target.value); setVariantId(''); }} required>
                {products.map((product) => (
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
            <input id="edit-date" type="date" value={dealDate} onChange={(event) => setDealDate(event.target.value)} required />
            <DepositKindFields
              kind={depositKind}
              onKind={setDepositKind}
              oneTime={expectedAmount}
              monthly={monthlyDeposit}
              onOneTime={setExpectedAmount}
              onMonthly={setMonthlyDeposit}
              oneTimeId="edit-expected"
              monthlyId="edit-monthly"
            />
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
        <button className="btn btn-primary" type="submit" disabled={Boolean(preview && !preview.ready)}>
          שמירת עדכון
        </button>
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
