'use client';

import Link from 'next/link';
import { useState } from 'react';
import { labels } from '../../../shared/labels';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { Shell } from '../../components/Shell';
import { useTasks } from '../../hooks/useAppData';
import { useCompleteTask } from '../../hooks/useAppMutation';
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
      <header className="page-head">
        <h1 className="page-title">
          {text.today}
          <RefetchMark active={tasksQuery.isFetching && !tasksQuery.isPending} />
        </h1>
      </header>
      {error || tasksQuery.error ? <p className="error">{error ?? (tasksQuery.error instanceof Error ? tasksQuery.error.message : '')}</p> : null}
      {tasksQuery.isPending ? <LoadingIndicator /> : null}
      {!tasksQuery.isPending && tasks.length === 0 ? <p className="empty-card">{text.emptyToday}</p> : null}
      <TaskGroup title={text.overdue} tasks={overdue} onDone={markDone} />
      <TaskGroup title={text.dueToday} tasks={dueToday} onDone={markDone} />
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
