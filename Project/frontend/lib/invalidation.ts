import { queryRoots } from './queryKeys';

export const mutationNames = [
  'saveClient',
  'archiveClient',
  'restoreClient',
  'mergeClients',
  'importClients',
  'importWorkbook',
  'saveHolding',
  'saveBalances',
  'saveDeal',
  'saveExpected',
  'executeExpected',
  'cancelExpected',
  'completeTask',
  'saveTask',
  'saveFeedback',
  'setFeedbackStatus',
  'saveTarget',
  'saveSettings',
  'saveAgreement',
  'saveCompany',
  'saveFollowUp',
  'winFollowUp',
  'loseFollowUp',
  'updateFollowUp',
  'recordContact',
  'dismissReminder',
] as const;

export type MutationName = (typeof mutationNames)[number];

export interface InvalidationScope {
  clientId?: string;
  month?: string;
}

type QueryKey = readonly unknown[];

function scoped(root: readonly unknown[], id?: string): QueryKey {
  return id ? [...root, id] : root;
}

const clientListKeys: QueryKey[] = [queryRoots.clients];

function clientChange(scope: InvalidationScope): QueryKey[] {
  return [...clientListKeys, scoped(queryRoots.client, scope.clientId), queryRoots.dashboard, queryRoots.birthdays, queryRoots.reminders];
}

/**
 * Manufacturer chips are the `manufacturers` field of the clients list, so
 * `clients` is the key that refreshes them.
 * A holding or deal also moves the client card, the holdings list, the deals
 * list, the dashboard, and every monthly target.
 */
export function invalidationKeys(name: MutationName, scope: InvalidationScope = {}): QueryKey[] {
  switch (name) {
    case 'saveClient':
      return [
        ...clientChange(scope),
        scoped(queryRoots.holdings, scope.clientId),
        scoped(queryRoots.commissions, scope.clientId),
        queryRoots.deals,
        queryRoots.portfolio,
        queryRoots.dashboardTrailing,
        queryRoots.forecast,
      ];
    case 'archiveClient':
    case 'restoreClient':
      return [...clientChange(scope), queryRoots.portfolio, queryRoots.dashboardTrailing, ['clientActivity', scope.clientId ?? '']];
    case 'mergeClients':
    case 'importClients':
      return [...clientChange(scope), queryRoots.portfolio];
    case 'importWorkbook':
      return [
        ...clientChange(scope),
        queryRoots.portfolio,
        queryRoots.deals,
        queryRoots.dashboardTrailing,
        queryRoots.holdings,
        queryRoots.tasks,
        ['clientActivity'],
      ];
    case 'saveHolding':
      return [
        queryRoots.clients,
        scoped(queryRoots.client, scope.clientId),
        scoped(queryRoots.holdings, scope.clientId),
        scoped(queryRoots.commissions, scope.clientId),
        queryRoots.deals,
        queryRoots.dashboard,
        queryRoots.dashboardTrailing,
        queryRoots.targets,
        queryRoots.portfolio,
        queryRoots.followUps,
        queryRoots.forecast,
        ['clientActivity', scope.clientId ?? ''],
      ];
    case 'saveDeal':
      return [
        queryRoots.clients,
        scoped(queryRoots.client, scope.clientId),
        scoped(queryRoots.holdings, scope.clientId),
        scoped(queryRoots.commissions, scope.clientId),
        queryRoots.deals,
        queryRoots.dashboard,
        queryRoots.dashboardTrailing,
        queryRoots.targets,
        queryRoots.portfolio,
        queryRoots.followUps,
        queryRoots.forecast,
        ['clientActivity', scope.clientId ?? ''],
      ];
    case 'saveBalances':
      return [
        scoped(queryRoots.client, scope.clientId),
        scoped(queryRoots.holdings, scope.clientId),
        scoped(queryRoots.commissions, scope.clientId),
        queryRoots.clients,
        queryRoots.deals,
        queryRoots.dashboard,
        queryRoots.dashboardTrailing,
        queryRoots.tasks,
        queryRoots.reminders,
        queryRoots.targets,
        queryRoots.portfolio,
        ['clientActivity', scope.clientId ?? ''],
      ];
    case 'saveExpected':
    case 'cancelExpected':
      return [queryRoots.expectedDeals, queryRoots.dashboard, queryRoots.dashboardTrailing, queryRoots.deals, queryRoots.targets];
    case 'recordContact':
      return [...clientChange(scope), ['clientActivity', scope.clientId ?? ''], scoped(queryRoots.clientTasks, scope.clientId)];
    case 'executeExpected':
      return [
        queryRoots.expectedDeals,
        queryRoots.deals,
        scoped(queryRoots.holdings, scope.clientId),
        scoped(queryRoots.client, scope.clientId),
        queryRoots.dashboard,
        queryRoots.dashboardTrailing,
        queryRoots.targets,
        queryRoots.portfolio,
        queryRoots.forecast,
        ['clientActivity', scope.clientId ?? ''],
      ];
    case 'completeTask':
    case 'saveTask':
      return [
        queryRoots.tasks,
        scoped(queryRoots.clientTasks, scope.clientId),
        scoped(queryRoots.client, scope.clientId),
        queryRoots.dashboard,
        queryRoots.reminders,
        ['clientActivity', scope.clientId ?? ''],
      ];
    case 'saveFeedback':
    case 'setFeedbackStatus':
      return [queryRoots.feedback];
    case 'saveTarget':
      return [queryRoots.targets, queryRoots.dashboard];
    case 'saveFollowUp':
    case 'loseFollowUp':
    case 'updateFollowUp':
      return [queryRoots.followUps, queryRoots.dashboard, queryRoots.reminders];
    case 'winFollowUp':
      return [queryRoots.followUps, queryRoots.clients, queryRoots.dashboard, queryRoots.reminders];
    case 'dismissReminder':
      return [queryRoots.reminders];
    case 'saveSettings':
      return [queryRoots.settings, queryRoots.rules, queryRoots.dashboard, queryRoots.forecast];
    case 'saveAgreement':
      return [queryRoots.rules, queryRoots.dashboard, queryRoots.forecast];
    case 'saveCompany':
      return [queryRoots.companies, queryRoots.settings];
    default:
      return [];
  }
}
