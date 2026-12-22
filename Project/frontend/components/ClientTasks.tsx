'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LoadingIndicator } from './LoadingIndicator';
import { useClientTasks, useHoldings, useTaskKinds } from '../hooks/useAppData';
import { useAppMutation, useCompleteTask } from '../hooks/useAppMutation';
import { labels } from '../../shared/labels';
import { api, ApiError } from '../lib/api';
import { formatDate, jerusalemToday } from '../lib/format';
import type { ClientAssetList } from '../lib/types';
import { DateField } from './DateField';
import { PendingButton } from './PendingButton';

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

export function ClientTasks({ clientId }: { clientId: string }) {
  const taskQuery = useClientTasks(clientId);
  const kindQuery = useTaskKinds();
  const holdings = useHoldings(clientId);
  const tasks = (taskQuery.data?.tasks ?? []) as unknown as TaskItem[];
  const kinds = (kindQuery.data?.taskKinds ?? []).filter((kind) => kind.active);
  const assets = holdings.data?.assets ?? [];
  const contacts = {
    lastContactOn: taskQuery.data?.lastContactOn ?? null,
    nextContactOn: taskQuery.data?.nextContactOn ?? null,
  };
  const createTask = useAppMutation(
    'saveTask',
    (body: object) => api(`/api/clients/${clientId}/tasks`, { method: 'POST', body: JSON.stringify(body) }),
    { clientId },
  );
  const complete = useCompleteTask();
  const [adding, setAdding] = useState(false);
  const [kindId, setKindId] = useState('');
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState(jerusalemToday());
  const [remindLead, setRemindLead] = useState('due');
  const [assetId, setAssetId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (kindId || kinds.length === 0) return;
    setKindId(kinds.find((kind) => kind.nameHe === 'שיחה')?.id || kinds[0]?.id || '');
  }, [kindId, kinds]);

  useEffect(() => {
    if (adding) formRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [adding]);

  async function addTask(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await createTask.mutateAsync({
          taskKindId: kindId,
          title,
          dueOn,
          remindLead,
          assetId: assetId || null,
      });
      setTitle('');
      setAdding(false);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת המשימה נכשלה');
    }
  }

  async function markDone(taskId: string) {
    setError(null);
    try {
      await complete.mutateAsync({ clientId, taskId });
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
      {taskQuery.isPending ? <LoadingIndicator /> : null}
      <div className="task-contact">
        <p>
          {text.lastContact}: {formatDate(contacts.lastContactOn)}
        </p>
        <p>
          {text.nextOpenTask}: {formatDate(contacts.nextContactOn)}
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
            <PendingButton className="btn btn-ghost task-done" type="button" pending={complete.isPending} onClick={() => void markDone(task.id)}>
              {text.done}
            </PendingButton>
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
          <label htmlFor="task-remind">{text.remind}</label>
          <select id="task-remind" value={remindLead} onChange={(event) => setRemindLead(event.target.value)}>
            <option value="due">{text.remindDue}</option>
            <option value="1">{text.remindDayBefore}</option>
            <option value="3">{text.remindThreeDays}</option>
            <option value="7">{text.remindWeek}</option>
            <option value="none">{text.remindNone}</option>
          </select>
          <label htmlFor="task-asset">{text.asset}</label>
          <select id="task-asset" value={assetId} onChange={(event) => setAssetId(event.target.value)}>
            <option value="">{text.noAsset}</option>
            {assets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.productName} · {asset.institutionName}
              </option>
            ))}
          </select>
          <PendingButton className="btn btn-primary" type="submit" pending={createTask.isPending}>
            {text.save}
          </PendingButton>
        </form>
      ) : null}
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}
