'use client';

import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { createElement, useRef } from 'react';
import { toast } from 'sonner';
import { ApiError } from '../lib/api';
import { invalidateMutation } from '../lib/queryClient';
import type { InvalidationScope, MutationName } from '../lib/invalidation';

const saved: Record<MutationName, string> = {
  saveClient: 'הלקוח נשמר',
  archiveClient: 'הלקוח נמחק',
  restoreClient: 'הלקוח שוחזר',
  mergeClients: 'הלקוחות מוזגו',
  importClients: 'הייבוא הושלם',
  importWorkbook: 'הייבוא הושלם',
  saveHolding: 'הנכס נשמר',
  saveBalances: 'היתרות נשמרו',
  saveDeal: 'העסקה נשמרה',
  saveExpected: 'העסקה הצפויה נשמרה',
  executeExpected: 'העסקה נקלטה',
  cancelExpected: 'העסקה בוטלה',
  recordContact: 'הקשר נרשם',
  completeTask: 'המשימה עודכנה',
  saveTask: 'המשימה נשמרה',
  saveFeedback: 'תודה, ההערה נשלחה',
  setFeedbackStatus: 'ההערה עודכנה',
  saveTarget: 'היעד נשמר',
  saveSettings: 'ההגדרות נשמרו',
  saveAgreement: 'ההסכם נשמר',
  saveCompany: 'החברה נשמרה',
  saveFollowUp: 'הפולואפ נשמר',
  winFollowUp: 'נוסף לרשימת הלקוחות',
  loseFollowUp: 'הפולואפ עודכן',
  updateFollowUp: 'הפולואפ עודכן',
  dismissReminder: 'התזכורת הוסתרה',
};

function failureText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return error.message || 'אין חיבור לרשת. נסו שוב.';
    if (error.status >= 500) return error.message || 'שגיאת שרת. נסו שוב.';
    return error.message || 'הפעולה נכשלה';
  }
  if (error instanceof Error && error.message && error.message !== 'Failed to fetch') return error.message;
  return 'הפעולה נכשלה. נסו שוב.';
}

function toastOk(name: MutationName) {
  const message = saved[name];
  toast.custom(
    () => createElement('p', { className: 'toast', role: 'status' }, message),
    { id: `ok-${name}`, duration: 3200 },
  );
}

function toastFail(name: MutationName, error: unknown) {
  const message = failureText(error);
  toast.custom(
    () => createElement('p', { className: 'toast toast-error', role: 'alert' }, message),
    { id: `err-${message}`, duration: 5000 },
  );
}

function useDedupedMutation<TVariables, TData>(
  name: MutationName,
  mutationFn: (variables: TVariables) => Promise<TData>,
  options: {
    scope?: InvalidationScope | ((variables: TVariables) => InvalidationScope);
    onMutate?: (variables: TVariables) => Promise<unknown> | unknown;
    onError?: (error: unknown, variables: TVariables, context: unknown) => void;
    onSettled?: (data: TData | undefined, error: unknown, variables: TVariables) => Promise<void> | void;
  },
) {
  const queryClient = useQueryClient();
  const flight = useRef<{ key: string | null; at: number; promise: Promise<TData> } | null>(null);
  return useMutation({
    mutationFn: (variables: TVariables) => {
      let key: string | null = null;
      try {
        const encoded = JSON.stringify(variables);
        key = typeof encoded === 'string' ? encoded : null;
      } catch {
        key = null;
      }
      const now = Date.now();
      if (key && flight.current && flight.current.key === key && now - flight.current.at < 1200) {
        return flight.current.promise;
      }
      const promise = mutationFn(variables);
      flight.current = { key, at: now, promise };
      return promise;
    },
    onMutate: options.onMutate,
    onSuccess: async (_data, variables) => {
      toastOk(name);
      if (options.scope) {
        const resolved = typeof options.scope === 'function' ? options.scope(variables) : options.scope;
        await invalidateMutation(queryClient, name, resolved);
      } else if (!options.onSettled) {
        await invalidateMutation(queryClient, name);
      }
    },
    onError: (error, variables, context) => {
      toastFail(name, error);
      options.onError?.(error, variables, context);
    },
    onSettled: options.onSettled,
  });
}

export function useAppMutation<TVariables, TData = unknown>(
  name: MutationName,
  mutationFn: (variables: TVariables) => Promise<TData>,
  scope?: InvalidationScope | ((variables: TVariables) => InvalidationScope),
) {
  return useDedupedMutation(name, mutationFn, scope ? { scope } : {});
}

export function useCompleteTask() {
  const queryClient = useQueryClient();
  return useDedupedMutation(
    'completeTask',
    (input: { clientId: string | null; taskId: string }) =>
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
    {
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
        const snapshots = (context as { snapshots?: Array<[QueryKey, unknown]> } | undefined)?.snapshots ?? [];
        for (const [key, data] of snapshots) queryClient.setQueryData(key, data);
      },
      onSettled: async (_data, _error, input) => {
        await invalidateMutation(queryClient, 'completeTask', input.clientId ? { clientId: input.clientId } : undefined);
      },
    },
  );
}

export function useFeedbackStatus() {
  const queryClient = useQueryClient();
  return useDedupedMutation(
    'setFeedbackStatus',
    (input: { id: string; status: 'open' | 'done' }) =>
      import('../lib/api').then(({ api }) =>
        api<{ note: { id: string; status: string } }>(`/api/feedback/${input.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: input.status }),
        }),
      ),
    {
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
        const snapshots = (context as { snapshots?: Array<[QueryKey, unknown]> } | undefined)?.snapshots ?? [];
        for (const [key, data] of snapshots) queryClient.setQueryData(key, data);
      },
      onSettled: async () => {
        await invalidateMutation(queryClient, 'setFeedbackStatus');
      },
    },
  );
}
