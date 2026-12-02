'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { labels } from '../../shared/labels';
import { api, ApiError } from '../lib/api';
import { formatDate, jerusalemToday } from '../lib/format';
import type { ClientAssetList } from '../lib/types';
import { DateField } from './DateField';

const text = labels.tasks;

interface TaskKind {
  id: string;
  nameHe: string;
  active: boolean;
}

interface TaskItem {
  id: string;
  kindName: string;
  title: string;
  dueOn: string;
  assetId: string | null;
  assetLabel: string | null;
  overdue: boolean;
}

interface TaskList {
  tasks: TaskItem[];
  lastContactOn: string | null;
  nextContactOn: string | null;
}

export function ClientTasks({
  clientId,
  onContacts,
}: {
  clientId: string;
  onContacts?: (lastContactOn: string | null, nextContactOn: string | null) => void;
}) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [kinds, setKinds] = useState<TaskKind[]>([]);
  const [assets, setAssets] = useState<ClientAssetList['assets']>([]);
  const [contacts, setContacts] = useState<{ lastContactOn: string | null; nextContactOn: string | null }>({
    lastContactOn: null,
    nextContactOn: null,
  });
  const [adding, setAdding] = useState(false);
  const [kindId, setKindId] = useState('');
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState(jerusalemToday());
  const [assetId, setAssetId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  async function load() {
    const [taskPayload, kindPayload, assetPayload] = await Promise.all([
      api<TaskList>(`/api/clients/${clientId}/tasks`),
      api<{ taskKinds: TaskKind[] }>('/api/settings/task-kinds'),
      api<ClientAssetList>(`/api/clients/${clientId}/assets`),
    ]);
    setTasks(taskPayload.tasks);
    setContacts({ lastContactOn: taskPayload.lastContactOn, nextContactOn: taskPayload.nextContactOn });
    onContacts?.(taskPayload.lastContactOn, taskPayload.nextContactOn);
    const active = kindPayload.taskKinds.filter((kind) => kind.active);
    setKinds(active);
    setKindId((current) => current || active.find((kind) => kind.nameHe === 'שיחה')?.id || active[0]?.id || '');
    setAssets(assetPayload.assets);
  }

  useEffect(() => {
    load().catch((caught: Error) => setError(caught.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  useEffect(() => {
    if (adding) formRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [adding]);

  async function addTask(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api(`/api/clients/${clientId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          taskKindId: kindId,
          title,
          dueOn,
          assetId: assetId || null,
        }),
      });
      setTitle('');
      setAdding(false);
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת המשימה נכשלה');
    }
  }

  async function markDone(taskId: string) {
    setError(null);
    try {
      await api(`/api/clients/${clientId}/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון המשימה נכשל');
    }
  }

  return (
    <section className="task-section">
      <div className="asset-head">
        <h3>{text.section}</h3>
        <button
          className="btn btn-secondary"
          type="button"
          aria-expanded={adding}
          aria-controls="new-task-form"
          onClick={() => setAdding((open) => !open)}
        >
          {text.add}
        </button>
      </div>
      <div className="task-contact">
        <p>
          {text.lastContact}: {formatDate(contacts.lastContactOn)}
        </p>
        <p>
          {text.nextContact}: {formatDate(contacts.nextContactOn)}
        </p>
      </div>
      {tasks.length === 0 ? <p className="empty-card">{text.emptyOpen}</p> : null}
      <div className="task-list">
        {tasks.map((task) => (
          <article key={task.id} className={task.overdue ? 'task-row overdue' : 'task-row'}>
            <div>
              <h3>
                {task.kindName} · {task.title}
              </h3>
              <p className="task-meta">
                {formatDate(task.dueOn)}
                {task.assetLabel ? ` · ${task.assetLabel}` : ''}
                {task.overdue ? <span className="task-flag"> · {text.overdue}</span> : null}
              </p>
            </div>
            <button className="btn btn-ghost" type="button" onClick={() => void markDone(task.id)}>
              {text.done}
            </button>
          </article>
        ))}
      </div>
      {adding ? (
        <form id="new-task-form" className="task-form" ref={formRef} onSubmit={addTask}>
          <label htmlFor="task-kind">{text.kind}</label>
          <select id="task-kind" value={kindId} onChange={(event) => setKindId(event.target.value)} required>
            <option value="">{text.chooseKind}</option>
            {kinds.map((kind) => (
              <option key={kind.id} value={kind.id}>
                {kind.nameHe}
              </option>
            ))}
          </select>
          <label htmlFor="task-title">{text.title}</label>
          <input id="task-title" value={title} onChange={(event) => setTitle(event.target.value)} required />
          <label htmlFor="task-due">{text.due}</label>
          <DateField id="task-due" value={dueOn} onChange={setDueOn} required ariaLabel={text.due} />
          <label htmlFor="task-asset">{text.asset}</label>
          <select id="task-asset" value={assetId} onChange={(event) => setAssetId(event.target.value)}>
            <option value="">{text.noAsset}</option>
            {assets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.productName} · {asset.institutionName}
              </option>
            ))}
          </select>
          <button className="btn btn-primary" type="submit">
            {text.save}
          </button>
        </form>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}
