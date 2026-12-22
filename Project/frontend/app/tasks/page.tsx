'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { labels } from '../../../shared/labels';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { PendingButton } from '../../components/PendingButton';
import { Pager } from '../../components/Pager';
import { RefetchMark } from '../../components/RefetchMark';
import { RouteLoading } from '../../components/RouteLoading';
import { Shell } from '../../components/Shell';
import { TableSkeleton } from '../../components/TableSkeleton';
import { TaskComposer } from '../../components/TaskComposer';
import { useTasks } from '../../hooks/useAppData';
import { useCompleteTask } from '../../hooks/useAppMutation';
import { PAGE_SIZE } from '../../lib/endpoints';
import { formatDate } from '../../lib/format';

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

const DUE = {
  today: { title: 'משימות להיום', empty: text.emptyToday },
  overdue: { title: 'משימות באיחור', empty: 'אין משימות באיחור' },
  upcoming: { title: 'משימות בהמשך', empty: text.emptyOpen },
} as const;

export default function TasksPage() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Shell>{() => <TasksBody />}</Shell>
    </Suspense>
  );
}

function TasksBody() {
  const requested = useSearchParams().get('due');
  const due = requested === 'overdue' || requested === 'upcoming' || requested === 'today' ? requested : 'today';
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setPage(1);
  }, [due]);
  const tasksQuery = useTasks({ due, page });
  const complete = useCompleteTask();
  const copy = DUE[due];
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
  const rest = tasks.filter((task) => !task.overdue);

  return (
    <section>
      <header className="page-head">
        <h1 className="page-title">
          {copy.title}
          <RefetchMark active={tasksQuery.isFetching && !tasksQuery.isPending} />
        </h1>
      </header>
      <TaskComposer />
      <div className="follow-up-filters filter-pills" role="group" aria-label="סינון משימות">
        {([
          ['today', 'להיום'],
          ['overdue', 'באיחור'],
          ['upcoming', 'בהמשך'],
        ] as const).map(([key, label]) => (
          <Link key={key} className={due === key ? 'btn' : 'btn btn-ghost'} href={`/tasks?due=${key}`} aria-current={due === key ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </div>
      {error || tasksQuery.error ? <p className="error">{error ?? (tasksQuery.error instanceof Error ? tasksQuery.error.message : '')}</p> : null}
      {tasksQuery.isPending ? (
        <>
          <LoadingIndicator />
          <TableSkeleton />
        </>
      ) : null}
      {!tasksQuery.isPending && tasks.length === 0 ? <p className="empty-card">{copy.empty}</p> : null}
      <TaskGroup title={text.overdue} tasks={overdue} pending={complete.isPending} onDone={markDone} />
      <TaskGroup title={due === 'today' ? text.dueToday : copy.title} tasks={rest} pending={complete.isPending} onDone={markDone} />
      <Pager page={page} pageSize={PAGE_SIZE} total={tasksQuery.data?.total ?? 0} onPage={setPage} />
    </section>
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
