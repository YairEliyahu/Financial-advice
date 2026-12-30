'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { DealKindFields } from '../../components/DealKindFields';
import { DepositKindFields, type DepositChoice } from '../../components/DepositKindFields';
import { HelpTip } from '../../components/HelpTip';
import { api } from '../../lib/api';
import { labels } from '../../../shared/labels';
import type { ClientAsset, Preview } from '../../lib/types';

export interface ProductDraft {
  key: string;
  target: 'new' | 'existing';
  existingAssetId: string;
  manufacturerId: string;
  productId: string;
  variantId: string;
  investmentTrackId: string;
  dealKindId: string;
  inheritanceOrigin: string;
  depositKind: DepositChoice;
  expectedAmount: string;
  monthlyDeposit: string;
  calculationBaseAmount: string;
  manualAmount: string;
  policyNumber: string;
  issuanceFeePct: string;
  note: string;
}

interface InstitutionOption {
  id: string;
  nameHe: string;
  institutionTypeName?: string | null;
  outsideSystem?: boolean;
}

export function isBankInstitution(institution: { nameHe: string; institutionTypeName?: string | null; outsideSystem?: boolean }): boolean {
  return institution.outsideSystem === true || (institution.institutionTypeName ?? '').includes('בנק') || institution.nameHe.includes('בנק');
}

export function issuanceFeeError(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed) || Number(trimmed) < 3) return labels.issuanceFeeMessage;
  return null;
}

interface CatalogProduct {
  id: string;
  nameHe: string;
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
}

interface TrackOption {
  id: string;
  nameHe: string;
}

export function blankProduct(input?: { amount?: string; kind?: DepositChoice; dealKindId?: string }): ProductDraft {
  return {
    key: '1',
    target: 'new',
    existingAssetId: '',
    manufacturerId: '',
    productId: '',
    variantId: '',
    investmentTrackId: '',
    dealKindId: input?.dealKindId ?? '',
    inheritanceOrigin: '',
    depositKind: input?.kind ?? (input?.amount ? 'one_time' : 'both'),
    expectedAmount: input?.amount ?? '',
    monthlyDeposit: '',
    calculationBaseAmount: '',
    manualAmount: '',
    policyNumber: '',
    issuanceFeePct: '',
    note: '',
  };
}

export function depositBody(kind: DepositChoice, oneTime: string, monthly: string): Record<string, unknown> {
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

export function dealPayload(block: ProductDraft, dealDate: string, structured = false): Record<string, unknown> {
  return {
    manufacturerId: block.manufacturerId,
    productId: block.productId,
    variantId: block.variantId || null,
    investmentTrackId: block.investmentTrackId || null,
    dealKindId: block.dealKindId,
    ...(block.inheritanceOrigin ? { inheritanceOrigin: block.inheritanceOrigin } : {}),
    dealDate,
    ...depositBody(structured ? 'one_time' : block.depositKind, block.expectedAmount, structured ? '' : block.monthlyDeposit),
    ...(block.calculationBaseAmount !== '' ? { calculationBaseAmount: block.calculationBaseAmount } : {}),
    ...(block.manualAmount !== '' ? { manualAmount: block.manualAmount } : {}),
    ...(block.target === 'existing' && block.existingAssetId ? { assetId: block.existingAssetId, topUp: true } : {}),
    ...(structured ? { issuanceFeePct: block.issuanceFeePct.trim() } : block.policyNumber.trim() ? { policyNumber: block.policyNumber.trim() } : {}),
    ...(block.note.trim() ? { note: block.note.trim() } : {}),
  };
}

function fieldId(index: number, name: string): string {
  return index === 0 ? name : `${name}-${index + 1}`;
}

function assetOptionLabel(asset: ClientAsset): string {
  return `${asset.institutionName} · ${asset.productName} · ${asset.policyNumber || labels.deposits.noPolicy}`;
}

export function ProductBlock({
  block,
  index,
  many,
  dealDate,
  clientId,
  manufacturers,
  products,
  variants,
  kinds,
  tracks,
  existingAssets,
  onChange,
  onRemove,
  onPreview,
  onPreviewError,
  renderPreview,
}: {
  block: ProductDraft;
  index: number;
  many: boolean;
  dealDate: string;
  clientId: string;
  manufacturers: InstitutionOption[];
  products: CatalogProduct[];
  variants: CatalogVariant[];
  kinds: DealKindOption[];
  tracks: TrackOption[];
  existingAssets: ClientAsset[];
  onChange: (patch: Partial<ProductDraft>) => void;
  onRemove: () => void;
  onPreview: (preview: Preview | null) => void;
  onPreviewError: (message: string) => void;
  renderPreview: (preview: Preview) => ReactNode;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const onPreviewRef = useRef(onPreview);
  const onErrorRef = useRef(onPreviewError);
  onPreviewRef.current = onPreview;
  onErrorRef.current = onPreviewError;
  const productVariants = variants.filter((variant) => variant.productId === block.productId);
  const locked = block.target === 'existing';
  const id = (name: string) => fieldId(index, name);
  const productName = products.find((product) => product.id === block.productId)?.nameHe ?? '';
  const structured = productName === 'מוצר מובנה';

  useEffect(() => {
    const quoted = depositBody(structured ? 'one_time' : block.depositKind, block.expectedAmount, structured ? '' : block.monthlyDeposit);
    if (!block.manufacturerId || !block.productId || Object.keys(quoted).length === 0 || !block.dealKindId) {
      setPreview(null);
      onPreviewRef.current(null);
      return;
    }
    const handle = window.setTimeout(() => {
      const body: Record<string, unknown> = {
        manufacturerId: block.manufacturerId,
        productId: block.productId,
        variantId: block.variantId || null,
        investmentTrackId: block.investmentTrackId || null,
        dealKindId: block.dealKindId,
        ...(block.inheritanceOrigin ? { inheritanceOrigin: block.inheritanceOrigin } : {}),
        dealDate,
        clientId: clientId || undefined,
        ...quoted,
        ...(block.target === 'existing' && block.existingAssetId ? { assetId: block.existingAssetId, topUp: true } : {}),
      };
      if (block.calculationBaseAmount !== '') body.calculationBaseAmount = block.calculationBaseAmount;
      if (block.manualAmount !== '') body.manualAmount = block.manualAmount;
      if (productName === 'מוצר מובנה' && block.issuanceFeePct.trim() !== '') body.issuanceFeePct = block.issuanceFeePct.trim();
      api<Preview>('/api/commission/preview', { method: 'POST', body: JSON.stringify(body) })
        .then((next) => {
          setPreview(next);
          onPreviewRef.current(next);
        })
        .catch((caught: Error) => {
          setPreview(null);
          onPreviewRef.current(null);
          onErrorRef.current(caught.message);
        });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [
    block.manufacturerId,
    block.productId,
    block.variantId,
    block.investmentTrackId,
    block.dealKindId,
    block.inheritanceOrigin,
    block.depositKind,
    block.expectedAmount,
    block.monthlyDeposit,
    block.calculationBaseAmount,
    block.manualAmount,
    block.issuanceFeePct,
    block.target,
    block.existingAssetId,
    dealDate,
    clientId,
    structured,
  ]);

  const pension = productName === 'פנסיה' || productName === 'קרן פנסיה';
  const institutionChoices = structured ? manufacturers.filter((item) => isBankInstitution(item)) : manufacturers;
  const feeError = structured && block.issuanceFeePct.trim() !== '' ? issuanceFeeError(block.issuanceFeePct) : null;

  useEffect(() => {
    if (!structured) return;
    const patch: Partial<ProductDraft> = {};
    if (block.depositKind !== 'one_time') patch.depositKind = 'one_time';
    if (block.policyNumber) patch.policyNumber = '';
    const current = manufacturers.find((item) => item.id === block.manufacturerId);
    if (!current || !isBankInstitution(current)) {
      const bank = manufacturers.find((item) => item.nameHe.startsWith('מנוהל בבנק')) ?? manufacturers.find((item) => isBankInstitution(item));
      if (bank) patch.manufacturerId = bank.id;
    }
    if (Object.keys(patch).length > 0) onChange(patch);
  }, [structured, block.depositKind, block.policyNumber, block.manufacturerId, manufacturers, onChange]);
  const missingScopeRule = Boolean(preview && !preview.ready && preview.message && /אין כלל|אין תעריף/.test(preview.message));
  const manualPension = Boolean(preview?.showManualAmount && pension);

  return (
    <section className="deal-product" data-testid={index === 0 ? 'product-block' : `product-block-${index + 1}`}>
      {many ? (
        <div className="deal-product-head">
          <h3>{`מוצר ${index + 1}`}</h3>
          <button className="btn btn-ghost" type="button" onClick={onRemove}>
            {labels.removeProduct}
          </button>
        </div>
      ) : null}
      <div className="form-grid">
        {existingAssets.length > 0 ? (
          <div className="deposit-kind">
            <div className="deposit-kind-head">
              <span id={id('deal-target-label')}>{labels.deposits.existingProduct}</span>
              <HelpTip text={labels.deposits.existingHelp} />
            </div>
            <div
              className="segmented seg"
              role="group"
              aria-labelledby={id('deal-target-label')}
              data-testid={index === 0 ? 'deal-target' : `deal-target-${index + 1}`}
            >
              <button
                type="button"
                className={block.target === 'new' ? 'active' : undefined}
                aria-pressed={block.target === 'new'}
                onClick={() => onChange({ target: 'new', existingAssetId: '' })}
              >
                {labels.deposits.newProduct}
              </button>
              <button
                type="button"
                className={block.target === 'existing' ? 'active' : undefined}
                aria-pressed={block.target === 'existing'}
                onClick={() => onChange({ target: 'existing' })}
              >
                {labels.deposits.existingProduct}
              </button>
            </div>
            {block.target === 'existing' ? (
              <div>
                <label htmlFor={id('existingAssetId')}>{labels.deposits.existingPick}</label>
                <select
                  id={id('existingAssetId')}
                  value={block.existingAssetId}
                  required
                  onChange={(event) => {
                    const assetId = event.target.value;
                    const asset = existingAssets.find((item) => item.id === assetId);
                    onChange({
                      existingAssetId: assetId,
                      ...(asset
                        ? {
                            manufacturerId: asset.institutionId,
                            productId: asset.productId,
                            variantId: asset.variantId ?? '',
                            investmentTrackId: asset.investmentTrackId ?? '',
                          }
                        : {}),
                    });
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
        <DealKindFields
          kinds={kinds}
          dealKindId={block.dealKindId}
          inheritanceOrigin={block.inheritanceOrigin}
          onDealKindId={(dealKindId) => onChange({ dealKindId, inheritanceOrigin: '' })}
          onInheritanceOrigin={(inheritanceOrigin) => onChange({ inheritanceOrigin })}
          kindId={id('dealKind')}
          originName={id('inheritanceOrigin')}
          productNameHe={productName || null}
        />
        <div>
          <label htmlFor={id('manufacturerId')}>{labels.institution}</label>
          <select
            id={id('manufacturerId')}
            value={block.manufacturerId}
            onChange={(event) => onChange({ manufacturerId: event.target.value })}
            required
            disabled={locked}
          >
            <option value="">בחירה</option>
            {(structured ? institutionChoices : manufacturers).map((manufacturer) => (
              <option key={manufacturer.id} value={manufacturer.id}>
                {manufacturer.nameHe}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={id('productId')}>{labels.products}</label>
          <select
            id={id('productId')}
            value={block.productId}
            onChange={(event) => onChange({ productId: event.target.value, variantId: '' })}
            required
            disabled={locked}
          >
            <option value="">בחירה</option>
            {products.filter((product) => product.nameHe !== 'מוצר מנוהל').map((product) => (
              <option key={product.id} value={product.id}>
                {product.nameHe}
              </option>
            ))}
          </select>
          {missingScopeRule ? (
            <p className="error" data-testid="missing-scope-rule">
              אין תעריף עמלת היקף למוצר ולמוסד האלה.{' '}
              <Link href="/settings#rates">לתעריפים</Link>
            </p>
          ) : null}
          {manualPension ? (
            <p className="meta" data-testid="pension-manual">
              בפנסיה אין תעריף היקף שמחושב לבד, ולכן חובה להזין סכום ידני.
            </p>
          ) : null}
        </div>
        {products.find((product) => product.id === block.productId)?.allowsInvestmentTrack ? (
          <div>
            <label htmlFor={id('investmentTrackId')}>{labels.investmentTrack}</label>
            <select id={id('investmentTrackId')} value={block.investmentTrackId} onChange={(event) => onChange({ investmentTrackId: event.target.value })}>
              <option value="">{labels.noInvestmentTrack}</option>
              {tracks.map((track) => (
                <option key={track.id} value={track.id}>
                  {track.nameHe}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {productVariants.length > 0 ? (
          <div>
            <label htmlFor={id('variantId')}>{labels.assets.variant}</label>
            <select id={id('variantId')} value={block.variantId} onChange={(event) => onChange({ variantId: event.target.value })} disabled={locked}>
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
          kind={structured ? 'one_time' : block.depositKind}
          onKind={(kind) => {
            if (!structured) onChange({ depositKind: kind });
          }}
          oneTime={block.expectedAmount}
          monthly={block.monthlyDeposit}
          onOneTime={(expectedAmount) => onChange({ expectedAmount })}
          onMonthly={(monthlyDeposit) => onChange({ monthlyDeposit })}
          oneTimeId={id('expectedAmount')}
          monthlyId={id('monthlyDeposit')}
          locked={structured}
        />
        {structured ? (
          <div>
            <label htmlFor={id('issuanceFee')}>
              {labels.issuanceFee} <HelpTip text={labels.structuredIssuanceHelp} />
            </label>
            <input
              id={id('issuanceFee')}
              value={block.issuanceFeePct}
              inputMode="decimal"
              min="3"
              step="0.01"
              required
              aria-label={labels.issuanceFee}
              onChange={(event) => onChange({ issuanceFeePct: event.target.value })}
            />
            {feeError ? (
              <p className="error" data-testid="issuance-fee-error">
                {feeError}
              </p>
            ) : null}
          </div>
        ) : (
          <div>
            <label htmlFor={id('policyNumber')}>{labels.policyNumber}</label>
            <input id={id('policyNumber')} value={block.policyNumber} maxLength={80} onChange={(event) => onChange({ policyNumber: event.target.value })} />
          </div>
        )}
        <div>
          <label htmlFor={id('dealNote')}>{labels.dealNote}</label>
          <input id={id('dealNote')} value={block.note} maxLength={2000} onChange={(event) => onChange({ note: event.target.value })} />
        </div>
      </div>
      {preview?.showSeparateBase ? (
        <>
          <label htmlFor={id('baseAmount')}>{preview.calculationBaseLabel ?? labels.separateBase}</label>
          <input id={id('baseAmount')} inputMode="decimal" value={block.calculationBaseAmount} onChange={(event) => onChange({ calculationBaseAmount: event.target.value })} />
        </>
      ) : null}
      {preview?.showManualAmount ? (
        <>
          <label htmlFor={id('manualAmount')}>{labels.manualRequired}</label>
          <input id={id('manualAmount')} inputMode="decimal" value={block.manualAmount} onChange={(event) => onChange({ manualAmount: event.target.value })} />
        </>
      ) : null}
      {preview ? renderPreview(preview) : null}
    </section>
  );
}
