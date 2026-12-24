'use client';

import { useState, type FormEvent } from 'react';
import { labels } from '../../shared/labels';
import { useAppMutation } from '../hooks/useAppMutation';
import { api, ApiError } from '../lib/api';
import { jerusalemToday, shekelsToAgorot } from '../lib/format';
import type { ClientAsset } from '../lib/types';
import { DateField } from './DateField';
import { Drawer } from './Drawer';
import { PendingButton } from './PendingButton';
import { useFormPending } from '../hooks/useFormPending';

const text = labels.assets;

const TOP_UP_PRODUCTS = new Set([
  'גמל להשקעה',
  'קרן השתלמות',
  'פוליסת חיסכון',
  'חיסכון',
  'ניהול תיקים',
  'קופת גמל',
  'גמל',
  'גמל והשתלמות',
  'השתלמות',
]);

export function canTopUpHolding(asset: ClientAsset): boolean {
  return asset.status === 'active' && !asset.outsideSystem && TOP_UP_PRODUCTS.has(asset.productName.trim());
}

export function HoldingTopUpDialog({
  clientId,
  asset,
  onClose,
  onSaved,
}: {
  clientId: string;
  asset: ClientAsset;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const [amount, setAmount] = useState('');
  const [dealDate, setDealDate] = useState(jerusalemToday());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const gate = useFormPending();
  const saveDeal = useAppMutation(
    'saveDeal',
    (body: object) => api('/api/deals', { method: 'POST', body: JSON.stringify(body) }),
    { clientId },
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    await gate.run(async () => {
      setError(null);
      try {
        const shekels = amount.trim();
        if (!shekels) throw new Error('צריך להזין סכום הפקדה');
        const agorot = shekelsToAgorot(shekels);
        if (agorot == null || agorot <= 0) throw new Error('צריך להזין סכום הפקדה');
        await saveDeal.mutateAsync({
          clientId,
          assetId: asset.id,
          productId: asset.productId,
          manufacturerId: asset.institutionId,
          variantId: asset.variantId,
          dealDate,
          depositType: 'one_time',
          oneTimeAmount: shekels,
          expectedAmount: shekels,
          topUp: true,
          absorbImmediately: true,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
        setDone(true);
        await onSaved();
      } catch (caught) {
        setError(caught instanceof ApiError || caught instanceof Error ? caught.message : 'ההפקדה נכשלה');
      }
    });
  }

  return (
    <Drawer title={text.topUp} onClose={onClose}>
      <p className="muted">
        {asset.productName} · {asset.institutionName}
        {asset.policyNumber ? ` · ${asset.policyNumber}` : ''}
      </p>
      {done ? (
        <p role="status">{text.topUpSuccess}</p>
      ) : (
        <form className="asset-form" onSubmit={(event) => void submit(event)}>
          <label htmlFor={`topup-amount-${asset.id}`}>{text.topUpAmount}</label>
          <input
            id={`topup-amount-${asset.id}`}
            inputMode="decimal"
            value={amount}
            required
            onChange={(event) => setAmount(event.target.value)}
          />
          <label htmlFor={`topup-date-${asset.id}`}>{text.topUpDate}</label>
          <DateField
            id={`topup-date-${asset.id}`}
            max={jerusalemToday()}
            min={asset.openedOn}
            value={dealDate}
            required
            onChange={setDealDate}
          />
          <label htmlFor={`topup-note-${asset.id}`}>{text.topUpNote}</label>
          <input id={`topup-note-${asset.id}`} value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
          {error ? <p className="error">{error}</p> : null}
          <div className="actions">
            <button className="btn btn-ghost" type="button" onClick={onClose}>
              {text.cancel}
            </button>
            <PendingButton className="btn btn-primary" type="submit" pending={gate.pending || saveDeal.isPending}>
              {text.topUpSave}
            </PendingButton>
          </div>
        </form>
      )}
      {done ? (
        <div className="actions">
          <button className="btn btn-primary" type="button" onClick={onClose}>
            {labels.assets.cancel}
          </button>
        </div>
      ) : null}
    </Drawer>
  );
}
