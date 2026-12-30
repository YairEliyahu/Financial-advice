'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchAgreement,
  fetchAllClients,
  fetchClient,
  fetchClientPage,
  fetchClientTasks,
  fetchDashboard,
  fetchBirthdays,
  fetchDealKinds,
  fetchDeals,
  fetchExpected,
  fetchFeedback,
  fetchForecast,
  fetchClientCommissions,
  fetchHoldings,
  fetchInstitutions,
  fetchInvestmentTracks,
  fetchManufacturers,
  fetchPortfolio,
  fetchProducts,
  fetchSources,
  fetchStatuses,
  fetchFollowUps,
  fetchReminders,
  fetchTargets,
  fetchTaskKinds,
  fetchTasks,
  fetchVersion,
  fetchVersions,
  type ClientListFilter,
  type DealListFilter,
  type PortfolioFilter,
} from '../lib/endpoints';
import { DASHBOARD_STALE_TIME, REFERENCE_STALE_TIME } from '../lib/queryClient';
import { queryKeys } from '../lib/queryKeys';

const paged = { placeholderData: keepPreviousData } as const;

export function useClientsList(filter: ClientListFilter) {
  return useQuery({
    queryKey: queryKeys.clients(filter),
    queryFn: () => fetchClientPage(filter),
    ...paged,
  });
}

export function useClientOptions() {
  return useQuery({
    queryKey: queryKeys.clients({ scope: 'options' }),
    queryFn: () => fetchAllClients(),
  });
}

export function useClient(id: string | null) {
  return useQuery({
    queryKey: queryKeys.client(id ?? ''),
    queryFn: () => fetchClient(id ?? ''),
    enabled: id != null && id !== '',
  });
}

export function useHoldings(clientId: string) {
  return useQuery({
    queryKey: queryKeys.holdings(clientId),
    queryFn: () => fetchHoldings(clientId),
    enabled: clientId !== '',
  });
}

export function useClientCommissions(clientId: string) {
  return useQuery({
    queryKey: queryKeys.commissions(clientId),
    queryFn: () => fetchClientCommissions(clientId),
    enabled: clientId !== '',
  });
}

export function useDealsList(filter: DealListFilter) {
  return useQuery({
    queryKey: queryKeys.deals(filter),
    queryFn: () => fetchDeals(filter),
    ...paged,
  });
}

export function useExpectedDeals(filter: { status?: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: queryKeys.expectedDeals(filter),
    queryFn: () => fetchExpected(filter),
    ...paged,
  });
}

export function useTasks(filter: { due: string; q?: string; page?: number }) {
  return useQuery({
    queryKey: queryKeys.tasks(filter),
    queryFn: () => fetchTasks(filter),
    ...paged,
  });
}

export function useClientTasks(clientId: string) {
  return useQuery({
    queryKey: queryKeys.clientTasks(clientId),
    queryFn: () => fetchClientTasks(clientId),
    enabled: clientId !== '',
  });
}

export function useFeedbackList(filter: { page?: number; q?: string } = {}) {
  return useQuery({
    queryKey: queryKeys.feedback(filter),
    queryFn: () => fetchFeedback(filter),
    ...paged,
  });
}

export function useDashboard(
  filter: { range: string; month?: string; from?: string; to?: string; track?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.dashboard(filter),
    queryFn: () => fetchDashboard(filter),
    staleTime: DASHBOARD_STALE_TIME,
    enabled,
    ...paged,
  });
}

export function usePortfolio(filter: PortfolioFilter) {
  return useQuery({
    queryKey: queryKeys.portfolio(filter),
    queryFn: () => fetchPortfolio(filter),
    ...paged,
  });
}

export function useBirthdays() {
  return useQuery({
    queryKey: queryKeys.birthdays(),
    queryFn: fetchBirthdays,
  });
}

export function useFollowUps(filter: { status?: string; archived?: boolean }) {
  return useQuery({
    queryKey: queryKeys.followUps(filter),
    queryFn: () => fetchFollowUps(filter),
  });
}

export function useReminders() {
  return useQuery({
    queryKey: queryKeys.reminders(),
    queryFn: fetchReminders,
    refetchInterval: 60_000,
  });
}

export function useTargets(month: string) {
  return useQuery({
    queryKey: queryKeys.targets(month),
    queryFn: () => fetchTargets(month || undefined),
  });
}

export function useForecast(year: string) {
  return useQuery({
    queryKey: queryKeys.forecast(year),
    queryFn: () => fetchForecast(year || undefined),
    staleTime: DASHBOARD_STALE_TIME,
    enabled: year === '' || year.length === 4,
  });
}

export function useProducts() {
  return useQuery({ queryKey: queryKeys.settings('products'), queryFn: fetchProducts, staleTime: REFERENCE_STALE_TIME });
}

export function useInstitutions() {
  return useQuery({
    queryKey: queryKeys.companies('institutions'),
    queryFn: fetchInstitutions,
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useSources() {
  return useQuery({ queryKey: queryKeys.settings('sources'), queryFn: fetchSources, staleTime: REFERENCE_STALE_TIME });
}

export function useStatuses() {
  return useQuery({ queryKey: queryKeys.settings('statuses'), queryFn: fetchStatuses, staleTime: REFERENCE_STALE_TIME });
}

export function useDealKinds() {
  return useQuery({ queryKey: queryKeys.settings('dealKinds'), queryFn: fetchDealKinds, staleTime: REFERENCE_STALE_TIME });
}

export function useInvestmentTracks() {
  return useQuery({
    queryKey: queryKeys.settings('investmentTracks'),
    queryFn: fetchInvestmentTracks,
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useTaskKinds() {
  return useQuery({ queryKey: queryKeys.settings('taskKinds'), queryFn: fetchTaskKinds, staleTime: REFERENCE_STALE_TIME });
}

export function useVersions() {
  return useQuery({ queryKey: queryKeys.rules('versions'), queryFn: fetchVersions, staleTime: REFERENCE_STALE_TIME });
}

export function useVersion(id: string | null) {
  return useQuery({
    queryKey: queryKeys.rules(id ?? 'none'),
    queryFn: () => fetchVersion(id ?? ''),
    enabled: id != null && id !== '',
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function useAgreement() {
  return useQuery({ queryKey: queryKeys.rules('agreement'), queryFn: fetchAgreement, staleTime: REFERENCE_STALE_TIME });
}

export function useManufacturers() {
  return useQuery({
    queryKey: queryKeys.companies('manufacturers'),
    queryFn: fetchManufacturers,
    staleTime: REFERENCE_STALE_TIME,
  });
}

export function usePrefetchClient() {
  const queryClient = useQueryClient();
  return (id: string) => {
    void queryClient.prefetchQuery({ queryKey: queryKeys.client(id), queryFn: () => fetchClient(id) });
    void queryClient.prefetchQuery({ queryKey: queryKeys.holdings(id), queryFn: () => fetchHoldings(id) });
  };
}
