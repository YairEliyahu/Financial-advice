'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { LoadingIndicator } from './LoadingIndicator';
import { useHoldings, useInstitutions, useProducts } from '../hooks/useAppData';
import { useAppMutation } from '../hooks/useAppMutation';
import { labels } from '../../shared/labels';
import { DateField } from './DateField';
import { PendingButton } from './PendingButton';
import { useFormPending } from '../hooks/useFormPending';
import { ProductRemovalPanel } from './ProductRemoval';
import { canTopUpHolding, HoldingTopUpDialog } from './HoldingTopUp';
import { powerOfAttorneyHint } from './PowerOfAttorneyHint';
import { DepositKindFields, type DepositChoice } from './DepositKindFields';
import { HelpTip } from './HelpTip';
import { BalanceChart } from './BalanceChart';
import { api, ApiError } from '../lib/api';
import { formatDate, jerusalemToday, shekelsToAgorot } from '../lib/format';
import type { AssetBalance, ClientAsset, ClientAssetList } from '../lib/types';

const text = labels.assets;

interface CatalogProduct {
  id: string;
  nameHe: string;
  active: boolean;
}

interface CatalogVariant {
  id: string;
  productId: string;
  nameHe: string;
}

interface CatalogInstitution {
  id: string;
  nameHe: string;
}

function percentToRate(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (!/^\d+(\.\d{1,4})?$/.test(trimmed)) {
    throw new Error('דמי הניהול צריכים להיות אחוז בין 0 ל-100');
  }
  const [whole, fraction = ''] = trimmed.split('.');
  const scaled = Number(whole) * 10000 + Number((fraction + '0000').slice(0, 4));
  if (scaled > 100 * 10000) {
    throw new Error('דמי הניהול צריכים להיות אחוז בין 0 ל-100');
  }
  return scaled / 1_000_000;
}

function amountFields(balance: string, kind: DepositChoice, oneTime: string, monthly: string, fee: string) {
  const balanceAgorot = shekelsToAgorot(balance);
  const monthlyDepositAgorot = kind === 'one_time' ? null : shekelsToAgorot(monthly);
  const oneTimeDepositAgorot = kind === 'monthly' ? null : shekelsToAgorot(oneTime);
  const managementFeeRate = percentToRate(fee);
  return {
    ...(balanceAgorot != null ? { balanceAgorot } : {}),
    ...(monthlyDepositAgorot != null ? { monthlyDepositAgorot } : {}),
    ...(oneTimeDepositAgorot != null ? { oneTimeDepositAgorot } : {}),
    ...(managementFeeRate != null ? { managementFeeRate } : {}),
  };
}

export function ClientAssets({ clientId }: { clientId: string }) {
  const holdings = useHoldings(clientId);
  const catalog = useProducts();
  const institutionQuery = useInstitutions();
  const payload = holdings.data ?? null;
  const products = (catalog.data?.products ?? []) as CatalogProduct[];
  const variants = (catalog.data?.variants ?? []) as CatalogVariant[];
  const institutions = (institutionQuery.data?.institutions ?? []) as CatalogInstitution[];
  const saveHolding = useAppMutation('saveHolding', (task: () => Promise<void>) => task(), { clientId });
  const saveBalances = useAppMutation(
    'saveBalances',
    (body: { asOf: string; rows: Array<{ assetId: string; balanceAgorot: number }> }) =>
      api(`/api/clients/${clientId}/balances`, { method: 'POST', body: JSON.stringify(body) }),
    { clientId },
  );
  const [adding, setAdding] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeProducts = products.filter((product) => product.active);
  const canAdd = activeProducts.length > 0 && institutions.length > 0;

  return (
    <section className="asset-section" aria-labelledby="client-assets-title">
      <div className="asset-head">
        <h3 id="client-assets-title">{text.section}</h3>
        <button
          className="btn btn-secondary"
          type="button"
          disabled={!canAdd}
          aria-expanded={adding}
          aria-controls="new-asset-form"
          onClick={() => setAdding((value) => !value)}
        >
          {text.add}
        </button>
        <button className="btn btn-secondary" type="button" aria-expanded={updating} onClick={() => setUpdating((value) => !value)}>
          {text.updateAll}
        </button>
      </div>
      {payload ? (
        <div className="asset-totals">
          <div className="asset-total">
            <span>{text.managedTotal}</span>
            <strong>
              {payload.totals.managedLabel}
              <HelpTip text={payload.totals.managedExplanation} />
            </strong>
          </div>
          <div className="asset-total">
            <span>{text.externalTotal}</span>
            <strong>
              {payload.totals.externalLabel}
              <HelpTip text={payload.totals.externalExplanation} />
            </strong>
          </div>
          {payload.totals.outsideAgorot > 0 ? (
            <div className="asset-total" data-testid="outside-total">
              <span>{text.outsideTotal}</span>
              <strong>
                {payload.totals.outsideLabel}
                <HelpTip text={payload.totals.outsideExplanation} />
              </strong>
            </div>
          ) : null}
        </div>
      ) : null}
      {payload && payload.assets.some((asset) => asset.history.some((reading) => reading.balanceAgorot != null)) ? (
        <BalanceChart
          totalLabel={text.chartTotal}
          chartTitle={text.chart}
          changeLabel={text.quarterChange}
          emptyLabel={text.noPriorQuarter}
          series={payload.assets
            .filter((asset) => asset.status !== 'closed')
            .map((asset) => ({
              id: asset.id,
              label: `${asset.productName} · ${asset.institutionName}`,
              history: asset.history.map((reading) => ({ asOf: reading.asOf, balanceAgorot: reading.balanceAgorot })),
            }))}
        />
      ) : null}
      {updating ? (
        <BalanceUpdateForm
          assets={(payload?.assets ?? []).filter((asset) => asset.status === 'active')}
          pending={saveBalances.isPending}
          onCancel={() => setUpdating(false)}
          onSubmit={async (body) => {
            setError(null);
            try {
              await saveBalances.mutateAsync(body);
              setUpdating(false);
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : 'עדכון היתרות נכשל');
            }
          }}
        />
      ) : null}
      {holdings.isPending || catalog.isPending ? <LoadingIndicator /> : null}
      {error || holdings.error ? <p className="error">{error ?? (holdings.error instanceof Error ? holdings.error.message : '')}</p> : null}
      {!catalog.isPending && !institutionQuery.isPending && !canAdd ? <p className="muted">{text.missingCatalog}</p> : null}
      {adding && canAdd ? (
        <AssetForm
          products={activeProducts}
          variants={variants}
          institutions={institutions}
          submitLabel={text.add}
          onCancel={() => setAdding(false)}
          onSubmit={async (body) => {
            await saveHolding.mutateAsync(() => api(`/api/clients/${clientId}/assets`, { method: 'POST', body: JSON.stringify(body) }).then(() => undefined));
            setAdding(false);
          }}
        />
      ) : null}
      {payload && payload.assets.length === 0 ? <p className="empty">{text.empty}</p> : null}
      <HoldingGroups
        clientId={clientId}
        assets={payload?.assets ?? []}
        products={products}
        variants={variants}
        institutions={institutions}
        save={(clientTask) => saveHolding.mutateAsync(clientTask)}
        refresh={() => holdings.refetch()}
      />
    </section>
  );
}

function BalanceUpdateForm({
  assets,
  pending,
  onCancel,
  onSubmit,
}: {
  assets: ClientAsset[];
  pending: boolean;
  onCancel: () => void;
  onSubmit: (body: { asOf: string; rows: Array<{ assetId: string; balanceAgorot: number }> }) => Promise<void>;
}) {
  const [asOf, setAsOf] = useState(jerusalemToday());
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const rows = assets.flatMap((asset) => {
        const raw = amounts[asset.id]?.trim() ?? '';
        if (!raw) return [];
        const balanceAgorot = shekelsToAgorot(raw);
        if (balanceAgorot == null) return [];
        return [{ assetId: asset.id, balanceAgorot }];
      });
      if (!asOf) throw new Error('צריך תאריך עדכון');
      if (rows.length === 0) throw new Error(text.blankUnchanged);
      await onSubmit({ asOf, rows });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'עדכון היתרות נכשל');
    }
  }

  return (
    <form className="card" onSubmit={(event) => void submit(event)} aria-label={text.updateAll}>
      <p className="muted">{text.blankUnchanged}</p>
      <label htmlFor="balances-asof">{text.asOf}</label>
      <DateField id="balances-asof" max={jerusalemToday()} value={asOf} onChange={setAsOf} />
      {assets.map((asset) => (
        <div key={asset.id}>
          <label htmlFor={`balance-${asset.id}`}>
            {asset.productName} · {asset.institutionName}
            {asset.policyNumber ? ` · ${asset.policyNumber}` : ''} ({asset.current?.balanceLabel ?? text.noAmount})
          </label>
          <input
            id={`balance-${asset.id}`}
            inputMode="decimal"
            value={amounts[asset.id] ?? ''}
            onChange={(event) => setAmounts((current) => ({ ...current, [asset.id]: event.target.value }))}
          />
        </div>
      ))}
      {error ? <p className="error">{error}</p> : null}
      <div className="actions">
        <button className="btn btn-ghost" type="button" onClick={onCancel}>
          {text.cancel}
        </button>
        <PendingButton className="btn btn-primary" type="submit" pending={pending}>
          {text.saveAll}
        </PendingButton>
      </div>
    </form>
  );
}

function HoldingGroups({
  clientId,
  assets,
  products,
  variants,
  institutions,
  save,
  refresh,
}: {
  clientId: string;
  assets: ClientAsset[];
  products: CatalogProduct[];
  variants: CatalogVariant[];
  institutions: CatalogInstitution[];
  save: (task: () => Promise<void>) => Promise<unknown>;
  refresh: () => Promise<unknown>;
}) {
  const total = assets.reduce((sum, asset) => sum + (asset.current?.balanceAgorot ?? 0), 0);
  const companies = new Map<string, ClientAsset[]>();
  for (const asset of assets) {
    const rows = companies.get(asset.institutionName) ?? [];
    rows.push(asset);
    companies.set(asset.institutionName, rows);
  }
  return (
    <div className="holding-groups">
      {[...companies.entries()].map(([company, rows]) => {
        const companyTotal = rows.reduce((sum, asset) => sum + (asset.current?.balanceAgorot ?? 0), 0);
        const productsInCompany = new Map<string, ClientAsset[]>();
        for (const asset of rows) {
          const group = productsInCompany.get(asset.productName) ?? [];
          group.push(asset);
          productsInCompany.set(asset.productName, group);
        }
        return (
          <section key={company} className="holding-company">
            <h4>
              {company}
              <span className="meta">
                {' '}
                {formatAgorotLabel(companyTotal)} · {shareLabel(companyTotal, total)}
              </span>
            </h4>
            {[...productsInCompany.entries()].map(([productName, productRows]) => {
              const productTotal = productRows.reduce((sum, asset) => sum + (asset.current?.balanceAgorot ?? 0), 0);
              return (
                <div key={productName}>
                  <p className="asset-meta">
                    {productName} · {formatAgorotLabel(productTotal)} · {shareLabel(productTotal, total)}
                  </p>
                  <div className="asset-grid">
                    {productRows.map((asset) => (
                      <AssetCard
                        key={asset.id}
                        clientId={clientId}
                        asset={asset}
                        products={products.filter((product) => product.active || product.id === asset.productId)}
                        variants={variants}
                        institutions={institutions}
                        save={save}
                        refresh={refresh}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

function formatAgorotLabel(agorot: number): string {
  return new Intl.NumberFormat('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(agorot / 100);
}

function shareLabel(part: number, total: number): string {
  if (total <= 0) return '0%';
  return `${new Intl.NumberFormat('he-IL', { maximumFractionDigits: 1 }).format((part / total) * 100)}%`;
}

function AssetCard({
  clientId,
  asset,
  products,
  variants,
  institutions,
  save,
  refresh,
}: {
  clientId: string;
  asset: ClientAsset;
  products: CatalogProduct[];
  variants: CatalogVariant[];
  institutions: CatalogInstitution[];
  save: (task: () => Promise<void>) => Promise<unknown>;
  refresh: () => Promise<unknown>;
}) {
  const [mode, setMode] = useState<'balance' | 'edit' | 'close' | 'delete' | 'topup' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const history = [...asset.history].sort((left, right) => (left.asOf < right.asOf ? -1 : 1));
  const listed = [...history].reverse();
  const amounts = history.map((point) => point.balanceAgorot).filter((value): value is number => value != null);
  const max = Math.max(...amounts, 1);

  async function run(task: () => Promise<void>) {
    setError(null);
    try {
      await save(task);
      setMode(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'השמירה נכשלה');
    }
  }

  return (
    <article className="asset-card">
      <header>
        <div>
          <h4>{asset.productName}</h4>
          <p className="asset-meta">
            {asset.institutionName}
            {asset.variantName ? ` · ${asset.variantName}` : ''}
            {asset.trackName ? ` · ${asset.trackName}` : ''}
            {asset.investmentTrackName ? ` · ${asset.investmentTrackName}` : ''}
          </p>
        </div>
        <span className="asset-flags">
          {asset.powerOfAttorney ? (
            <span className="chip poa" data-testid="power-of-attorney-badge">
              {labels.clientProducts.powerOfAttorney}
            </span>
          ) : null}
          <span className={asset.status === 'active' ? 'chip ok' : asset.status === 'transferred' ? 'chip transferred' : 'chip'}>
            {asset.statusLabel}
          </span>
        </span>
      </header>
      {asset.powerOfAttorney ? (
        <p className="poa-hint" data-testid="power-of-attorney-hint">
          {powerOfAttorneyHint(asset)}
        </p>
      ) : null}
      <p className="asset-balance">{asset.current?.balanceLabel ?? (asset.amountOptional ? text.noAmount : text.noUpdate)}</p>
      <p className="asset-meta">
        {asset.managedLabel}
        {asset.current ? ` · ${text.lastUpdate} ${formatDate(asset.current.asOf)}` : ''}
        {asset.current?.monthlyDepositLabel ? ` · ${text.monthlyDeposit} ${asset.current.monthlyDepositLabel}` : ''}
        {asset.current?.oneTimeDepositLabel ? ` · ${text.oneTimeDeposit} ${asset.current.oneTimeDepositLabel}` : ''}
        {asset.current?.managementFeeLabel ? ` · ${text.fee} ${asset.current.managementFeeLabel}` : ''}
      </p>
      <p className="asset-meta">
        {text.openedOn} {formatDate(asset.openedOn)}
        {asset.closedOn ? ` · ${text.closedOn} ${formatDate(asset.closedOn)}` : ''}
        {asset.depositKind ? ` · ${text.depositKind}: ${text.depositKinds[asset.depositKind]}` : ''}
      </p>
      {amounts.length > 0 ? (
        <div className="history-chart" aria-hidden="true">
          {history.map((point) => (
            <span
              key={point.id}
              style={{ height: `${Math.max(8, ((point.balanceAgorot ?? 0) / max) * 100)}%` }}
              title={point.balanceLabel ?? text.noAmount}
            />
          ))}
        </div>
      ) : null}
      {listed.length > 0 ? (
        <ul className="history-list" aria-label={text.history}>
          {listed.map((point) => (
            <HistoryRow key={point.id} point={point} />
          ))}
        </ul>
      ) : (
        <p className="muted">{text.noUpdate}</p>
      )}
      <div className="actions">
        {canTopUpHolding(asset) ? (
          <button className="btn btn-secondary" type="button" onClick={() => setMode('topup')}>
            {text.topUp}
          </button>
        ) : null}
        {asset.status !== 'closed' ? (
          <button className="btn btn-secondary" type="button" onClick={() => setMode(mode === 'balance' ? null : 'balance')}>
            {text.updateBalance}
          </button>
        ) : null}
        <button className="btn btn-ghost" type="button" onClick={() => setMode(mode === 'edit' ? null : 'edit')}>
          {text.edit}
        </button>
        {asset.status !== 'closed' ? (
          <>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(mode === 'close' ? null : 'close')}>
              {text.close}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setMode(mode === 'delete' ? null : 'delete')}>
              {text.deleteMistake}
            </button>
          </>
        ) : (
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => run(() => api(`/api/assets/${asset.id}/restore`, { method: 'POST' }).then(() => undefined))}
          >
            {text.restoreAsset}
          </button>
        )}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {mode === 'balance' ? (
        <BalanceForm
          amountOptional={asset.amountOptional}
          onCancel={() => setMode(null)}
          onSubmit={(body) => run(() => api(`/api/assets/${asset.id}/balances`, { method: 'POST', body: JSON.stringify(body) }).then(() => undefined))}
        />
      ) : null}
      {mode === 'edit' ? (
        <AssetForm
          products={products}
          variants={variants}
          institutions={institutions}
          asset={asset}
          submitLabel={labels.save}
          onCancel={() => setMode(null)}
          onSubmit={(body) => run(() => api(`/api/assets/${asset.id}`, { method: 'PATCH', body: JSON.stringify(body) }).then(() => undefined))}
        />
      ) : null}
      {mode === 'close' ? (
        <ProductRemovalPanel
          assetId={asset.id}
          openedOn={asset.openedOn}
          allowDelete={false}
          onCancel={() => setMode(null)}
          onClosed={() => run(async () => undefined)}
          onDeleted={() => run(async () => undefined)}
        />
      ) : null}
      {mode === 'delete' ? (
        <ProductRemovalPanel
          assetId={asset.id}
          openedOn={asset.openedOn}
          startWithDelete
          onCancel={() => setMode(null)}
          onClosed={() => run(async () => undefined)}
          onDeleted={() => run(async () => undefined)}
        />
      ) : null}
      {mode === 'topup' ? (
        <HoldingTopUpDialog
          clientId={clientId}
          asset={asset}
          onClose={() => setMode(null)}
          onSaved={async () => {
            await save(async () => undefined);
            await refresh();
          }}
        />
      ) : null}
    </article>
  );
}

function HistoryRow({ point }: { point: AssetBalance }) {
  return (
    <li>
      <span>{formatDate(point.asOf)}</span>
      <span>
        {point.balanceLabel ?? text.noAmount}
        {point.monthlyDepositLabel ? ` · ${point.monthlyDepositLabel}` : ''}
        {point.oneTimeDepositLabel ? ` · ${point.oneTimeDepositLabel}` : ''}
      </span>
    </li>
  );
}

function AssetForm({
  products,
  variants,
  institutions,
  asset,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  products: CatalogProduct[];
  variants: CatalogVariant[];
  institutions: CatalogInstitution[];
  asset?: ClientAsset;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!asset) formRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [asset]);
  const [productId, setProductId] = useState(asset?.productId ?? '');
  const [variantId, setVariantId] = useState(asset?.variantId ?? '');
  const [institutionId, setInstitutionId] = useState(asset?.institutionId ?? '');
  const [trackName, setTrackName] = useState(asset?.trackName ?? '');
  const [managedByMe, setManagedByMe] = useState(asset?.managedByMe ?? true);
  const [openedOn, setOpenedOn] = useState(asset?.openedOn ?? jerusalemToday());
  const [status, setStatus] = useState<'active' | 'transferred'>(asset?.status === 'transferred' ? 'transferred' : 'active');
  const [asOf, setAsOf] = useState(asset?.openedOn ?? jerusalemToday());
  const [balance, setBalance] = useState('');
  const [depositKind, setDepositKind] = useState<DepositChoice>('both');
  const [oneTime, setOneTime] = useState('');
  const [deposit, setDeposit] = useState('');
  const [fee, setFee] = useState('');
  const [error, setError] = useState<string | null>(null);
  const gate = useFormPending();
  const product = products.find((item) => item.id === productId);
  const productVariants = variants.filter((item) => item.productId === productId);
  const risks = product?.nameHe.trim() === 'סיכונים';

  async function submit(event: FormEvent) {
    event.preventDefault();
    await gate.run(async () => {
    setError(null);
    try {
      if (asset) {
        await onSubmit({
          productId,
          institutionId,
          variantId: variantId || null,
          trackName: trackName.trim() || null,
          managedByMe,
          openedOn,
          ...(asset.status !== 'closed' ? { status } : {}),
        });
        return;
      }
      const amounts = amountFields(balance, depositKind, oneTime, deposit, fee);
      if (!risks && !('balanceAgorot' in amounts)) {
        throw new Error('צריך להזין יתרה. במוצר סיכונים אפשר בלי סכום.');
      }
      await onSubmit({
        productId,
        institutionId,
        variantId: variantId || null,
        trackName: trackName.trim() || null,
        managedByMe,
        openedOn,
        ...amounts,
        ...(Object.keys(amounts).length > 0 ? { asOf } : {}),
      });
    } catch (caught) {
      setError(caught instanceof ApiError || caught instanceof Error ? caught.message : 'השמירה נכשלה');
    }
    });
  }

  return (
    <form
      id={asset ? undefined : 'new-asset-form'}
      ref={asset ? undefined : formRef}
      className="asset-form"
      onSubmit={(event) => void submit(event)}
    >
      <label htmlFor={`product-${asset?.id ?? 'new'}`}>{text.product}</label>
      <select
        id={`product-${asset?.id ?? 'new'}`}
        value={productId}
        required
        onChange={(event) => {
          setProductId(event.target.value);
          setVariantId('');
        }}
      >
        <option value="">{text.chooseProduct}</option>
        {products.map((item) => (
          <option key={item.id} value={item.id}>
            {item.nameHe}
          </option>
        ))}
      </select>
      {risks ? <p className="muted">{text.risksHint}</p> : null}
      {productVariants.length > 0 ? (
        <>
          <label htmlFor={`variant-${asset?.id ?? 'new'}`}>{text.variant}</label>
          <select id={`variant-${asset?.id ?? 'new'}`} value={variantId} onChange={(event) => setVariantId(event.target.value)}>
            <option value="">{text.noVariant}</option>
            {productVariants.map((item) => (
              <option key={item.id} value={item.id}>
                {item.nameHe}
              </option>
            ))}
          </select>
        </>
      ) : null}
      <label htmlFor={`company-${asset?.id ?? 'new'}`}>{text.company}</label>
      <select id={`company-${asset?.id ?? 'new'}`} value={institutionId} required onChange={(event) => setInstitutionId(event.target.value)}>
        <option value="">{text.chooseCompany}</option>
        {institutions.map((item) => (
          <option key={item.id} value={item.id}>
            {item.nameHe}
          </option>
        ))}
      </select>
      <label htmlFor={`track-${asset?.id ?? 'new'}`}>{text.track}</label>
      <input id={`track-${asset?.id ?? 'new'}`} value={trackName} onChange={(event) => setTrackName(event.target.value)} />
      <label htmlFor={`opened-${asset?.id ?? 'new'}`}>{text.openedOn}</label>
      <DateField
        id={`opened-${asset?.id ?? 'new'}`}
        max={jerusalemToday()}
        value={openedOn}
        required
        onChange={setOpenedOn}
      />
      <label className="check">
        <input type="checkbox" checked={managedByMe} onChange={(event) => setManagedByMe(event.target.checked)} />
        {text.managed}
      </label>
      {asset && asset.status !== 'closed' ? (
        <>
          <label htmlFor={`status-${asset.id}`}>{labels.clientsPage.status}</label>
          <select id={`status-${asset.id}`} value={status} onChange={(event) => setStatus(event.target.value as 'active' | 'transferred')}>
            <option value="active">{text.status.active}</option>
            <option value="transferred">{text.status.transferred}</option>
          </select>
        </>
      ) : null}
      {!asset ? (
        <>
          <label htmlFor="asset-asof">{text.asOf}</label>
          <DateField id="asset-asof" max={jerusalemToday()} value={asOf} onChange={setAsOf} />
          <label htmlFor="asset-balance">{text.balance}</label>
          <input id="asset-balance" inputMode="decimal" value={balance} onChange={(event) => setBalance(event.target.value)} />
          <DepositKindFields
            kind={depositKind}
            onKind={setDepositKind}
            oneTime={oneTime}
            monthly={deposit}
            onOneTime={setOneTime}
            onMonthly={setDeposit}
            oneTimeId="asset-one-time"
            monthlyId="asset-deposit"
          />
          <label htmlFor="asset-fee">{text.fee}</label>
          <input id="asset-fee" inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} />
        </>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      <div className="actions">
        <button className="btn btn-ghost" type="button" onClick={onCancel}>
          {text.cancel}
        </button>
        <PendingButton className="btn btn-primary" type="submit" pending={gate.pending}>
          {submitLabel}
        </PendingButton>
      </div>
    </form>
  );
}

function BalanceForm({
  amountOptional,
  onCancel,
  onSubmit,
}: {
  amountOptional: boolean;
  onCancel: () => void;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
}) {
  const [asOf, setAsOf] = useState(jerusalemToday());
  const [balance, setBalance] = useState('');
  const [depositKind, setDepositKind] = useState<DepositChoice>('both');
  const [oneTime, setOneTime] = useState('');
  const [deposit, setDeposit] = useState('');
  const [fee, setFee] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fieldId = useId();
  const gate = useFormPending();

  async function submit(event: FormEvent) {
    event.preventDefault();
    await gate.run(async () => {
    setError(null);
    try {
      const amounts = amountFields(balance, depositKind, oneTime, deposit, fee);
      if (Object.keys(amounts).length === 0) {
        throw new Error(amountOptional ? 'צריך תאריך ולפחות שדה אחד לעדכון' : 'צריך להזין יתרה, הפקדה או דמי ניהול');
      }
      await onSubmit({ asOf, ...amounts });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'השמירה נכשלה');
    }
    });
  }

  return (
    <form className="asset-form" onSubmit={(event) => void submit(event)}>
      {amountOptional ? <p className="muted">{text.risksHint}</p> : null}
      <label htmlFor={`${fieldId}-date`}>{text.asOf}</label>
      <DateField id={`${fieldId}-date`} max={jerusalemToday()} value={asOf} required onChange={setAsOf} />
      <label htmlFor={`${fieldId}-amount`}>{text.balance}</label>
      <input id={`${fieldId}-amount`} inputMode="decimal" value={balance} onChange={(event) => setBalance(event.target.value)} />
      <DepositKindFields
        kind={depositKind}
        onKind={setDepositKind}
        oneTime={oneTime}
        monthly={deposit}
        onOneTime={setOneTime}
        onMonthly={setDeposit}
        oneTimeId={`${fieldId}-one-time`}
        monthlyId={`${fieldId}-deposit`}
      />
      <label htmlFor={`${fieldId}-fee`}>{text.fee}</label>
      <input id={`${fieldId}-fee`} inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} />
      {error ? <p className="error">{error}</p> : null}
      <div className="actions">
        <button className="btn btn-ghost" type="button" onClick={onCancel}>
          {text.cancel}
        </button>
        <PendingButton className="btn btn-primary" type="submit" pending={gate.pending}>
          {text.saveBalance}
        </PendingButton>
      </div>
    </form>
  );
}
