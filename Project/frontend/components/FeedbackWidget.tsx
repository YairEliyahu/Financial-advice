'use client';

import { createContext, useContext, useState, type FormEvent, type ReactNode } from 'react';
import { toast, Toaster } from 'sonner';
import { labels } from '../../shared/labels';
import { api, ApiError } from '../lib/api';
import { useAppMutation } from '../hooks/useAppMutation';
import { Drawer } from './Drawer';

type FeedbackKind = 'bug' | 'improvement' | 'question';

const FeedbackContext = createContext<(() => void) | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const copy = labels.feedback;

  return (
    <FeedbackContext.Provider value={() => setOpen(true)}>
      {children}
      {open ? (
        <Drawer title="הערה" onClose={() => setOpen(false)}>
          <FeedbackForm
            onSent={() => {
              setOpen(false);
              toast.custom(() => (
                <p className="toast" role="status">
                  {copy.thanks}
                </p>
              ));
            }}
          />
        </Drawer>
      ) : null}
      <Toaster
        dir="rtl"
        position="top-center"
        closeButton={false}
        duration={4000}
        containerAriaLabel="הודעות"
        offset={{ top: 'calc(0.75rem + env(safe-area-inset-top))' }}
      />
    </FeedbackContext.Provider>
  );
}

export function FeedbackButton({ className }: { className?: string }) {
  const open = useContext(FeedbackContext);
  return (
    <button className={className ? `feedback-fab ${className}` : 'feedback-fab'} type="button" aria-label="הערה" onClick={() => open?.()}>
      {labels.feedback.open}
    </button>
  );
}

function FeedbackForm({ onSent }: { onSent: () => void }) {
  const copy = labels.feedback;
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<'' | FeedbackKind>('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const saveFeedback = useAppMutation('saveFeedback', (payload: object) =>
    api('/api/feedback', { method: 'POST', body: JSON.stringify(payload) }),
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = body.trim();
    if (!text) {
      setError('ההערה לא תקינה');
      return;
    }
    setPending(true);
    setError(null);
    try {
      await saveFeedback.mutateAsync({
        path: `${window.location.pathname}${window.location.search}`,
        body: text,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        kind: kind || null,
      });
      onSent();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שליחת ההערה נכשלה');
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor="feedback-body">{copy.prompt}</label>
      <textarea id="feedback-body" value={body} maxLength={2000} onChange={(event) => setBody(event.target.value)} />
      <label htmlFor="feedback-kind">{copy.kind}</label>
      <select id="feedback-kind" value={kind} onChange={(event) => setKind(event.target.value as '' | FeedbackKind)}>
        <option value="">{copy.none}</option>
        <option value="bug">{copy.bug}</option>
        <option value="improvement">{copy.improvement}</option>
        <option value="question">{copy.question}</option>
      </select>
      <button className="btn btn-primary" type="submit" disabled={pending}>
        {copy.submit}
      </button>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}
