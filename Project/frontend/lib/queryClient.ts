import { QueryClient, type QueryKey } from '@tanstack/react-query';
import { invalidationKeys, type InvalidationScope, type MutationName } from './invalidation';

export const LIST_STALE_TIME = 30_000;
export const DASHBOARD_STALE_TIME = 5 * 60_000;
export const REFERENCE_STALE_TIME = 10 * 60_000;

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: LIST_STALE_TIME,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

export async function invalidateMutation(client: QueryClient, name: MutationName, scope?: InvalidationScope): Promise<void> {
  await Promise.all(invalidationKeys(name, scope).map((queryKey: QueryKey) => client.invalidateQueries({ queryKey })));
}
