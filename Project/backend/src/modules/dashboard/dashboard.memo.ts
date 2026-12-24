import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<Map<string, unknown>>();

export const memoKeys = {
  scope: (start: string, end: string) => `scope:${start}:${end}`,
  raises: (start: string, end: string) => `raises:${start}:${end}`,
  redemptions: (start: string, end: string) => `redemptions:${start}:${end}`,
  newDeals: (start: string, end: string) => `newDeals:${start}:${end}`,
  lines: (start: string, end: string) => `lines:${start}:${end}`,
  aum: (end: string, trackId: string | null) => `aum:${end}:${trackId ?? ''}`,
  outside: (end: string) => `outside:${end}`,
  clients: (start: string, end: string) => `clients:${start}:${end}`,
  expected: (start: string, end: string) => `expected:${start}:${end}`,
  intake: (start: string, end: string) => `intake:${start}:${end}`,
  holdings: (monthStart: string, monthEnd: string) => `holdings:${monthStart}:${monthEnd}`,
  trailingBreakdown: (monthStart: string, monthEnd: string) => `trailingBreakdown:${monthStart}:${monthEnd}`,
  institutions: (monthStart: string, monthEnd: string) => `institutions:${monthStart}:${monthEnd}`,
  forecastScope: (year: number) => `forecastScope:${year}`,
  forecastVat: 'forecastVat',
  groups: (start: string, end: string) => `groups:${start}:${end}`,
  recruitActuals: (start: string, end: string) => `recruitActuals:${start}:${end}`,
  recruitOpen: (start: string, end: string) => `recruitOpen:${start}:${end}`,
  followups: 'followups',
  targets: 'tenant-targets',
  tenantName: 'tenant-name',
  revenue: (monthStart: string) => `revenue:${monthStart}`,
  updated: 'updated-mark',
  quietDays: 'quiet-days',
  openExpected: 'open-expected',
  submitted: 'submitted-deals',
  waiting: 'waiting-deals',
  closing: (start: string, end: string) => `closing:${start}:${end}`,
  tasks: (today: string) => `tasks:${today}`,
  quietClients: (today: string, days: number) => `quiet-clients:${today}:${days}`,
  history: (end: string, trackId: string | null) => `history:${end}:${trackId ?? ''}`,
  byProduct: (end: string, trackId: string | null) => `byProduct:${end}:${trackId ?? ''}`,
  byInstitution: (end: string, trackId: string | null) => `byInstitution:${end}:${trackId ?? ''}`,
  byTrack: (end: string) => `byTrack:${end}`,
  tracks: 'tracks',
  cards: (monthStart: string, monthEnd: string, yearStart: string, yearEnd: string, today: string) =>
    `cards:${monthStart}:${monthEnd}:${yearStart}:${yearEnd}:${today}`,
  quote: 'quote',
  portfolio: (today: string) => `portfolio:${today}`,
  deals: (start = '', end = '') => `deals:${start}:${end}`,
};

export function runWithDashboardMemo<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run(new Map(), fn);
}

export function dashboardMemoActive(): boolean {
  return storage.getStore() != null;
}

export function primeMemo(key: string, value: unknown): void {
  storage.getStore()?.set(key, value);
}

export function memoized<T>(key: string, load: () => Promise<T>): Promise<T> {
  const store = storage.getStore();
  if (!store) return load();
  if (store.has(key)) return Promise.resolve(store.get(key) as T);
  const pending = load().then((value) => {
    store.set(key, value);
    return value;
  });
  store.set(key, pending);
  return pending;
}
