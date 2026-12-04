'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';

interface ActivityEvent {
  happenedAt: string;
  labelHe: string;
}

export function ClientTimeline({ clientId }: { clientId: string }) {
  const query = useQuery({
    queryKey: ['clientActivity', clientId],
    queryFn: () => api<{ events: ActivityEvent[] }>(`/api/clients/${clientId}/activity`),
  });
  const events = query.data?.events ?? [];
  return (
    <section aria-labelledby="client-activity-title">
      <h3 id="client-activity-title">ציר פעילות</h3>
      {query.isPending ? <p className="muted">טוען…</p> : null}
      {events.length === 0 && !query.isPending ? <p className="empty">אין פעילות עדיין</p> : null}
      <ol className="activity">
        {events.map((event) => (
          <li key={`${event.happenedAt}-${event.labelHe}`}>
            <span>{event.labelHe}</span>
            <small>{formatDate(event.happenedAt.slice(0, 10))}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}
