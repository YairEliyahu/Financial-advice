'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { labels } from '../../shared/labels';
import { api } from '../lib/api';
import { jerusalemToday } from '../lib/format';
import { DateField } from './DateField';
import { Drawer } from './Drawer';
import { PendingButton } from './PendingButton';
import { useFormPending } from '../hooks/useFormPending';

const text = labels.assets;

export async function closeProduct(assetId: string, closedOn: string): Promise<void> {
  await api(`/api/assets/${assetId}/close`, { method: 'POST', body: JSON.stringify({ closedOn }) });
}

export async function deleteMistakenProduct(assetId: string): Promise<void> {
  await api(`/api/assets/${assetId}?mode=mistake`, { method: 'DELETE' });
}

export function ProductRemovalPanel({
  assetId,
  openedOn,
  onCancel,
  onClosed,
  onDeleted,
  confirmLabel = text.closeConfirm,
  allowDelete = true,
  startWithDelete = false,
}: {
  assetId: string;
  openedOn: string;
  onCancel: () => void;
  onClosed: () => Promise<void> | void;
  onDeleted: () => Promise<void> | void;
  confirmLabel?: string;
  allowDelete?: boolean;
  startWithDelete?: boolean;
}) {
  const [closedOn, setClosedOn] = useState(jerusalemToday());
  const [preview, setPreview] = useState('קלאוובק צפוי: ₪0 (0%)');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(startWithDelete);
  const gate = useFormPending();

  useEffect(() => {
    let cancelled = false;
    void api<{ preview: { label: string } }>(`/api/assets/${assetId}/cancel-preview`, {
      method: 'POST',
      body: JSON.stringify({ closedOn }),
    })
      .then((result) => {
        if (!cancelled) setPreview(result.preview.label);
      })
      .catch(() => {
        if (!cancelled) setPreview('קלאוובק צפוי: ₪0 (0%)');
      });
    return () => {
      cancelled = true;
    };
  }, [assetId, closedOn]);

  async function close(event: FormEvent) {
    event.preventDefault();
    await gate.run(async () => {
      setError(null);
      try {
        if (closedOn < openedOn) throw new Error('התאריך מוקדם מתאריך פתיחת הנכס');
        await closeProduct(assetId, closedOn);
        await onClosed();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'הסגירה נכשלה');
      }
    });
  }

  async function remove() {
    await gate.run(async () => {
      setError(null);
      try {
        await deleteMistakenProduct(assetId);
        await onDeleted();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'המחיקה נכשלה');
      }
    });
  }

  if (confirmDelete) {
    return (
      <div className="asset-form">
        <h3>{text.deleteMistakeTitle}</h3>
        <p>{text.deleteMistakeConfirm}</p>
        {error ? <p className="error">{error}</p> : null}
        <div className="actions">
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => (startWithDelete ? onCancel() : setConfirmDelete(false))}
          >
            {text.cancel}
          </button>
          <PendingButton className="btn btn-danger" type="button" pending={gate.pending} onClick={() => void remove()}>
            {text.deleteMistakeAction}
          </PendingButton>
        </div>
      </div>
    );
  }

  return (
    <form className="asset-form" onSubmit={(event) => void close(event)}>
      <h3>{text.removalTitle}</h3>
      <p>{text.removalHelp}</p>
      <label htmlFor={`close-date-${assetId}`}>{text.closedOn}</label>
      <DateField id={`close-date-${assetId}`} min={openedOn} max={jerusalemToday()} value={closedOn} required onChange={setClosedOn} />
      <p>{preview}</p>
      {error ? <p className="error">{error}</p> : null}
      <div className="actions">
        <button className="btn btn-ghost" type="button" onClick={onCancel}>
          {text.cancel}
        </button>
        <PendingButton className="btn btn-danger" type="submit" pending={gate.pending}>
          {confirmLabel}
        </PendingButton>
        {allowDelete ? (
          <PendingButton className="btn btn-danger" type="button" pending={gate.pending} onClick={() => setConfirmDelete(true)}>
            {text.deleteMistake}
          </PendingButton>
        ) : null}
      </div>
    </form>
  );
}

export function ProductRemovalDialog({
  assetId,
  openedOn,
  onClose,
  onDone,
}: {
  assetId: string;
  openedOn: string;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  return (
    <Drawer title={text.removalTitle} onClose={onClose}>
      <ProductRemovalPanel
        assetId={assetId}
        openedOn={openedOn}
        onCancel={onClose}
        onClosed={onDone}
        onDeleted={onDone}
        confirmLabel={text.cancelProduct}
      />
    </Drawer>
  );
}
