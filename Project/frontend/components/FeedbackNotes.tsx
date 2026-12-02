'use client';

import Link from 'next/link';
import { labels } from '../../shared/labels';
import { LoadingIndicator } from './LoadingIndicator';
import { Pager } from './Pager';
import { RefetchMark } from './RefetchMark';
import { useFeedbackList } from '../hooks/useAppData';
import { useFeedbackStatus } from '../hooks/useAppMutation';
import { PAGE_SIZE } from '../lib/endpoints';
import { formatDate } from '../lib/format';
import { ApiError } from '../lib/api';
import { useState } from 'react';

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
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const notesQuery = useFeedbackList({ page });
  const notes = (notesQuery.data?.notes ?? []) as FeedbackNote[];
  const setStatus = useFeedbackStatus();

  async function toggle(note: FeedbackNote) {
    if (pendingId) return;
    setPendingId(note.id);
    setError(null);
    try {
      await setStatus.mutateAsync({ id: note.id, status: note.status === 'done' ? 'open' : 'done' });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון ההערה נכשל');
    } finally {
      setPendingId(null);
    }
  }

  return (
    <article className="card">
      <h2>
        {copy.title}
        <RefetchMark active={notesQuery.isFetching && !notesQuery.isPending} />
      </h2>
      {notesQuery.isPending ? <LoadingIndicator /> : null}
      {error || notesQuery.error ? (
        <p className="error">{error ?? (notesQuery.error instanceof Error ? notesQuery.error.message : '')}</p>
      ) : null}
      {!notesQuery.isPending && notes.length === 0 ? <p className="empty-card">{copy.empty}</p> : null}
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
      <Pager page={page} pageSize={PAGE_SIZE} total={notesQuery.data?.total ?? 0} onPage={setPage} />
    </article>
  );
}
