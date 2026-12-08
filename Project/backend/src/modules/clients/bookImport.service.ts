import { DomainError } from '../../domain/errors.js';
import { withTenantTransaction, type Db } from '../../db/transaction.js';
import { agorotToNumeric, formatAgorotWords } from '../commission/money.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { quoteTrailingNetAgorot } from '../dashboard/trailingBook.js';
import { createClientAssetOn, replaceBalanceOn, updateClientAssetOn } from '../assets/assets.service.js';
import { findAsset, findOpenAssetByIdentity, listReadings, patchImportedAsset, setAssetPolicy } from '../assets/assets.model.js';
import { latestReading } from '../assets/assets.rules.js';
import { createDealOn, type QuoteRequest } from '../deals/deals.service.js';
import * as settingsModel from '../settings/settings.model.js';
import { createClientOn, updateClientOn } from './clients.service.js';
import * as clientsModel from './clients.model.js';
import { canonicalIsraeliId, idNumberBlindIndex } from './idNumber.js';
import {
  assessWorkbook,
  buildImportTemplate,
  parseWorkbook,
  type ClientWrite,
  type ProductWrite,
  type WorkbookAssessment,
} from './bookImport.js';

export interface ImportPreview {
  lines: WorkbookAssessment['lines'];
  totals: {
    clients: number;
    products: number;
    aumLabel: string;
    baseSalaryLabel: string;
    missingSalaryRules: number;
  };
  canCommit: boolean;
}

export interface ImportCommitSummary {
  clients: number;
  products: number;
  createdClients: number;
  updatedClients: number;
  createdProducts: number;
  updatedProducts: number;
  deals: number;
  aumLabel: string;
  baseSalaryLabel: string;
}

async function lookupClients(db: Db, digits: readonly string[]) {
  const known = new Map<string, { id: string; normalizedName: string; archived: boolean }>();
  for (const value of digits) {
    const hash = idNumberBlindIndex(value);
    if (!hash || known.has(value)) continue;
    const found = await clientsModel.findClientByIdHash(db, hash);
    if (found) known.set(value, found);
  }
  return known;
}

function collectDigits(parsed: { clients: { values: Map<string, string> }[]; products: { values: Map<string, string> }[] }): string[] {
  const digits = new Set<string>();
  for (const row of parsed.clients) {
    const id = canonicalIsraeliId(row.values.get('ת"ז') ?? '');
    if (id) digits.add(id);
  }
  for (const row of parsed.products) {
    const id = canonicalIsraeliId(row.values.get('ת"ז לקוח') ?? '');
    if (id) digits.add(id);
  }
  return [...digits];
}

async function assessBuffer(db: Db, buffer: Buffer, today: string): Promise<WorkbookAssessment> {
  const parsed = await parseWorkbook(buffer);
  const sources = await settingsModel.listSources(db);
  const institutions = await settingsModel.listInstitutions(db);
  const catalogProducts = await settingsModel.listProducts(db);
  const tracks = await settingsModel.listInvestmentTracks(db);
  const activeNames = await clientsModel.listActiveNames(db);
  const digits = collectDigits(parsed);
  const knownByDigits = await lookupClients(db, digits);
  const clientIds = [...knownByDigits.values()].map((client) => client.id);
  const knownAssets =
    clientIds.length === 0
      ? []
      : (
          await db.query<{ client_id: string; institution_id: string; product_id: string; policy_number: string | null }>(
            `SELECT client_id, institution_id, product_id, policy_number
             FROM client_assets
             WHERE client_id = ANY($1::uuid[]) AND status <> 'closed'`,
            [clientIds],
          )
        ).rows.map((row) => ({
          clientId: row.client_id,
          institutionId: row.institution_id,
          productId: row.product_id,
          policyNumber: row.policy_number ?? '',
        }));
  return assessWorkbook({
    clients: parsed.clients,
    products: parsed.products,
    sources,
    institutions,
    catalogProducts,
    tracks,
    knownByDigits,
    knownAssets,
    activeNames,
    today,
  });
}

async function salaryFor(db: Db, products: readonly ProductWrite[]): Promise<{ agorot: number; missing: number }> {
  let agorot = 0;
  let missing = 0;
  for (const product of products) {
    const balance = BigInt(product.balanceAgorot ?? 0);
    if (balance <= 0n) continue;
    const net = await quoteTrailingNetAgorot(db, {
      productId: product.productId,
      institutionId: product.institutionId,
      balanceAgorot: balance,
    });
    if (net == null) {
      missing += 1;
      continue;
    }
    agorot += net;
  }
  return { agorot, missing };
}

function previewFrom(assessment: WorkbookAssessment, salary: { agorot: number; missing: number }): ImportPreview {
  const errors = assessment.lines.some((line) => line.status === 'error');
  const clients = assessment.clients.length;
  const products = assessment.products.length;
  return {
    lines: assessment.lines,
    totals: {
      clients,
      products,
      aumLabel: formatAgorotWords(assessment.aumAgorot),
      baseSalaryLabel: formatAgorotWords(BigInt(salary.agorot)),
      missingSalaryRules: salary.missing,
    },
    canCommit: !errors && (clients > 0 || products > 0),
  };
}

export async function buildTenantTemplate(tenantId: string): Promise<Buffer> {
  return withTenantTransaction(tenantId, async (db) => {
    const sources = await settingsModel.listSources(db);
    const institutions = await settingsModel.listInstitutions(db);
    const products = await settingsModel.listProducts(db);
    const tracks = await settingsModel.listInvestmentTracks(db);
    return buildImportTemplate({
      sources: sources.map((item) => item.nameHe),
      institutions: institutions.map((item) => item.nameHe),
      products: products.filter((item) => item.active).map((item) => item.nameHe),
      tracks: tracks.filter((item) => item.active).map((item) => item.nameHe),
    });
  });
}

export async function previewWorkbook(tenantId: string, buffer: Buffer): Promise<ImportPreview> {
  return withTenantTransaction(tenantId, async (db) => {
    const today = jerusalemToday();
    const assessment = await assessBuffer(db, buffer, today);
    const salary = await salaryFor(db, assessment.products);
    return previewFrom(assessment, salary);
  });
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error != null && 'code' in error && error.code === '23505';
}

export function gatheringDeposit(
  product: Pick<ProductWrite, 'oneTimeAgorot' | 'monthlyAgorot'>,
): Pick<QuoteRequest, 'depositType' | 'oneTimeAmount' | 'monthlyDeposit' | 'aumAmount'> | null {
  const oneTime = product.oneTimeAgorot ?? 0;
  const monthly = product.monthlyAgorot ?? 0;
  if (oneTime <= 0 && monthly <= 0) return null;
  const depositType = oneTime > 0 && monthly > 0 ? 'both' : oneTime > 0 ? 'one_time' : 'monthly';
  return {
    depositType,
    aumAmount: oneTime > 0 ? agorotToNumeric(BigInt(oneTime)) : '0',
    ...(oneTime > 0 ? { oneTimeAmount: agorotToNumeric(BigInt(oneTime)) } : {}),
    ...(monthly > 0 ? { monthlyDeposit: agorotToNumeric(BigInt(monthly)) } : {}),
  };
}

export function shouldCreateDeal(assetId: string | undefined, newGathering: boolean): boolean {
  return assetId == null && newGathering;
}

async function writeClient(db: Db, tenantId: string, client: ClientWrite): Promise<string> {
  if (client.existingId) {
    const updated = await updateClientOn(db, client.existingId, {
      fullName: client.fullName,
      ...(client.phone ? { phone: client.phone } : {}),
      ...(client.email ? { email: client.email } : {}),
      ...(client.birthDate ? { birthDate: client.birthDate } : {}),
      ...(client.sourceId ? { sourceId: client.sourceId } : {}),
      ...(client.lastContactOn ? { lastContactOn: client.lastContactOn } : {}),
      ...(client.notes ? { notes: client.notes } : {}),
    });
    return updated.id;
  }
  const created = await createClientOn(db, tenantId, {
    fullName: client.fullName,
    idNumber: client.digits,
    ...(client.phone ? { phone: client.phone } : {}),
    ...(client.email ? { email: client.email } : {}),
    ...(client.birthDate ? { birthDate: client.birthDate } : {}),
    ...(client.sourceId ? { sourceId: client.sourceId } : {}),
    ...(client.lastContactOn ? { lastContactOn: client.lastContactOn } : {}),
    ...(client.notes ? { notes: client.notes } : {}),
  });
  return created.id;
}

export interface ProductSaveOptions {
  assetId?: string;
  balanceAsOf?: string;
}

function openingOf(product: ProductWrite, asOf: string) {
  if (product.balanceAgorot == null && product.monthlyAgorot == null && product.oneTimeAgorot == null) return null;
  return {
    asOf,
    ...(product.balanceAgorot != null ? { balanceAgorot: product.balanceAgorot } : {}),
    ...(product.monthlyAgorot != null ? { monthlyDepositAgorot: product.monthlyAgorot } : {}),
    ...(product.oneTimeAgorot != null ? { oneTimeDepositAgorot: product.oneTimeAgorot } : {}),
  };
}

async function updateNamedProduct(db: Db, tenantId: string, clientId: string, product: ProductWrite, assetId: string, asOf: string): Promise<void> {
  const row = await findAsset(db, assetId);
  if (!row || row.clientId !== clientId) throw new DomainError('ASSET_NOT_FOUND');
  if (row.status === 'closed') throw new DomainError('ASSET_CLOSED');
  if (
    row.productId !== product.productId ||
    row.institutionId !== product.institutionId ||
    row.trackName !== product.trackName ||
    row.openedOn !== product.openedOn
  ) {
    await updateClientAssetOn(db, assetId, {
      productId: product.productId,
      institutionId: product.institutionId,
      trackName: product.trackName,
      ...(product.investmentTrackId ? { investmentTrackId: product.investmentTrackId } : {}),
      openedOn: product.openedOn,
    });
  }
  await setAssetPolicy(db, assetId, product.policyNumber);
  const opening = openingOf(product, asOf);
  if (!opening) return;
  const readings = await listReadings(db, [assetId]);
  const current = latestReading(readings);
  const same =
    current != null &&
    current.balanceAgorot === (product.balanceAgorot ?? null) &&
    current.monthlyDepositAgorot === (product.monthlyAgorot ?? null) &&
    (current.oneTimeDepositAgorot ?? null) === (product.oneTimeAgorot ?? null);
  if (!same) await replaceBalanceOn(db, tenantId, assetId, opening);
}

export async function saveClientProduct(
  db: Db,
  tenantId: string,
  clientId: string,
  product: ProductWrite,
  today: string,
  options: ProductSaveOptions = {},
): Promise<number> {
  const asOf = options.balanceAsOf ?? today;
  if (options.assetId) {
    await updateNamedProduct(db, tenantId, clientId, product, options.assetId, asOf);
    return 0;
  }
  const opening = openingOf(product, asOf);
  const existing = await findOpenAssetByIdentity(db, {
    clientId,
    institutionId: product.institutionId,
    productId: product.productId,
    policyNumber: product.policyNumber ?? '',
  });
  let assetId = existing?.id ?? null;
  if (!assetId) {
    const created = await createClientAssetOn(db, tenantId, clientId, {
      productId: product.productId,
      institutionId: product.institutionId,
      variantId: null,
      trackName: product.trackName,
      ...(product.investmentTrackId ? { investmentTrackId: product.investmentTrackId } : {}),
      policyNumber: product.policyNumber,
      managedByMe: true,
      openedOn: product.openedOn,
      opening,
    });
    assetId = created.id;
  } else {
    if (product.trackName || product.policyNumber) {
      await patchImportedAsset(db, assetId, { trackName: product.trackName, policyNumber: product.policyNumber });
    }
    if (opening) await replaceBalanceOn(db, tenantId, assetId, opening);
  }
  if (shouldCreateDeal(undefined, product.status === 'new' && product.newRecruitment)) {
    const deposit = gatheringDeposit(product);
    if (!deposit) throw new DomainError('DEPOSIT_REQUIRED', 'גיוס חדש דורש סכום הפקדה');
    await createDealOn(db, tenantId, {
      clientId,
      productId: product.productId,
      manufacturerId: product.institutionId,
      assetId,
      dealDate: product.openedOn,
      ...deposit,
    });
    return 1;
  }
  return 0;
}

export async function commitWorkbook(tenantId: string, buffer: Buffer): Promise<ImportCommitSummary> {
  try {
    return await withTenantTransaction(tenantId, async (db) => {
      const today = jerusalemToday();
      const assessment = await assessBuffer(db, buffer, today);
      if (assessment.lines.some((line) => line.status === 'error') || (assessment.clients.length === 0 && assessment.products.length === 0)) {
        throw new DomainError('IMPORT_INVALID');
      }
      const ids = new Map<string, string>();
      for (const client of assessment.clients) {
        ids.set(client.digits, await writeClient(db, tenantId, client));
      }
      let deals = 0;
      for (const product of assessment.products) {
        const clientId = ids.get(product.digits) ?? product.existingClientId;
        if (!clientId) throw new DomainError('CLIENT_NOT_FOUND');
        deals += await saveClientProduct(db, tenantId, clientId, product, today);
        ids.set(product.digits, clientId);
      }
      for (const clientId of new Set(ids.values())) {
        await clientsModel.insertImportedActivity(db, clientId);
      }
      const salary = await salaryFor(db, assessment.products);
      return {
        clients: assessment.clients.length,
        products: assessment.products.length,
        createdClients: assessment.clients.filter((client) => client.status === 'new').length,
        updatedClients: assessment.clients.filter((client) => client.status === 'update').length,
        createdProducts: assessment.products.filter((product) => product.status === 'new').length,
        updatedProducts: assessment.products.filter((product) => product.status === 'update').length,
        deals,
        aumLabel: formatAgorotWords(assessment.aumAgorot),
        baseSalaryLabel: formatAgorotWords(BigInt(salary.agorot)),
      };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError('IMPORT_CONFLICT');
    throw error;
  }
}
