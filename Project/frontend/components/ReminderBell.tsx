'use client';

import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { labels } from '../../shared/labels';
import { useReminders } from '../hooks/useAppData';
import { useAppMutation } from '../hooks/useAppMutation';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import type { ReminderItem } from '../lib/endpoints';

const text = labels.reminders;

const KIND_LABEL: Record<ReminderItem['kind'], string> = {
  task: text.task,
  birthday: text.birthday,
  action: text.action,
  follow_up: text.followUp,
};

export function ReminderBell() {
  const query = useReminders();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const items = query.data?.reminders ?? [];
  const count = query.data?.count ?? 0;
  const dismiss = useAppMutation('dismissReminder', (body: object) =>
    api('/api/reminders/dismiss', { method: 'POST', body: JSON.stringify(body) }),
  );

  useEffect(() => {
    if (!open) return;
    function close(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <div className="reminder-bell" ref={rootRef}>
      <button
        className="btn btn-ghost reminder-bell-btn"
        type="button"
        aria-label={count > 0 ? `${text.bell} · ${count}` : text.bell}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell aria-hidden="true" size={18} strokeWidth={1.75} />
        {count > 0 ? <span className="reminder-count">{count > 9 ? '9+' : count}</span> : null}
      </button>
      {open ? (
        <div id={panelId} className="reminder-panel" role="dialog" aria-label={text.bell}>
          {items.length === 0 ? <p className="empty">{text.empty}</p> : null}
          <ul className="reminder-list">
            {items.map((item) => (
              <li key={`${item.kind}-${item.id}-${item.occursOn}`} className={item.overdue ? 'reminder-item overdue' : 'reminder-item'}>
                <Link href={item.href} onClick={() => setOpen(false)}>
                  <strong>{item.title}</strong>
                  <span>
                    {KIND_LABEL[item.kind]} · {item.detail} · {formatDate(item.occursOn)}
                  </span>
                </Link>
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => void dismiss.mutateAsync({ kind: item.kind, entityId: item.id, occursOn: item.occursOn })}
                >
                  {text.dismiss}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
