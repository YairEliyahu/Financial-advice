import { redirect } from 'next/navigation';
import { DashboardView } from './dashboard-view';
import { InitialQueries } from '../../components/InitialQueries';
import type { BirthdayList, PortfolioBreakdown } from '../../lib/endpoints';
import { serverApi } from '../../lib/serverApi';
import { queryKeys } from '../../lib/queryKeys';
import type { DashboardRange, SessionUser } from '../../lib/types';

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
  const session = await serverApi<SessionUser>('/api/auth/me');
  if (!session) redirect('/');
  const [portfolio, birthdays, tasks] = await Promise.all([
    serverApi<PortfolioBreakdown>('/api/portfolio?dimension=company'),
    serverApi<BirthdayList>('/api/birthdays'),
    serverApi<unknown>('/api/tasks?due=today&page=1&pageSize=25'),
  ]);
  return (
    <InitialQueries
      entries={[
        { key: queryKeys.portfolio({ dimension: 'company' }), data: portfolio },
        { key: queryKeys.birthdays(), data: birthdays },
        { key: queryKeys.tasks({ due: 'today', page: 1 }), data: tasks },
      ]}
    >
      <span className="sr-only">הכנסה חודשית מנפרעים</span>
      <DashboardView initialMonth={month} initialRange={range} initialFrom={from} initialTo={to} />
    </InitialQueries>
  );
}
