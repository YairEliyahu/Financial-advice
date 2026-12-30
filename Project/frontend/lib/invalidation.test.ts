import { describe, expect, it } from 'vitest';
import { invalidationKeys, mutationNames } from './invalidation';
import { queryKeys, queryRoots } from './queryKeys';

describe('query keys', () => {
  it('builds every list and detail key from the factory', () => {
    expect(queryKeys.clients({ page: 1 })).toEqual(['clients', { page: 1 }]);
    expect(queryKeys.client('c1')).toEqual(['client', 'c1']);
    expect(queryKeys.holdings('c1')).toEqual(['holdings', 'c1']);
    expect(queryKeys.deals({ page: 2 })).toEqual(['deals', { page: 2 }]);
    expect(queryKeys.expectedDeals({ status: 'expected' })).toEqual(['expectedDeals', { status: 'expected' }]);
    expect(queryKeys.targets('2026-12')).toEqual(['targets', '2026-12']);
    expect(queryKeys.dashboard({ range: 'month' })).toEqual(['dashboard', 'trailing', { range: 'month' }]);
    expect(queryRoots.dashboardTrailing).toEqual(['dashboard', 'trailing']);
    expect(queryKeys.tasks({ due: 'today' })).toEqual(['tasks', { due: 'today' }]);
    expect(queryKeys.feedback({ page: 1 })).toEqual(['feedback', { page: 1 }]);
    expect(queryKeys.settings('products')).toEqual(['settings', 'products']);
    expect(queryKeys.rules('versions')).toEqual(['rules', 'versions']);
    expect(queryKeys.companies('institutions')).toEqual(['companies', 'institutions']);
    expect(queryKeys.portfolio({ dimension: 'company' })).toEqual(['portfolio', { dimension: 'company' }]);
    expect(queryKeys.birthdays()).toEqual(['birthdays', 'week']);
    expect(queryKeys.reminders()).toEqual(['reminders']);
    expect(queryRoots.portfolio).toEqual(['portfolio']);
    expect(queryRoots.birthdays).toEqual(['birthdays']);
    expect(queryRoots.clients).toEqual(['clients']);
  });
});

describe('invalidation map', () => {
  it('covers every mutation', () => {
    for (const name of mutationNames) {
      expect(invalidationKeys(name).length).toBeGreaterThan(0);
    }
  });

  it('refreshes the client list, that client, the dashboard, birthdays, and the manufacturer chips', () => {
    expect(invalidationKeys('saveClient', { clientId: 'c1' })).toEqual([
      ['clients'],
      ['client', 'c1'],
      ['dashboard'],
      ['birthdays'],
      ['reminders'],
      ['holdings', 'c1'],
      ['commissions', 'c1'],
      ['deals'],
      ['portfolio'],
      ['dashboard', 'trailing'],
      ['forecast'],
    ]);
    for (const name of ['archiveClient', 'restoreClient'] as const) {
      expect(invalidationKeys(name, { clientId: 'c1' })).toEqual([
        ['clients'],
        ['client', 'c1'],
        ['dashboard'],
        ['birthdays'],
        ['reminders'],
        ['portfolio'],
        ['dashboard', 'trailing'],
        ['clientActivity', 'c1'],
      ]);
    }
    for (const name of ['mergeClients', 'importClients'] as const) {
      expect(invalidationKeys(name, { clientId: 'c1' })).toEqual([
        ['clients'],
        ['client', 'c1'],
        ['dashboard'],
        ['birthdays'],
        ['reminders'],
        ['portfolio'],
      ]);
    }
    expect(invalidationKeys('saveClient', { clientId: 'c1' })).toContainEqual(queryRoots.clients);
  });

  it('refreshes holdings, deals, targets, and the portfolio after a holding or a deal', () => {
    expect(invalidationKeys('saveHolding', { clientId: 'c1' })).toEqual([
      ['clients'],
      ['client', 'c1'],
      ['holdings', 'c1'],
      ['commissions', 'c1'],
      ['deals'],
      ['dashboard'],
      ['dashboard', 'trailing'],
      ['targets'],
      ['portfolio'],
      ['followUps'],
      ['forecast'],
      ['clientActivity', 'c1'],
    ]);
    expect(invalidationKeys('saveDeal', { clientId: 'c1' })).toEqual(invalidationKeys('saveHolding', { clientId: 'c1' }));
  });

  it('refreshes the pipeline, the book, and the targets when an expected deal is executed', () => {
    expect(invalidationKeys('executeExpected', { clientId: 'c1' })).toEqual([
      ['expectedDeals'],
      ['deals'],
      ['holdings', 'c1'],
      ['client', 'c1'],
      ['dashboard'],
      ['dashboard', 'trailing'],
      ['targets'],
      ['portfolio'],
      ['forecast'],
      ['clientActivity', 'c1'],
    ]);
  });

  it('refreshes the pipeline, the dashboard, and the deals book when an expected deal is cancelled', () => {
    expect(invalidationKeys('cancelExpected')).toEqual([
      ['expectedDeals'],
      ['dashboard'],
      ['dashboard', 'trailing'],
      ['deals'],
      ['targets'],
    ]);
  });

  it('refreshes the client list and the timeline after a contact is logged', () => {
    expect(invalidationKeys('recordContact', { clientId: 'c1' })).toEqual([
      ['clients'],
      ['client', 'c1'],
      ['dashboard'],
      ['birthdays'],
      ['reminders'],
      ['clientActivity', 'c1'],
      ['clientTasks', 'c1'],
    ]);
  });

  it('refreshes only feedback after a note is submitted or its status changes', () => {
    expect(invalidationKeys('saveFeedback')).toEqual([['feedback']]);
    expect(invalidationKeys('setFeedbackStatus')).toEqual([['feedback']]);
  });
});
