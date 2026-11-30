import { DomainError } from '../../domain/errors.js';
import { levenshtein, normalizeClientName, reviewName, type NameReview, type ReviewPattern } from './names.js';

export interface ImportSourceRow {
  lineNumber: number;
  rawName: string;
}

export interface ExistingClientName {
  id: string;
  normalizedName: string;
  needsReview: boolean;
  reviewReason: string | null;
}

export interface PlannedLine {
  lineNumber: number;
  rawName: string;
  normalizedName: string;
}

export interface PlannedClient {
  normalizedName: string;
  displayName: string;
  existingId: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  lines: PlannedLine[];
}

export interface ReviewUpdate {
  id: string;
  needsReview: boolean;
  reviewReason: string | null;
}

export interface ImportPlan {
  alreadyImported: boolean;
  totalRows: number;
  skipped: number;
  uniqueClients: number;
  merged: number;
  needsReview: number;
  created: number;
  reused: number;
  clients: PlannedClient[];
  lines: PlannedLine[];
  existingReviewUpdates: ReviewUpdate[];
}

export interface RenameUpdate {
  id: string;
  normalizedName: string;
  fullName: string | null;
  needsReview: boolean;
  reviewReason: string | null;
}

function uniqueNames(names: readonly string[]): string[] {
  return [...new Set(names)];
}

export function planImport(input: {
  rows: ImportSourceRow[];
  patterns: readonly ReviewPattern[];
  existing: readonly ExistingClientName[];
  contentHash: string;
  knownHashes: readonly string[];
}): ImportPlan {
  let skipped = 0;
  const groups = new Map<string, PlannedLine[]>();
  for (const row of input.rows) {
    const normalizedName = normalizeClientName(row.rawName);
    if (!normalizedName) {
      skipped += 1;
      continue;
    }
    const line: PlannedLine = { lineNumber: row.lineNumber, rawName: row.rawName, normalizedName };
    const bucket = groups.get(normalizedName);
    if (bucket) {
      bucket.push(line);
    } else {
      groups.set(normalizedName, [line]);
    }
  }

  const namedRows = [...groups.values()].reduce((sum, lines) => sum + lines.length, 0);
  const incomingNames = [...groups.keys()];
  const existingByName = new Map(input.existing.map((client) => [client.normalizedName, client]));
  const universe = uniqueNames([...incomingNames, ...input.existing.map((client) => client.normalizedName)]);
  const incomingSet = new Set(incomingNames);

  const clients: PlannedClient[] = incomingNames.map((normalizedName) => {
    const lines = groups.get(normalizedName) ?? [];
    const peers = universe.filter((name) => name !== normalizedName);
    const review = reviewName(normalizedName, peers, input.patterns);
    const existing = existingByName.get(normalizedName);
    return {
      normalizedName,
      displayName: normalizedName,
      existingId: existing?.id ?? null,
      needsReview: review.needsReview,
      reviewReason: review.reviewReason,
      lines,
    };
  });

  const existingReviewUpdates: ReviewUpdate[] = [];
  for (const client of input.existing) {
    if (incomingSet.has(client.normalizedName)) continue;
    const similarToIncoming = incomingNames.some((name) => levenshtein(name, client.normalizedName) === 1);
    if (!similarToIncoming) continue;
    const peers = universe.filter((name) => name !== client.normalizedName);
    const review: NameReview = reviewName(client.normalizedName, peers, input.patterns);
    if (review.needsReview === client.needsReview && review.reviewReason === client.reviewReason) continue;
    existingReviewUpdates.push({ id: client.id, ...review });
  }

  const uniqueClients = clients.length;
  const merged = namedRows - uniqueClients;
  const needsReview = clients.filter((client) => client.needsReview).length;
  const alreadyImported = input.knownHashes.includes(input.contentHash);
  const reused = alreadyImported ? uniqueClients : clients.filter((client) => client.existingId).length;
  const created = alreadyImported ? 0 : uniqueClients - reused;

  return {
    alreadyImported,
    totalRows: input.rows.length,
    skipped,
    uniqueClients,
    merged,
    needsReview,
    created,
    reused,
    clients,
    lines: clients.flatMap((client) => client.lines),
    existingReviewUpdates: alreadyImported ? [] : existingReviewUpdates,
  };
}

export function planRename(input: {
  clientId: string;
  nextRawName: string;
  clients: readonly ExistingClientName[];
  patterns: readonly ReviewPattern[];
}): RenameUpdate[] {
  const self = input.clients.find((client) => client.id === input.clientId);
  if (!self) {
    throw new DomainError('CLIENT_NOT_FOUND');
  }
  const normalizedName = normalizeClientName(input.nextRawName);
  if (normalizedName.length < 2) {
    throw new DomainError('NAME_TOO_SHORT');
  }
  const taken = input.clients.some((client) => client.id !== self.id && client.normalizedName === normalizedName);
  if (taken) {
    throw new DomainError('DUPLICATE_CLIENT_NAME');
  }

  const oldName = self.normalizedName;
  const nextClients = input.clients.map((client) =>
    client.id === self.id ? { ...client, normalizedName } : client,
  );
  const universe = nextClients.map((client) => client.normalizedName);
  const updates: RenameUpdate[] = [];
  for (const client of nextClients) {
    const touched =
      client.id === self.id ||
      levenshtein(client.normalizedName, oldName) === 1 ||
      levenshtein(client.normalizedName, normalizedName) === 1;
    if (!touched) continue;
    const peers = universe.filter((name) => name !== client.normalizedName);
    const review = reviewName(client.normalizedName, peers, input.patterns);
    updates.push({
      id: client.id,
      normalizedName: client.normalizedName,
      fullName: client.id === self.id ? normalizedName : null,
      needsReview: review.needsReview,
      reviewReason: review.reviewReason,
    });
  }
  return updates;
}
