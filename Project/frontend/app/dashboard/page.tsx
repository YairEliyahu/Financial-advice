import { redirect } from 'next/navigation';
import { DashboardView } from './dashboard-view';
import { InitialQueries } from '../../components/InitialQueries';
import type { BirthdayList, PortfolioBreakdown } from '../../lib/endpoints';
import { serverApi } from '../../lib/serverApi';
import { queryKeys } from '../../lib/queryKeys';
import type { Dashboard, SessionUser } from '../../lib/types';

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const params = await searchParams;
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : null;
  const dashboardPath = `/api/dashboard?range=month${month ? `&month=${encodeURIComponent(month)}` : ''}`;
  const session = await serverApi<SessionUser>('/api/auth/me');
  if (!session) redirect('/');
  const [initialDashboard, portfolio, birthdays, tasks] = await Promise.all([
    serverApi<Dashboard>(dashboardPath),
    serverApi<PortfolioBreakdown>('/api/portfolio?dimension=company'),
    serverApi<BirthdayList>('/api/birthdays'),
    serverApi<unknown>('/api/tasks?due=today&page=1&pageSize=25'),
  ]);
  return (
    <InitialQueries
      entries={[
        { key: queryKeys.dashboard({ range: 'month', ...(month ? { month } : {}) }), data: initialDashboard },
        { key: queryKeys.portfolio({ dimension: 'company' }), data: portfolio },
        { key: queryKeys.birthdays(), data: birthdays },
        { key: queryKeys.tasks({ due: 'today', page: 1 }), data: tasks },
      ]}
    >
      <DashboardView initialMonth={month} />
    </InitialQueries>
  );
}
