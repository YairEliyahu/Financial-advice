import { redirect } from 'next/navigation';
import { DashboardView } from './dashboard-view';
import { InitialQueries } from '../../components/InitialQueries';
import type { BirthdayList, PortfolioBreakdown } from '../../lib/endpoints';
import { serverApi } from '../../lib/serverApi';
import { queryKeys } from '../../lib/queryKeys';
import type { Dashboard, DashboardRange, SessionUser } from '../../lib/types';

const RANGES = new Set<DashboardRange>(['month', 'previous', 'quarter', 'year', 'ytd', 'custom']);

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; range?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const month = params.month && /^\d{4}-\d{2}$/.test(params.month) ? params.month : null;
  const range = params.range && RANGES.has(params.range as DashboardRange) ? (params.range as DashboardRange) : 'month';
  const from = params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from) ? params.from : null;
  const to = params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to) ? params.to : null;
  const filter = {
    range,
    ...(month ? { month } : {}),
    ...(range === 'custom' && from && to ? { from, to } : {}),
  };
  const dashboardPath = `/api/dashboard?range=${range}${month ? `&month=${encodeURIComponent(month)}` : ''}${filter.from ? `&from=${filter.from}&to=${filter.to}` : ''}`;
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
        { key: queryKeys.dashboard(filter), data: initialDashboard },
        { key: queryKeys.portfolio({ dimension: 'company' }), data: portfolio },
        { key: queryKeys.birthdays(), data: birthdays },
        { key: queryKeys.tasks({ due: 'today', page: 1 }), data: tasks },
      ]}
    >
      <DashboardView initialMonth={month} initialRange={range} initialFrom={from} initialTo={to} />
    </InitialQueries>
  );
}
