'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { labels } from '../../../shared/labels';
import { DateField } from '../../components/DateField';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { PendingButton } from '../../components/PendingButton';
import { RefetchMark } from '../../components/RefetchMark';
import { SearchSelect } from '../../components/SearchSelect';
import { Shell } from '../../components/Shell';
import { TaskComposer } from '../../components/TaskComposer';
import { useClientOptions, useFollowUps, useTasks } from '../../hooks/useAppData';
import { useAppMutation, useCompleteTask } from '../../hooks/useAppMutation';
import { useFormPending } from '../../hooks/useFormPending';
import { api, ApiError } from '../../lib/api';
import type { FollowUpRow } from '../../lib/endpoints';
import { formatDate, formatIls } from '../../lib/format';

const text = labels.tasks;

interface TodayTask {
  id: string;
  clientId: string | null;
  clientName: string;
  kindName: string;
  title: string;
  dueOn: string;
  overdue: boolean;
  portfolioQuarter?: string | null;
  progressLabel?: string | null;
}

export default function TodayPage() {
  return <Shell>{() => <TodayBody />}</Shell>;
}

function TodayBody() {
  const tasksQuery = useTasks({ due: 'today', page: 1 });
  const complete = useCompleteTask();
  const [error, setError] = useState<string | null>(null);
  const tasks = tasksQuery.data?.tasks ?? [];

  async function markDone(task: TodayTask) {
    setError(null);
    try {
      await complete.mutateAsync({ clientId: task.clientId, taskId: task.id });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'עדכון המשימה נכשל');
    }
  }

  const overdue = tasks.filter((task) => task.overdue);
  const dueToday = tasks.filter((task) => !task.overdue);

  return (
    <section>
      <FollowUps />
      <header className="page-head">
        <h1 className="page-title">
          {text.today}
          <RefetchMark active={tasksQuery.isFetching && !tasksQuery.isPending} />
        </h1>
      </header>
      <TaskComposer />
      {error || tasksQuery.error ? <p className="error">{error ?? (tasksQuery.error instanceof Error ? tasksQuery.error.message : '')}</p> : null}
      {tasksQuery.isPending ? <LoadingIndicator /> : null}
      {!tasksQuery.isPending && tasks.length === 0 ? <p className="empty-card">{text.emptyToday}</p> : null}
      <TaskGroup title={text.overdue} tasks={overdue} pending={complete.isPending} onDone={markDone} />
      <TaskGroup title={text.dueToday} tasks={dueToday} pending={complete.isPending} onDone={markDone} />
    </section>
  );
}

const STATUS_LABEL = { open: 'פתוח', won: 'סגר', lost: 'לא סגר' } as const;

function FollowUps() {
  const [filter, setFilter] = useState<'all' | 'open' | 'won' | 'lost' | 'archived'>('all');
  const query = useFollowUps(filter === 'all' ? {} : filter === 'archived' ? { archived: true } : { status: filter });
  const clients = useClientOptions().data ?? [];
  const save = useAppMutation('saveFollowUp', (body: object) => api('/api/follow-ups', { method: 'POST', body: JSON.stringify(body) }));
  const [clientId, setClientId] = useState('');
  const [meetingOn, setMeetingOn] = useState('');
  const [potential, setPotential] = useState('');
  const [nextMeetingOn, setNextMeetingOn] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rows = query.data?.followUps ?? [];

  async function create(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await save.mutateAsync({
        clientId,
        meetingOn,
        potentialShekels: potential,
        nextMeetingOn: nextMeetingOn || null,
        note,
      });
      setPotential('');
      setNote('');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת הפולואפ נכשלה');
    }
  }

  async function act(path: string) {
    setError(null);
    try {
      await api(path, { method: 'POST', body: '{}' });
      await query.refetch();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון הפולואפ נכשל');
    }
  }

  return (
    <section>
      <header className="page-head">
        <h1 className="page-title">
          פולואפים
          <RefetchMark active={query.isFetching && !query.isPending} />
        </h1>
      </header>
      {error || query.error ? <p className="error">{error ?? (query.error instanceof Error ? query.error.message : '')}</p> : null}
      <form className="card follow-up-form" onSubmit={(event) => void create(event)}>
        <div className="form-grid follow-up-grid">
          <div className="follow-client">
            <label htmlFor="follow-client">לקוח</label>
            <SearchSelect
              id="follow-client"
              value={clientId}
              onChange={setClientId}
              required
              placeholder="חיפוש לקוח"
              options={clients.map((client) => ({ value: client.id, label: client.fullName }))}
            />
          </div>
          <div>
            <label htmlFor="follow-meeting">תאריך פגישה</label>
            <DateField id="follow-meeting" value={meetingOn} onChange={setMeetingOn} required ariaLabel="תאריך פגישה" />
          </div>
          <div>
            <label htmlFor="follow-next">פגישה הבאה</label>
            <DateField id="follow-next" value={nextMeetingOn} onChange={setNextMeetingOn} ariaLabel="פגישה הבאה" />
          </div>
          <div>
            <label htmlFor="follow-potential">פוטנציאל (₪)</label>
            <input id="follow-potential" inputMode="decimal" value={potential} onChange={(event) => setPotential(event.target.value)} required />
          </div>
          <div>
            <label htmlFor="follow-note">הערה</label>
            <input id="follow-note" value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
        </div>
        <PendingButton className="btn" type="submit" pending={save.isPending}>שמירת פולואפ</PendingButton>
      </form>
      <div className="follow-up-filters filter-pills" role="group" aria-label="סינון פולואפים">
        {([
          ['all', 'הכל'],
          ['open', 'פתוח'],
          ['won', 'סגר'],
          ['lost', 'לא סגר'],
          ['archived', 'ארכיון'],
        ] as const).map(([key, label]) => (
          <button key={key} className={filter === key ? 'btn' : 'btn btn-ghost'} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>
      {query.isPending ? <LoadingIndicator /> : null}
      {!query.isPending && rows.length === 0 ? <p className="empty-card">אין פולואפים ברשימה הזו</p> : null}
      {rows.length > 0 ? (
        <div className="table-scroll card follow-up-board">
        <table className="data-table">
          <thead>
            <tr>
              <th>לקוח</th>
              <th>תאריך פגישה</th>
              <th>פוטנציאל (₪)</th>
              <th>פגישה הבאה</th>
              <th>סטטוס</th>
              <th>הערה</th>
              <th>פעולות</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <FollowUpLine key={row.id} row={row} onAct={act} />
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
    </section>
  );
}

function FollowUpLine({ row, onAct }: { row: FollowUpRow; onAct: (path: string) => Promise<void> }) {
  const gate = useFormPending();
  const closed = `/deals?client=${row.clientId}&amount=${row.potential}&followUp=${row.id}`;
  return (
    <tr className={row.status === 'lost' ? 'follow-up-lost' : undefined}>
      <td data-label="לקוח">{row.clientName}</td>
      <td data-label="תאריך פגישה">{formatDate(row.meetingOn)}</td>
      <td data-label="פוטנציאל (₪)">{formatIls(row.potential)}</td>
      <td data-label="פגישה הבאה">{row.nextMeetingOn ? formatDate(row.nextMeetingOn) : '—'}</td>
      <td data-label="סטטוס">{STATUS_LABEL[row.status]}</td>
      <td data-label="הערה">{row.note || '—'}</td>
      <td data-label="פעולות">
        <div className="follow-up-actions">
          {row.status === 'open' ? <Link className="btn btn-ghost" href={closed}>סגר</Link> : null}
          {row.status === 'open' ? <PendingButton className="btn btn-ghost" type="button" pending={gate.pending} onClick={() => void gate.run(() => onAct(`/api/follow-ups/${row.id}/lost`))}>לא סגר</PendingButton> : null}
          <PendingButton className="btn btn-ghost" type="button" pending={gate.pending} onClick={() => void gate.run(() => onAct(`/api/follow-ups/${row.id}/archive`))}>ארכיון</PendingButton>
        </div>
      </td>
    </tr>
  );
}

function TaskGroup({
  title,
  tasks,
  pending,
  onDone,
}: {
  title: string;
  tasks: TodayTask[];
  pending: boolean;
  onDone: (task: TodayTask) => Promise<void>;
}) {
  if (tasks.length === 0) return null;
  return (
    <div className="task-group">
      <h2>{title}</h2>
      <div className="task-list">
        {tasks.map((task) => (
          <article key={task.id} className={task.overdue ? 'task-row overdue' : 'task-row'}>
            <div>
              <h3>
                {task.portfolioQuarter ? (
                  <Link href="/import">{task.title}</Link>
                ) : task.clientId ? (
                  <Link href={`/clients?client=${task.clientId}`}>{task.clientName}</Link>
                ) : (
                  task.title
                )}
              </h3>
              <p className="task-meta">
                {task.kindName}
                {task.progressLabel ? ` · ${task.progressLabel}` : task.portfolioQuarter ? '' : ` · ${task.title}`}
                {' · '}
                {formatDate(task.dueOn)}
                {task.overdue ? <span className="task-flag"> · {text.overdue}</span> : null}
              </p>
            </div>
            <PendingButton className="btn btn-ghost task-done" type="button" pending={pending} onClick={() => void onDone(task)}>
              {text.done}
            </PendingButton>
          </article>
        ))}
      </div>
    </div>
  );
}
