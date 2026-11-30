'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { labels } from '../../../shared/labels';
import { Shell } from '../../components/Shell';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';

const text = labels.tasks;

interface TodayTask {
  id: string;
  clientId: string;
  clientName: string;
  kindName: string;
  title: string;
  dueOn: string;
  overdue: boolean;
}

const DUE = {
  today: { title: 'משימות להיום', empty: text.emptyToday },
  overdue: { title: 'משימות באיחור', empty: 'אין משימות באיחור' },
  upcoming: { title: 'משימות בהמשך', empty: text.emptyOpen },
} as const;

export default function TasksPage() {
  return (
    <Suspense fallback={<main className="workspace-inner">טוען…</main>}>
      <Shell>{() => <TasksBody />}</Shell>
    </Suspense>
  );
}

function TasksBody() {
  const requested = useSearchParams().get('due');
  const due = requested === 'overdue' || requested === 'upcoming' || requested === 'today' ? requested : 'today';
  const [tasks, setTasks] = useState<TodayTask[]>([]);
  const [error, setError] = useState<string | null>(null);
  const copy = DUE[due];

  async function load() {
    const payload = await api<{ tasks: TodayTask[] }>(`/api/tasks?due=${due}`);
    setTasks(payload.tasks);
  }

  useEffect(() => {
    load().catch((caught: Error) => setError(caught.message));
  }, [due]);

  async function markDone(task: TodayTask) {
    setError(null);
    try {
      await api(`/api/clients/${task.clientId}/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ done: true }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון המשימה נכשל');
    }
  }

  const overdue = tasks.filter((task) => task.overdue);
  const rest = tasks.filter((task) => !task.overdue);

  return (
    <section>
      <header className="page-head">
        <h1 className="page-title">{copy.title}</h1>
      </header>
      {error ? <p className="error">{error}</p> : null}
      {tasks.length === 0 ? <p className="empty-card">{copy.empty}</p> : null}
      <TaskGroup title={text.overdue} tasks={overdue} onDone={markDone} />
      <TaskGroup title={due === 'today' ? text.dueToday : copy.title} tasks={rest} onDone={markDone} />
    </section>
  );
}

function TaskGroup({
  title,
  tasks,
  onDone,
}: {
  title: string;
  tasks: TodayTask[];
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
                <Link href={`/clients?client=${task.clientId}`}>{task.clientName}</Link>
              </h3>
              <p className="task-meta">
                {task.kindName} · {task.title} · {formatDate(task.dueOn)}
                {task.overdue ? <span className="task-flag"> · {text.overdue}</span> : null}
              </p>
            </div>
            <button className="btn btn-ghost" type="button" onClick={() => void onDone(task)}>
              {text.done}
            </button>
          </article>
        ))}
      </div>
    </div>
  );
}
