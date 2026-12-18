import type { QueryClient } from '@tanstack/react-query';
import {
  currentMonthKey,
  fetchAgreement,
  fetchClientPage,
  fetchDashboard,
  fetchBirthdays,
  fetchDeals,
  fetchExpected,
  fetchForecast,
  fetchManufacturers,
  fetchPortfolio,
  fetchTargets,
  fetchTasks,
  fetchVersions,
} from './endpoints';
import { DASHBOARD_STALE_TIME } from './queryClient';
import { queryKeys } from './queryKeys';

const clientFilter = { page: 1, pageSize: 25, sort: 'name' as const };

export function prefetchHref(queryClient: QueryClient, href: string): void {
  if (href === '/dashboard') {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.dashboard({ range: 'month' }),
      queryFn: () => fetchDashboard({ range: 'month' }),
      staleTime: DASHBOARD_STALE_TIME,
    });
    void queryClient.prefetchQuery({
      queryKey: queryKeys.portfolio({ dimension: 'company' }),
      queryFn: () => fetchPortfolio({ dimension: 'company' }),
    });
    void queryClient.prefetchQuery({ queryKey: queryKeys.birthdays(), queryFn: fetchBirthdays });
  } else if (href === '/portfolio') {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.portfolio({ dimension: 'company' }),
      queryFn: () => fetchPortfolio({ dimension: 'company' }),
    });
  } else if (href === '/today') {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.tasks({ due: 'today', page: 1 }),
      queryFn: () => fetchTasks({ due: 'today', page: 1 }),
    });
  } else if (href === '/deals') {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.deals({ page: 1 }),
      queryFn: () => fetchDeals({ page: 1 }),
    });
  } else if (href === '/clients') {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.clients(clientFilter),
      queryFn: () => fetchClientPage(clientFilter),
    });
  } else if (href === '/expected') {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.expectedDeals({ page: 1 }),
      queryFn: () => fetchExpected({ page: 1 }),
    });
  } else if (href === '/targets') {
    const month = currentMonthKey();
    void queryClient.prefetchQuery({ queryKey: queryKeys.targets(month), queryFn: () => fetchTargets(month) });
  } else if (href === '/forecast') {
    void queryClient.prefetchQuery({
      queryKey: queryKeys.forecast(''),
      queryFn: () => fetchForecast(),
      staleTime: DASHBOARD_STALE_TIME,
    });
  } else if (href === '/agreement') {
    void queryClient.prefetchQuery({ queryKey: queryKeys.rules('agreement'), queryFn: fetchAgreement });
    void queryClient.prefetchQuery({ queryKey: queryKeys.companies('manufacturers'), queryFn: fetchManufacturers });
  } else if (href === '/settings') {
    void queryClient.prefetchQuery({ queryKey: queryKeys.rules('versions'), queryFn: fetchVersions });
  }
}
