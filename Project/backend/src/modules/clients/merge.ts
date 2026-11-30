import { DomainError } from '../../domain/errors.js';

export interface MergeClient {
  id: string;
  tenantId: string;
  fullName: string;
  mergedIntoClientId: string | null;
}

export interface MergeState {
  clients: MergeClient[];
  lines: Array<{ id: string; clientId: string }>;
  deals: Array<{ id: string; clientId: string }>;
}

export function applyClientMerge(
  state: MergeState,
  tenantId: string,
  survivorId: string,
  absorbId: string,
): MergeState {
  const survivor = state.clients.find((client) => client.id === survivorId);
  const absorb = state.clients.find((client) => client.id === absorbId);
  if (!survivor || !absorb || survivor.tenantId !== tenantId || absorb.tenantId !== tenantId) {
    throw new DomainError('CLIENT_NOT_FOUND');
  }
  if (survivorId === absorbId) {
    throw new DomainError('MERGE_SAME_CLIENT');
  }
  if (survivor.mergedIntoClientId || absorb.mergedIntoClientId) {
    throw new DomainError('ALREADY_MERGED');
  }
  return {
    clients: state.clients.map((client) => {
      if (client.id === absorbId || client.mergedIntoClientId === absorbId) {
        return { ...client, mergedIntoClientId: survivorId };
      }
      return client;
    }),
    lines: state.lines.map((line) => (line.clientId === absorbId ? { ...line, clientId: survivorId } : line)),
    deals: state.deals.map((deal) => (deal.clientId === absorbId ? { ...deal, clientId: survivorId } : deal)),
  };
}
