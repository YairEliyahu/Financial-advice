import { createHash } from 'node:crypto';
import { pageWindow } from '../pagination.js';
import { labels } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { withTenantTransaction, type Db } from '../../db/transaction.js';
import { ageInJerusalem } from './age.js';
import * as clientsModel from './clients.model.js';
import { planImport, planRename } from './importPlan.js';
import { decryptIdNumber, encryptIdNumber, idNumberBlindIndex, maskIdNumber } from './idNumber.js';
import { applyClientMerge } from './merge.js';
import { defaultReviewPatterns, levenshtein, normalizeClientName, reviewName, type ReviewPattern } from './names.js';
import { parseWorkbook } from './bookImport.js';
import type { ImportProgress } from './importProgress.js';
import { buildClientsWorkbook, readClientNameColumn, type ClientExportRow } from './workbook.js';
import { applyFormProducts, type FormProductInput } from './clientFormProducts.js';
import { applyAssetClawback } from '../clawback/clawback.apply.js';
import { listAssets } from '../assets/assets.model.js';
import { closeAsset } from '../assets/assets.rules.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { quarterContaining } from '../../../../shared/quarter.js';

export interface ClientView {
  id: string;
  fullName: string;
  idNumberMasked: string;
  birthDate: string | null;
  age: number | null;
  isBasePortfolio: boolean;
  status: string;
  statusLabel: string;
  phone: string | null;
  email: string | null;
  joinedOn: string | null;
  sourceId: string | null;
  sourceLabel: string | null;
  statusId: string | null;
  notes: string | null;
  lastContactOn: string | null;
  nextContactOn: string | null;
  latestActivityOn: string | null;
  nextActionText: string | null;
  nextActionDate: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  staleQuarter: boolean;
}

export interface ClientDetail extends ClientView {
  dealCount: number;
  importLineCount: number;
}

export interface ClientListQuery {
  q?: string;
  sourceId?: string;
  statusId?: string;
  needsReview?: boolean;
  manufacturerId?: string;
  productId?: string;
  sort?: 'name' | 'age' | 'joined' | 'nextAction';
  archived?: boolean;
  quietMonths?: 3 | 6;
  staleQuarter?: boolean;
  overdueNextAction?: boolean;
  page?: number;
  pageSize?: number;
  limit?: number;
  offset?: number;
}

export interface ClientListResult {
  clients: ClientView[];
  total: number;
  allCount: number;
  page: number;
  pageSize: number;
  limit: number;
  offset: number;
  manufacturers: clientsModel.ManufacturerClientCount[];
}

export interface ImportReviewClient {
  clientId: string;
  name: string;
  reason: string;
}

export interface ImportSummary {
  totalRows: number;
  uniqueClients: number;
  merged: number;
  skipped: number;
  needsReview: number;
  created: number;
  reused: number;
  alreadyImported: boolean;
  reviews: ImportReviewClient[];
}

function statusLabel(client: clientsModel.ClientRecord): string {
  if (client.statusName) return client.statusName;
  return client.status === 'INACTIVE' ? labels.inactive : labels.active;
}

function present(client: clientsModel.ClientRecord, now = new Date()): ClientView {
  let masked: string = labels.clientsPage.noId;
  if (client.idNumberIv && client.idNumberCiphertext && client.idNumberAuthTag) {
    try {
      masked = maskIdNumber(
        decryptIdNumber({
          iv: client.idNumberIv,
          ciphertext: client.idNumberCiphertext,
          authTag: client.idNumberAuthTag,
        }),
      );
    } catch (error) {
      console.error('Failed to decrypt an id number', error);
      masked = '••••';
    }
  }
  return {
    id: client.id,
    fullName: client.fullName,
    idNumberMasked: masked,
    birthDate: client.birthDate,
    age: client.birthDate ? ageInJerusalem(client.birthDate, now) : null,
    isBasePortfolio: client.isBasePortfolio,
    status: client.status,
    statusLabel: statusLabel(client),
    phone: client.phone,
    email: client.email,
    joinedOn: client.joinedOn,
    sourceId: client.sourceId,
    sourceLabel: client.sourceName,
    statusId: client.statusId,
    notes: client.notes,
    lastContactOn: client.lastContactOn,
    nextContactOn: client.nextContactOn,
    latestActivityOn: client.latestActivityOn,
    nextActionText: client.nextActionText,
    nextActionDate: client.nextActionDate,
    needsReview: client.needsReview,
    reviewReason: client.reviewReason,
    staleQuarter: client.staleQuarter,
  };
}

function presentDetail(client: clientsModel.ClientRecord, now = new Date()): ClientDetail {
  return { ...present(client, now), dealCount: client.dealCount, importLineCount: client.importLineCount };
}

function toExportRow(client: ClientView): ClientExportRow {
  return {
    fullName: client.fullName,
    age: client.age,
    birthDate: client.birthDate,
    phone: client.phone,
    email: client.email,
    joinedOn: client.joinedOn,
    sourceLabel: client.sourceLabel,
    statusLabel: client.statusLabel,
    notes: client.notes,
    needsReview: client.needsReview,
    reviewReason: client.reviewReason,
    lastContactOn: client.lastContactOn,
    nextContactOn: client.nextContactOn,
  };
}

function writeFrom(
  existing: clientsModel.ClientRecord | null,
  input: Partial<clientsModel.ClientWrite> & { fullName: string; normalizedName: string },
): clientsModel.ClientWrite {
  return {
    fullName: input.fullName,
    normalizedName: input.normalizedName,
    idNumberIv: input.idNumberIv !== undefined ? input.idNumberIv : (existing?.idNumberIv ?? null),
    idNumberCiphertext:
      input.idNumberCiphertext !== undefined ? input.idNumberCiphertext : (existing?.idNumberCiphertext ?? null),
    idNumberAuthTag: input.idNumberAuthTag !== undefined ? input.idNumberAuthTag : (existing?.idNumberAuthTag ?? null),
    idNumberHash: input.idNumberHash !== undefined ? input.idNumberHash : (existing?.idNumberHash ?? null),
    birthDate: input.birthDate !== undefined ? input.birthDate : (existing?.birthDate ?? null),
    isBasePortfolio: input.isBasePortfolio ?? existing?.isBasePortfolio ?? false,
    status: input.status ?? existing?.status ?? 'ACTIVE',
    phone: input.phone !== undefined ? input.phone : (existing?.phone ?? null),
    email: input.email !== undefined ? input.email : (existing?.email ?? null),
    joinedOn: input.joinedOn !== undefined ? input.joinedOn : (existing?.joinedOn ?? null),
    sourceId: input.sourceId !== undefined ? input.sourceId : (existing?.sourceId ?? null),
    statusId: input.statusId !== undefined ? input.statusId : (existing?.statusId ?? null),
    notes: input.notes !== undefined ? input.notes : (existing?.notes ?? null),
    lastContactOn: input.lastContactOn !== undefined ? input.lastContactOn : (existing?.lastContactOn ?? null),
    nextContactOn: input.nextContactOn !== undefined ? input.nextContactOn : (existing?.nextContactOn ?? null),
    nextActionText: input.nextActionText !== undefined ? input.nextActionText : (existing?.nextActionText ?? null),
    nextActionDate: input.nextActionDate !== undefined ? input.nextActionDate : (existing?.nextActionDate ?? null),
    needsReview: input.needsReview ?? existing?.needsReview ?? false,
    reviewReason: input.reviewReason !== undefined ? input.reviewReason : (existing?.reviewReason ?? null),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error != null && 'code' in error && error.code === '23505';
}

function isIdHashViolation(error: unknown): boolean {
  return (
    isUniqueViolation(error) &&
    typeof error === 'object' &&
    error != null &&
    'constraint' in error &&
    String(error.constraint).includes('id_hash')
  );
}

async function patternsFor(db: Parameters<typeof clientsModel.listReviewPatterns>[0]): Promise<ReviewPattern[]> {
  const stored = await clientsModel.listReviewPatterns(db);
  return stored.length > 0 ? stored : defaultReviewPatterns;
}

export async function clientActivity(tenantId: string, clientId: string) {
  return withTenantTransaction(tenantId, (db) => clientsModel.listClientActivity(db, clientId));
}

export async function recordContact(
  tenantId: string,
  clientId: string,
  input: { happenedOn: string; note?: string | null },
): Promise<ClientDetail> {
  const today = jerusalemToday();
  if (input.happenedOn > today) throw new DomainError('DATE_IN_FUTURE');
  const note = input.note?.trim() ?? '';
  if (note.length > 120) throw new DomainError('CONTACT_NOTE', 'ההערה ארוכה מדי');
  const label = note.length > 0 ? `נרשם קשר: ${note}` : 'נרשם קשר';
  const client = await withTenantTransaction(tenantId, async (db) => {
    const existing = await clientsModel.findClient(db, clientId);
    if (!existing || existing.mergedIntoClientId) throw new DomainError('CLIENT_NOT_FOUND');
    if (existing.archivedAt) throw new DomainError('CLIENT_ARCHIVED');
    const saved = await clientsModel.insertContactActivity(db, clientId, label, input.happenedOn);
    if (!saved) throw new DomainError('CLIENT_NOT_FOUND');
    return clientsModel.findClient(db, clientId);
  });
  if (!client) throw new DomainError('CLIENT_NOT_FOUND');
  return presentDetail(client);
}

export async function listClients(tenantId: string, filter: ClientListQuery = {}): Promise<ClientListResult> {
  const window = pageWindow(filter);
  const quarter = quarterContaining(jerusalemToday());
  const pageResult = await withTenantTransaction(tenantId, (db) =>
    clientsModel.listClients(db, {
      ...filter,
      idNumberHash: filter.q ? idNumberBlindIndex(filter.q) : null,
      quarterStart: quarter.start,
      quarterEnd: quarter.end,
      today: jerusalemToday(),
      limit: window.limit,
      offset: window.offset,
    }),
  );
  return {
    clients: pageResult.clients.map((client) => present(client)),
    total: pageResult.total,
    allCount: pageResult.allCount,
    page: window.page,
    pageSize: window.pageSize,
    limit: window.limit,
    offset: window.offset,
    manufacturers: pageResult.manufacturers,
  };
}

export async function getClient(tenantId: string, clientId: string): Promise<ClientDetail> {
  const client = await withTenantTransaction(tenantId, (db) => clientsModel.findClient(db, clientId));
  if (!client || client.mergedIntoClientId) {
    throw new DomainError('CLIENT_NOT_FOUND');
  }
  return presentDetail(client);
}

export interface ClientInput {
  fullName: string;
  idNumber?: string;
  birthDate?: string | null;
  isBasePortfolio?: boolean;
  status?: 'ACTIVE' | 'INACTIVE';
  phone?: string | null;
  email?: string | null;
  joinedOn?: string | null;
  sourceId?: string | null;
  statusId?: string | null;
  notes?: string | null;
  lastContactOn?: string | null;
  nextContactOn?: string | null;
  nextActionText?: string | null;
  nextActionDate?: string | null;
  needsReview?: boolean;
  products?: FormProductInput[];
}

export async function createClient(tenantId: string, input: ClientInput): Promise<ClientView> {
  try {
    return await withTenantTransaction(tenantId, async (db) => {
      const client = await createClientOn(db, tenantId, input);
      if (input.products && input.products.length > 0) {
        await applyFormProducts(db, tenantId, client.id, input.products);
      }
      return client;
    });
  } catch (error) {
    if (isIdHashViolation(error)) throw new DomainError('DUPLICATE_ID_NUMBER');
    throw error;
  }
}

export async function createClientOn(db: Db, tenantId: string, input: ClientInput): Promise<ClientView> {
  const normalizedName = normalizeClientName(input.fullName);
  if (normalizedName.length < 2) {
    throw new DomainError('NAME_TOO_SHORT');
  }
  const encrypted = input.idNumber && input.idNumber.trim() !== '' ? encryptIdNumber(input.idNumber.trim()) : null;
  const idNumberHash = input.idNumber && input.idNumber.trim() !== '' ? idNumberBlindIndex(input.idNumber) : null;
  const client = await (async () => {
    const patterns = await patternsFor(db);
    const existing = await clientsModel.listActiveNames(db);
    if (existing.some((row) => row.normalizedName === normalizedName)) {
      throw new DomainError('DUPLICATE_CLIENT_NAME');
    }
    const peers = existing.map((row) => row.normalizedName);
    const review = reviewName(normalizedName, peers, patterns);
    for (const row of existing) {
      if (levenshtein(row.normalizedName, normalizedName) !== 1) continue;
      const partner = reviewName(
        row.normalizedName,
        [...peers.filter((name) => name !== row.normalizedName), normalizedName],
        patterns,
      );
      await clientsModel.setReview(db, row.id, partner);
    }
    let status = input.status ?? 'ACTIVE';
    let statusId = input.statusId ?? null;
    if (statusId) {
      const match = await clientsModel.findStatusById(db, statusId);
      if (!match) throw new DomainError('SETTINGS_NOT_FOUND');
      if (match.legacyKey === 'ACTIVE' || match.legacyKey === 'INACTIVE') status = match.legacyKey;
    } else {
      const match = await clientsModel.findStatusByLegacy(db, status);
      statusId = match?.id ?? null;
    }
    return clientsModel.insertClient(
      db,
      tenantId,
      writeFrom(null, {
        fullName: normalizedName,
        normalizedName,
        idNumberIv: encrypted?.iv ?? null,
        idNumberCiphertext: encrypted?.ciphertext ?? null,
        idNumberAuthTag: encrypted?.authTag ?? null,
        idNumberHash,
        birthDate: input.birthDate ?? null,
        isBasePortfolio: input.isBasePortfolio ?? false,
        status,
        phone: input.phone ?? null,
        email: input.email ?? null,
        joinedOn: input.joinedOn ?? null,
        sourceId: input.sourceId ?? null,
        statusId,
        notes: input.notes ?? null,
        lastContactOn: input.lastContactOn ?? null,
        nextContactOn: input.nextContactOn ?? null,
        nextActionText: input.nextActionText ?? null,
        nextActionDate: input.nextActionDate ?? null,
        needsReview: input.needsReview ?? review.needsReview,
        reviewReason: review.reviewReason,
      }),
    );
  })();
  return present(client);
}

export async function updateClient(
  tenantId: string,
  clientId: string,
  input: Partial<ClientInput>,
): Promise<ClientView> {
  try {
    return await withTenantTransaction(tenantId, async (db) => {
      const client = await updateClientOn(db, clientId, input);
      if (input.products && input.products.length > 0) {
        await applyFormProducts(db, tenantId, clientId, input.products);
      }
      return client;
    });
  } catch (error) {
    if (isIdHashViolation(error)) throw new DomainError('DUPLICATE_ID_NUMBER');
    throw error;
  }
}

export async function updateClientOn(
  db: Db,
  clientId: string,
  input: Partial<ClientInput>,
): Promise<ClientView> {
  return (async () => {
    const existing = await clientsModel.findClient(db, clientId);
    if (!existing || existing.mergedIntoClientId) {
      throw new DomainError('CLIENT_NOT_FOUND');
    }
    const patterns = await patternsFor(db);
    const active = await clientsModel.listActiveNames(db);
    let fullName = existing.fullName;
    let normalizedName = existing.normalizedName;
    let needsReview = existing.needsReview;
    let reviewReason = existing.reviewReason;
    if (input.fullName != null) {
      const updates = planRename({
        clientId,
        nextRawName: input.fullName,
        clients: active,
        patterns,
      });
      for (const update of updates) {
        if (update.id === clientId) {
          fullName = update.fullName ?? fullName;
          normalizedName = update.normalizedName;
          needsReview = update.needsReview;
          reviewReason = update.reviewReason;
        } else {
          await clientsModel.setReview(db, update.id, {
            needsReview: update.needsReview,
            reviewReason: update.reviewReason,
          });
        }
      }
    }
    if (input.needsReview === false) {
      needsReview = false;
      reviewReason = null;
    }
    let status = input.status ?? existing.status;
    let statusId = input.statusId !== undefined ? input.statusId : existing.statusId;
    if (input.statusId) {
      const match = await clientsModel.findStatusById(db, input.statusId);
      if (!match) throw new DomainError('SETTINGS_NOT_FOUND');
      if (match.legacyKey === 'ACTIVE' || match.legacyKey === 'INACTIVE') status = match.legacyKey;
    } else if (input.status && input.statusId === undefined) {
      const match = await clientsModel.findStatusByLegacy(db, input.status);
      statusId = match?.id ?? existing.statusId;
    }
    const encrypted = input.idNumber && input.idNumber.trim() !== '' ? encryptIdNumber(input.idNumber.trim()) : null;
    const idNumberHash = input.idNumber && input.idNumber.trim() !== '' ? idNumberBlindIndex(input.idNumber) : null;
    const client = await clientsModel.updateClient(
      db,
      clientId,
      writeFrom(existing, {
        fullName,
        normalizedName,
        ...(encrypted
          ? {
              idNumberIv: encrypted.iv,
              idNumberCiphertext: encrypted.ciphertext,
              idNumberAuthTag: encrypted.authTag,
              idNumberHash,
            }
          : {}),
        ...(input.birthDate !== undefined ? { birthDate: input.birthDate } : {}),
        ...(input.isBasePortfolio != null ? { isBasePortfolio: input.isBasePortfolio } : {}),
        status,
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.joinedOn !== undefined ? { joinedOn: input.joinedOn } : {}),
        ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
        statusId,
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.lastContactOn !== undefined ? { lastContactOn: input.lastContactOn } : {}),
        ...(input.nextContactOn !== undefined ? { nextContactOn: input.nextContactOn } : {}),
        ...(input.nextActionText !== undefined ? { nextActionText: input.nextActionText } : {}),
        ...(input.nextActionDate !== undefined ? { nextActionDate: input.nextActionDate } : {}),
        needsReview,
        reviewReason,
      }),
    );
    return present(client);
  })().catch((error: unknown) => {
    if (isIdHashViolation(error)) throw new DomainError('DUPLICATE_ID_NUMBER');
    throw error;
  });
}

export async function clientLeft(tenantId: string, clientId: string, leftOn: string): Promise<ClientDetail> {
  const client = await withTenantTransaction(tenantId, async (db) => {
    const assets = await listAssets(db, clientId);
    const today = jerusalemToday();
    for (const asset of assets) {
      if (asset.status === 'closed') continue;
      closeAsset({ openedOn: asset.openedOn }, leftOn, today);
      await applyAssetClawback(db, tenantId, asset.id, leftOn);
    }
    return clientsModel.markClientLeft(db, clientId, leftOn);
  });
  if (!client) throw new DomainError('CLIENT_NOT_FOUND');
  return presentDetail(client);
}

export async function archiveClient(tenantId: string, clientId: string): Promise<ClientDetail> {
  const client = await withTenantTransaction(tenantId, (db) => clientsModel.archiveClient(db, clientId));
  if (!client) throw new DomainError('CLIENT_NOT_FOUND');
  return presentDetail(client);
}

export async function restoreClient(tenantId: string, clientId: string): Promise<ClientDetail> {
  try {
    const client = await withTenantTransaction(tenantId, (db) => clientsModel.restoreClient(db, clientId));
    if (!client) throw new DomainError('CLIENT_NOT_FOUND');
    return presentDetail(client);
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError('DUPLICATE_CLIENT_NAME');
    throw error;
  }
}

export async function requireClient(tenantId: string, clientId: string): Promise<clientsModel.ClientRecord> {
  const client = await withTenantTransaction(tenantId, (db) => clientsModel.findClient(db, clientId));
  if (!client) {
    throw new DomainError('CLIENT_NOT_FOUND');
  }
  return client;
}

function summaryOf(plan: ReturnType<typeof planImport>, ids: ReadonlyMap<string, string>): ImportSummary {
  return {
    totalRows: plan.totalRows,
    uniqueClients: plan.uniqueClients,
    merged: plan.merged,
    skipped: plan.skipped,
    needsReview: plan.needsReview,
    created: plan.created,
    reused: plan.reused,
    alreadyImported: plan.alreadyImported,
    reviews: plan.clients.flatMap((client) => {
      if (!client.needsReview || !client.reviewReason) return [];
      const clientId = client.existingId ?? ids.get(client.normalizedName);
      if (!clientId) return [];
      return [{ clientId, name: client.displayName, reason: client.reviewReason }];
    }),
  };
}

/** Names-only writer. Refuses a file that has product columns so it cannot swallow the wide book. */
export async function writeNameImport(
  db: Db,
  tenantId: string,
  buffer: Buffer,
  fileName: string,
  onProgress?: (event: ImportProgress) => Promise<void>,
): Promise<ImportSummary> {
  const contentHash = createHash('sha256').update(buffer).digest('hex');
  const rows = await readClientNameColumn(buffer);
  const patterns = await patternsFor(db);
  const existing = await clientsModel.listActiveNames(db);
  const knownHashes = await clientsModel.listBatchHashes(db);
  const plan = planImport({ rows, patterns, existing, contentHash, knownHashes });
  const named = Math.max(rows.length, 1);
  for (let index = 0; index < rows.length; index += 1) {
    await onProgress?.({ stage: 'check', label: `בודק שורות (${index + 1}/${rows.length})`, done: index + 1, total: rows.length, percent: 0 });
  }
  if (rows.length === 0) {
    await onProgress?.({ stage: 'check', label: `בודק שורות (0/${named})`, done: 0, total: named, percent: 0 });
  }
  if (plan.alreadyImported) {
    return summaryOf(plan, new Map());
  }
  const activeStatus = await clientsModel.findStatusByLegacy(db, 'ACTIVE');
  const batchId = await clientsModel.insertBatch(db, tenantId, {
    contentHash,
    fileName,
    totalRows: plan.totalRows,
    uniqueClients: plan.uniqueClients,
    merged: plan.merged,
    skipped: plan.skipped,
    needsReview: plan.needsReview,
    created: plan.created,
    reused: plan.reused,
  });
  const ids = new Map<string, string>();
  let saved = 0;
  for (const planned of plan.clients) {
    let clientId = planned.existingId;
    if (!clientId) {
      try {
        const created = await clientsModel.insertClient(
          db,
          tenantId,
          writeFrom(null, {
            fullName: planned.displayName,
            normalizedName: planned.normalizedName,
            idNumberIv: null,
            idNumberCiphertext: null,
            idNumberAuthTag: null,
            birthDate: null,
            isBasePortfolio: false,
            status: 'ACTIVE',
            phone: null,
            email: null,
            joinedOn: null,
            sourceId: null,
            statusId: activeStatus?.id ?? null,
            notes: null,
            lastContactOn: null,
            nextContactOn: null,
            needsReview: planned.needsReview,
            reviewReason: planned.reviewReason,
          }),
        );
        clientId = created.id;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const found = await clientsModel.findByNormalizedName(db, planned.normalizedName);
        if (!found) throw error;
        clientId = found.id;
      }
    } else if (planned.needsReview) {
      await clientsModel.setReview(db, clientId, {
        needsReview: true,
        reviewReason: planned.reviewReason,
      });
    }
    ids.set(planned.normalizedName, clientId);
    saved += 1;
    await onProgress?.({
      stage: 'clients',
      label: `שומר לקוחות (${saved}/${plan.clients.length})`,
      done: saved,
      total: plan.clients.length,
      percent: 0,
    });
  }
  for (const update of plan.existingReviewUpdates) {
    await clientsModel.setReview(db, update.id, update);
  }
  for (const line of plan.lines) {
    const clientId = ids.get(line.normalizedName);
    if (!clientId) continue;
    await clientsModel.insertImportLine(db, tenantId, {
      batchId,
      lineNumber: line.lineNumber,
      rawName: line.rawName,
      normalizedName: line.normalizedName,
      clientId,
    });
  }
  return summaryOf(plan, ids);
}

export async function importClientWorkbook(tenantId: string, buffer: Buffer, fileName: string): Promise<ImportSummary> {
  const parsed = await parseWorkbook(buffer);
  if (parsed.format !== 'names') {
    throw new DomainError(
      'IMPORT_HAS_PRODUCTS',
      'הקובץ מכיל עמודות מוצר (יצרן וסכום). ייבוא כזה נעשה ממסך ייבוא הלקוחות, עם תצוגה מקדימה, ולא כייבוא שמות בלבד.',
    );
  }
  return withTenantTransaction(tenantId, (db) => writeNameImport(db, tenantId, buffer, fileName));
}

export async function mergeClients(tenantId: string, survivorId: string, absorbId: string): Promise<ClientDetail> {
  return withTenantTransaction(tenantId, async (db) => {
    const survivor = await clientsModel.findClient(db, survivorId);
    const absorb = await clientsModel.findClient(db, absorbId);
    if (survivor?.archivedAt || absorb?.archivedAt) {
      throw new DomainError('CLIENT_ARCHIVED');
    }
    applyClientMerge(
      {
        clients: [survivor, absorb]
          .filter((client): client is clientsModel.ClientRecord => client != null)
          .map((client) => ({
            id: client.id,
            tenantId,
            fullName: client.fullName,
            mergedIntoClientId: client.mergedIntoClientId,
          })),
        lines: [],
        deals: [],
      },
      tenantId,
      survivorId,
      absorbId,
    );
    await clientsModel.mergeClientsSql(db, survivorId, absorbId);
    const updated = await clientsModel.findClient(db, survivorId);
    if (!updated) {
      throw new DomainError('CLIENT_NOT_FOUND');
    }
    return presentDetail(updated);
  });
}

export async function exportClients(tenantId: string, filter: ClientListQuery = {}): Promise<Buffer> {
  const page = await withTenantTransaction(tenantId, (db) =>
    clientsModel.listClients(db, {
      ...filter,
      idNumberHash: filter.q ? idNumberBlindIndex(filter.q) : null,
    }),
  );
  return buildClientsWorkbook(page.clients.map((client) => toExportRow(present(client))));
}
