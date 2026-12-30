'use client';

import { ChevronDown, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { labels } from '../../shared/labels';
import { useDealKinds, useHoldings, useInstitutions, useInvestmentTracks, useProducts } from '../hooks/useAppData';
import { api } from '../lib/api';
import { jerusalemToday, shekelsToAgorot } from '../lib/format';
import type { ClientAsset } from '../lib/types';
import { DealKindFields } from './DealKindFields';
import { DateField } from './DateField';
import { APPOINTMENT_KIND, FOUR_SEASONS_KIND, isAppointmentKind } from '../../shared/appointment';
import { HelpTip } from './HelpTip';
import { Drawer } from './Drawer';
import { ProductRemovalDialog } from './ProductRemoval';
import { powerOfAttorneyHint } from './PowerOfAttorneyHint';
import { useAppMutation } from '../hooks/useAppMutation';

const text = labels.clientProducts;

export interface ProductDraft {
  key: string;
  assetId?: string;
  institutionId: string;
  productId: string;
  policyNumber: string;
  investmentTrackId: string;
  balance: string;
  monthly: string;
  oneTime: string;
  joinedOn: string;
  newGathering: boolean;
  powerOfAttorney: boolean;
  dealKindId: string;
  inheritanceOrigin: string;
  locked: boolean;
  openedOn: string;
}

export interface ProductRowError {
  index: number;
  message: string;
}

interface Preview {
  trailingLabel: string | null;
  trailingHelp: string;
  missingTrailing: boolean;
  scopeLabel: string | null;
  scopeHelp: string;
  message: string | null;
}

function agorotInput(value: number | null | undefined): string {
  if (value == null) return '';
  const whole = Math.trunc(value / 100);
  const fraction = String(Math.abs(value % 100)).padStart(2, '0');
  return fraction === '00' ? String(whole) : `${whole}.${fraction}`;
}

export function draftFromAsset(asset: ClientAsset): ProductDraft {
  return {
    key: asset.id,
    assetId: asset.id,
    institutionId: asset.institutionId,
    productId: asset.productId,
    policyNumber: asset.policyNumber ?? '',
    investmentTrackId: asset.investmentTrackId ?? '',
    balance: agorotInput(asset.current?.balanceAgorot),
    monthly: agorotInput(asset.current?.monthlyDepositAgorot),
    oneTime: agorotInput(asset.current?.oneTimeDepositAgorot),
    joinedOn: asset.openedOn,
    newGathering: false,
    powerOfAttorney: asset.powerOfAttorney === true,
    dealKindId: asset.dealKindId ?? '',
    inheritanceOrigin: asset.inheritanceOrigin ?? '',
    locked: true,
    openedOn: asset.openedOn,
  };
}

export function emptyDraft(): ProductDraft {
  return {
    key: crypto.randomUUID(),
    institutionId: '',
    productId: '',
    policyNumber: '',
    investmentTrackId: '',
    balance: '',
    monthly: '',
    oneTime: '',
    joinedOn: '',
    newGathering: false,
    powerOfAttorney: false,
    dealKindId: '',
    inheritanceOrigin: '',
    locked: false,
    openedOn: jerusalemToday(),
  };
}

export function productsPayload(rows: ProductDraft[]) {
  return rows.map((row) => {
    const balance = row.balance.trim() ? shekelsToAgorot(row.balance) : null;
    const monthly = row.monthly.trim() ? shekelsToAgorot(row.monthly) : null;
    const oneTime = row.oneTime.trim() ? shekelsToAgorot(row.oneTime) : null;
    return {
      ...(row.assetId ? { assetId: row.assetId } : {}),
      institutionId: row.institutionId,
      productId: row.productId,
      policyNumber: row.policyNumber.trim() || null,
      investmentTrackId: row.investmentTrackId || null,
      balanceAgorot: balance,
      monthlyDepositAgorot: monthly,
      oneTimeDepositAgorot: oneTime,
      joinedOn: row.joinedOn || null,
      newGathering: row.locked || row.powerOfAttorney ? false : row.newGathering,
      powerOfAttorney: row.powerOfAttorney,
      ...(row.dealKindId ? { dealKindId: row.dealKindId } : {}),
      ...(row.inheritanceOrigin ? { inheritanceOrigin: row.inheritanceOrigin } : {}),
    };
  });
}

function ProductRow({
  row,
  index,
  error,
  institutions,
  products,
  tracks,
  kinds,
  onChange,
  onRemove,
}: {
  row: ProductDraft;
  index: number;
  error?: string;
  institutions: Array<{ id: string; nameHe: string; manufacturerType?: string | null; institutionTypeName?: string | null }>;
  products: Array<{ id: string; nameHe: string; active: boolean; allowsInvestmentTrack?: boolean }>;
  tracks: Array<{ id: string; nameHe: string }>;
  kinds: Array<{ id: string; nameHe: string }>;
  onChange: (next: ProductDraft) => void;
  onRemove: () => void;
}) {
  const base = useId();
  const [open, setOpen] = useState(!row.locked);
  const [preview, setPreview] = useState<Preview | null>(null);
  const product = products.find((item) => item.id === row.productId);
  const risks = product?.nameHe.trim() === 'סיכונים';
  const choices = products.filter((item) => item.active || item.id === row.productId);

  useEffect(() => {
    if (!row.institutionId || !row.productId || !row.balance.trim()) {
      setPreview(null);
      return;
    }
    let balance: number | null;
    let monthly: number | null;
    let oneTime: number | null;
    try {
      balance = shekelsToAgorot(row.balance);
      monthly = row.monthly.trim() ? shekelsToAgorot(row.monthly) : null;
      oneTime = row.oneTime.trim() ? shekelsToAgorot(row.oneTime) : null;
    } catch {
      setPreview(null);
      return;
    }
    const handle = window.setTimeout(() => {
      void api<{ preview: Preview }>('/api/clients/product-preview', {
        method: 'POST',
        body: JSON.stringify({
          ...(row.assetId ? { assetId: row.assetId } : {}),
          institutionId: row.institutionId,
          productId: row.productId,
          balanceAgorot: balance,
          monthlyDepositAgorot: monthly,
          oneTimeDepositAgorot: oneTime,
          joinedOn: row.joinedOn || null,
          newGathering: row.locked || row.powerOfAttorney ? false : row.newGathering,
          powerOfAttorney: row.powerOfAttorney,
          ...(row.dealKindId ? { dealKindId: row.dealKindId } : {}),
          ...(row.inheritanceOrigin ? { inheritanceOrigin: row.inheritanceOrigin } : {}),
        }),
      })
        .then((payload) => setPreview(payload.preview))
        .catch(() => setPreview(null));
    }, 250);
    return () => window.clearTimeout(handle);
  }, [row.institutionId, row.productId, row.balance, row.monthly, row.oneTime, row.joinedOn, row.newGathering, row.powerOfAttorney, row.assetId, row.locked, row.dealKindId, row.inheritanceOrigin]);

  useEffect(() => {
    if (error) setOpen(true);
  }, [error]);

  const company = institutions.find((item) => item.id === row.institutionId);
  const companyName = company?.nameHe;
  const summary = [product?.nameHe, companyName].filter(Boolean).join(' · ');
  return (
    <article className={open ? 'product-row' : 'product-row is-collapsed'} aria-label={`מוצר ${index + 1}`}>
      <div className="product-row-head">
        <button
          className="product-accordion"
          type="button"
          aria-expanded={open}
          aria-controls={`${base}-body`}
          aria-label={`${open ? text.collapseProduct : text.expandProduct} ${index + 1}`}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="product-accordion-title">
            <strong>
              {text.section} {index + 1}
            </strong>
            {summary ? <span className="muted">{summary}</span> : null}
            {row.powerOfAttorney ? (
              <span className="chip poa" data-testid="power-of-attorney-badge">
                {text.powerOfAttorney}
              </span>
            ) : null}
            {kinds.find((kind) => kind.id === row.dealKindId)?.nameHe ? (
              <span className="chip" data-testid="deal-kind-badge">
                {kinds.find((kind) => kind.id === row.dealKindId)?.nameHe}
                {row.inheritanceOrigin ? ` · ${row.inheritanceOrigin}` : ''}
              </span>
            ) : null}
          </span>
          <ChevronDown className="product-accordion-chevron" aria-hidden="true" size={18} />
        </button>
        <button className="btn btn-ghost icon-btn" type="button" aria-label={text.remove} onClick={onRemove}>
          <Trash2 aria-hidden="true" size={18} />
        </button>
      </div>
      <div className="product-row-body" id={`${base}-body`} hidden={!open}>
      <label htmlFor={`${base}-company`}>{text.company}</label>
      <select
        id={`${base}-company`}
        value={row.institutionId}
        required
        onChange={(event) => onChange({ ...row, institutionId: event.target.value })}
      >
        <option value="">{text.chooseCompany}</option>
        {institutions.map((item) => (
          <option key={item.id} value={item.id}>
            {item.nameHe}
          </option>
        ))}
      </select>
      <label htmlFor={`${base}-product`}>{text.product}</label>
      <select
        id={`${base}-product`}
        value={row.productId}
        required
        onChange={(event) => onChange({ ...row, productId: event.target.value })}
      >
        <option value="">{text.chooseProduct}</option>
        {choices.map((item) => (
          <option key={item.id} value={item.id}>
            {item.nameHe}
          </option>
        ))}
      </select>
      {product?.allowsInvestmentTrack ? (
        <>
          <label htmlFor={`${base}-track`}>{labels.investmentTrack}</label>
          <select
            id={`${base}-track`}
            value={row.investmentTrackId}
            onChange={(event) => onChange({ ...row, investmentTrackId: event.target.value })}
          >
            <option value="">{labels.noInvestmentTrack}</option>
            {tracks.map((track) => (
              <option key={track.id} value={track.id}>{track.nameHe}</option>
            ))}
          </select>
        </>
      ) : null}
      <label htmlFor={`${base}-policy`}>{text.policy}</label>
      <input id={`${base}-policy`} value={row.policyNumber} onChange={(event) => onChange({ ...row, policyNumber: event.target.value })} />
      <label htmlFor={`${base}-balance`}>{text.balance}</label>
      <input
        id={`${base}-balance`}
        inputMode="decimal"
        required={!risks}
        value={row.balance}
        onChange={(event) => onChange({ ...row, balance: event.target.value })}
      />
      <label htmlFor={`${base}-monthly`}>{text.monthly}</label>
      <input
        id={`${base}-monthly`}
        inputMode="decimal"
        value={row.monthly}
        onChange={(event) => onChange({ ...row, monthly: event.target.value })}
      />
      <label htmlFor={`${base}-once`}>{text.oneTime}</label>
      <input
        id={`${base}-once`}
        inputMode="decimal"
        value={row.oneTime}
        onChange={(event) => onChange({ ...row, oneTime: event.target.value })}
      />
      <label htmlFor={`${base}-joined`}>{text.joined}</label>
      <DateField id={`${base}-joined`} max={jerusalemToday()} value={row.joinedOn} onChange={(joinedOn) => onChange({ ...row, joinedOn })} />
      <DealKindFields
        kinds={kinds}
        dealKindId={row.dealKindId}
        inheritanceOrigin={row.inheritanceOrigin}
        requiredKind={false}
        onDealKindId={(dealKindId) => {
          const name = kinds.find((kind) => kind.id === dealKindId)?.nameHe;
          const appointment = name === APPOINTMENT_KIND || name === FOUR_SEASONS_KIND;
          onChange({
            ...row,
            dealKindId,
            inheritanceOrigin: name === FOUR_SEASONS_KIND ? row.inheritanceOrigin : '',
            ...(appointment ? { newGathering: false, powerOfAttorney: false } : {}),
          });
        }}
        onInheritanceOrigin={(inheritanceOrigin) => onChange({ ...row, inheritanceOrigin })}
        kindId={`${base}-kind`}
        originName={`${base}-inheritance`}
        productNameHe={product?.nameHe ?? null}
      />
      <div className="switch-row">
        <button
          type="button"
          role="switch"
          className={row.newGathering ? 'switch on' : 'switch'}
          aria-checked={row.newGathering}
          aria-label={text.gathering}
          disabled={row.locked || row.powerOfAttorney || isAppointmentKind(kinds.find((kind) => kind.id === row.dealKindId)?.nameHe)}
          onClick={() => onChange({ ...row, newGathering: !row.newGathering, powerOfAttorney: false })}
        >
          <span />
        </button>
        <span>{row.newGathering ? text.gathering : text.existing}</span>
      </div>
      <div className="switch-row">
        <button
          type="button"
          role="switch"
          className={row.powerOfAttorney ? 'switch on' : 'switch'}
          aria-checked={row.powerOfAttorney}
          aria-label={text.powerOfAttorney}
          onClick={() => onChange({ ...row, powerOfAttorney: !row.powerOfAttorney, newGathering: false })}
        >
          <span />
        </button>
        <span>
          {text.powerOfAttorney}
          <HelpTip text={text.powerOfAttorneyHelp} label="הסבר על ייפוי כוח" />
        </span>
        {row.powerOfAttorney ? <span className="chip poa">{text.powerOfAttorney}</span> : null}
      </div>
      {row.powerOfAttorney && row.institutionId ? (
        <p className="poa-hint" data-testid="power-of-attorney-hint">
          {powerOfAttorneyHint(company ?? {})}
        </p>
      ) : null}
      {preview ? (
        <div className="product-preview">
          <p>
            {text.trailing}: {preview.trailingLabel ?? '—'}
            <HelpTip text={preview.trailingHelp} />
          </p>
          {preview.missingTrailing ? <p className="error">{text.missing}</p> : null}
          {row.newGathering && !row.locked ? (
            <p>
              {text.scope}: {preview.scopeLabel ?? '—'}
              <HelpTip text={preview.scopeHelp} />
            </p>
          ) : null}
          {preview.message ? <p className="error">{preview.message}</p> : null}
        </div>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
      </div>
    </article>
  );
}

export function ClientProducts({
  clientId,
  rows,
  onChange,
  errors,
}: {
  clientId?: string;
  rows: ProductDraft[];
  onChange: Dispatch<SetStateAction<ProductDraft[]>>;
  errors: ProductRowError[];
}) {
  const catalog = useProducts();
  const kindQuery = useDealKinds();
  const institutions = useInstitutions();
  const trackQuery = useInvestmentTracks();
  const holdings = useHoldings(clientId ?? '');
  const [removing, setRemoving] = useState<ProductDraft | null>(null);
  const seeded = useRef(false);
  const products = (catalog.data?.products ?? []) as Array<{ id: string; nameHe: string; active: boolean; allowsInvestmentTrack?: boolean }>;
  const tracks = (trackQuery.data?.tracks ?? []).filter((track) => track.active);
  const kinds = (kindQuery.data?.dealKinds ?? []) as Array<{ id: string; nameHe: string }>;
  const companies = (institutions.data?.institutions ?? []) as Array<{
    id: string;
    nameHe: string;
    manufacturerType?: string | null;
    institutionTypeName?: string | null;
  }>;
  const saveHolding = useAppMutation('saveHolding', (task: () => Promise<void>) => task(), { clientId });

  useEffect(() => {
    if (!clientId || seeded.current || !holdings.data) return;
    seeded.current = true;
    const next = holdings.data.assets.filter((asset) => asset.status !== 'closed').map(draftFromAsset);
    if (next.length === 0) return;
    onChange((current) => (current.length > 0 ? current : next));
  }, [clientId, holdings.data, onChange]);

  return (
    <section className="product-section" aria-labelledby="client-products-title">
      <div className="asset-head">
        <h3 id="client-products-title">{text.section}</h3>
        <button className="btn btn-secondary" type="button" onClick={() => onChange([...rows, emptyDraft()])}>
          {text.add}
        </button>
      </div>
      {rows.map((row, index) => (
        <ProductRow
          key={row.key}
          row={row}
          index={index}
          error={errors.find((item) => item.index === index)?.message}
          institutions={companies}
          products={products}
          tracks={tracks}
          kinds={kinds}
          onChange={(next) =>
            onChange((current) => current.map((item) => (item.key === row.key ? next : item)))
          }
          onRemove={() => setRemoving(row)}
        />
      ))}
      {removing?.assetId ? (
        <ProductRemovalDialog
          assetId={removing.assetId}
          openedOn={removing.openedOn}
          onClose={() => setRemoving(null)}
          onDone={async () => {
            onChange(rows.filter((item) => item.key !== removing.key));
            setRemoving(null);
            await saveHolding.mutateAsync(async () => undefined);
          }}
        />
      ) : removing ? (
        <Drawer title={text.remove} onClose={() => setRemoving(null)}>
          <p>{text.removeConfirm}</p>
          <div className="actions">
            <button className="btn btn-ghost" type="button" onClick={() => setRemoving(null)}>
              {labels.assets.cancel}
            </button>
            <button
              className="btn btn-danger"
              type="button"
              onClick={() => {
                onChange(rows.filter((item) => item.key !== removing.key));
                setRemoving(null);
              }}
            >
              {text.remove}
            </button>
          </div>
        </Drawer>
      ) : null}
    </section>
  );
}
