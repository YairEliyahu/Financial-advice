'use client';

import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { invalidateMutation } from '../lib/queryClient';
import type { InvalidationScope, MutationName } from '../lib/invalidation';

export function useAppMutation<TVariables, TData = unknown>(
  name: MutationName,
  mutationFn: (variables: TVariables) => Promise<TData>,
  scope?: InvalidationScope | ((variables: TVariables) => InvalidationScope),
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (_data, variables) => {
      const resolved = typeof scope === 'function' ? scope(variables) : scope;
      await invalidateMutation(queryClient, name, resolved);
    },
  });
}

export function useCompleteTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { clientId: string | null; taskId: string }) =>
      import('../lib/api').then(({ api }) =>
        input.clientId
          ? api(`/api/clients/${input.clientId}/tasks/${input.taskId}`, {
              method: 'PATCH',
              body: JSON.stringify({ done: true }),
            })
          : api(`/api/tasks/${input.taskId}`, {
              method: 'PATCH',
              body: JSON.stringify({ done: true }),
            }),
      ),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ['tasks'] });
      await queryClient.cancelQueries({ queryKey: ['clientTasks'] });
      const snapshots: Array<[QueryKey, unknown]> = [
        ...queryClient.getQueriesData({ queryKey: ['tasks'] }),
        ...queryClient.getQueriesData({ queryKey: ['clientTasks'] }),
      ];
      const strip = (data: unknown) => {
        if (!data || typeof data !== 'object' || !('tasks' in data) || !Array.isArray((data as { tasks: unknown }).tasks)) return data;
        const page = data as { tasks: Array<{ id: string }> };
        return { ...page, tasks: page.tasks.filter((task) => task.id !== input.taskId) };
      };
      queryClient.setQueriesData({ queryKey: ['tasks'] }, strip);
      queryClient.setQueriesData({ queryKey: ['clientTasks'] }, strip);
      return { snapshots };
    },
    onError: (_error, _variables, context) => {
      for (const [key, data] of context?.snapshots ?? []) queryClient.setQueryData(key, data);
    },
    onSettled: async (_data, _error, input) => {
      await invalidateMutation(queryClient, 'completeTask', input.clientId ? { clientId: input.clientId } : undefined);
    },
  });
}

export function useFeedbackStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; status: 'open' | 'done' }) =>
      import('../lib/api').then(({ api }) =>
        api<{ note: { id: string; status: string } }>(`/api/feedback/${input.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: input.status }),
        }),
      ),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: ['feedback'] });
      const snapshots = queryClient.getQueriesData({ queryKey: ['feedback'] });
      queryClient.setQueriesData({ queryKey: ['feedback'] }, (data: unknown) => {
        if (!data || typeof data !== 'object' || !('notes' in data) || !Array.isArray((data as { notes: unknown }).notes)) return data;
        const page = data as { notes: Array<{ id: string; status: string }> };
        return { ...page, notes: page.notes.map((note) => (note.id === input.id ? { ...note, status: input.status } : note)) };
      });
      return { snapshots };
    },
    onError: (_error, _variables, context) => {
      for (const [key, data] of context?.snapshots ?? []) queryClient.setQueryData(key, data);
    },
    onSettled: async () => {
      await invalidateMutation(queryClient, 'setFeedbackStatus');
    },
  });
}
