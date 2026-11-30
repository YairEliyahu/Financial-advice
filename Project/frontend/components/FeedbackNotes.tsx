'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { labels } from '../../shared/labels';
import { api, ApiError } from '../lib/api';
import { formatDate } from '../lib/format';

type FeedbackKind = 'bug' | 'improvement' | 'question';
type FeedbackStatus = 'open' | 'done';

interface FeedbackNote {
  id: string;
  path: string;
  screenTitle: string;
  kind: FeedbackKind | null;
  body: string;
  status: FeedbackStatus;
  createdAt: string;
}

const kindLabel: Record<FeedbackKind, string> = {
  bug: labels.feedback.bug,
  improvement: labels.feedback.improvement,
  question: labels.feedback.question,
};

function safePath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('://');
}

export function FeedbackNotes() {
  const copy = labels.feedback;
  const [notes, setNotes] = useState<FeedbackNote[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  async function load() {
    const payload = await api<{ notes: FeedbackNote[] }>('/api/feedback');
    setNotes(payload.notes);
    setReady(true);
  }

  useEffect(() => {
    load().catch((caught: Error) => setError(caught.message));
  }, []);

  async function toggle(note: FeedbackNote) {
    if (pendingId) return;
    setPendingId(note.id);
    setError(null);
    try {
      const payload = await api<{ note: FeedbackNote }>(`/api/feedback/${note.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: note.status === 'done' ? 'open' : 'done' }),
      });
      setNotes((current) => current.map((row) => (row.id === note.id ? payload.note : row)));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון ההערה נכשל');
    } finally {
      setPendingId(null);
    }
  }

  if (!ready && !error) return <p>טוען…</p>;

  return (
    <article className="card">
      <h2>{copy.title}</h2>
      {error ? <p className="error">{error}</p> : null}
      {notes.length === 0 ? <p className="empty-card">{copy.empty}</p> : null}
      {notes.length > 0 ? (
        <div className="table-scroll">
          <table className="data-table feedback-notes">
            <thead>
              <tr>
                <th>{copy.date}</th>
                <th>{copy.screen}</th>
                <th>{copy.kind}</th>
                <th>{copy.text}</th>
                <th>{copy.handled}</th>
              </tr>
            </thead>
            <tbody>
              {notes.map((note) => (
                <tr key={note.id}>
                  <td data-label={copy.date}>{formatDate(note.createdAt)}</td>
                  <td data-label={copy.screen}>
                    {safePath(note.path) ? <Link href={note.path}>{note.screenTitle}</Link> : note.screenTitle}
                  </td>
                  <td data-label={copy.kind}>{note.kind ? kindLabel[note.kind] : copy.none}</td>
                  <td data-label={copy.text} className="feedback-body">
                    {note.body}
                  </td>
                  <td data-label={copy.handled}>
                    <input
                      type="checkbox"
                      aria-label={copy.handled}
                      checked={note.status === 'done'}
                      disabled={pendingId === note.id}
                      onChange={() => void toggle(note)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </article>
  );
}
