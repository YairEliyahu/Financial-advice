import { createHash } from 'node:crypto';
import { DomainError } from '../../domain/errors.js';
import { priceDeal } from '../deals/deals.pricing.js';
import { withTenantTransaction, type Db } from '../../db/transaction.js';
import { agorotToNumeric, formatAgorotWords, shekelsToAgorot } from '../commission/money.js';
import { syncPortfolioTask } from '../balances/balances.model.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { quoteTrailingNetAgorot } from '../dashboard/trailingBook.js';
import { createClientAssetOn, replaceBalanceOn, updateClientAssetOn } from '../assets/assets.service.js';
import { findAsset, findOpenAssetByIdentity, listReadings, patchImportedAsset, setAssetAppointment, setAssetPolicy, setPowerOfAttorney } from '../assets/assets.model.js';
import { latestReading } from '../assets/assets.rules.js';
import { absorbDealOn, createDealOn, type QuoteRequest } from '../deals/deals.service.js';
import * as settingsModel from '../settings/settings.model.js';
import { createInstitutionOn, createProductOn } from '../settings/settings.service.js';
import { createClientOn, updateClientOn, writeNameImport } from './clients.service.js';
import * as clientsModel from './clients.model.js';
import { cellKey, suggestCompanyName } from './bookImport.fixes.js';
import { canonicalIsraeliId, idNumberBlindIndex } from './idNumber.js';
import { planImport } from './importPlan.js';
import { defaultReviewPatterns, normalizeClientName, reviewName } from './names.js';
import { readClientNameColumn } from './workbook.js';
import { progressEvent, type ImportProgress, type ImportStage } from './importProgress.js';
import type { ImportFailAfter } from './bookImport.stream.js';
import {
  assessWorkbook,
  buildCorrectedWorkbook,
  buildImportTemplate,
  isPendingId,
  mapWideProducts,
  parseWorkbook,
  pendingId,
  rowFullName,
  unknownInstitutionDetails,
  type CatalogName,
  type UnknownInstitutionDetail,
  type ClientWrite,
  type ImportFormat,
  type NamedClient,
  type ProductMappingLine,
  type ProductWrite,
  type RowOverride,
  type WorkbookAssessment,
} from './bookImport.js';

export type InstitutionChoice = 'insurance' | 'investment_house';

export interface ImportReviewLine {
  clientId: string | null;
  name: string;
  reason: string;
}

export interface ImportPreview {
  format: ImportFormat;
  lines: WorkbookAssessment['lines'];
  /** Wide book only: companies the commit creates, listed once. */
  unknownInstitutions: string[];
  /** Same companies, with the sheet rows that still need a type. */
  unknownInstitutionRows: UnknownInstitutionDetail[];
  /** Wide book only: how each product label maps to the catalog. */
  productMapping: ProductMappingLine[];
  /** Names-only: each client the name rules flagged, with the Hebrew reason. */
  reviews: ImportReviewLine[];
  /** Names-only sentence. Wide and template imports leave this empty. */
  namesSentence: string | null;
  totals: {
    clients: number;
    products: number;
    aumLabel: string;
    baseSalaryLabel: string;
    missingSalaryRules: number;
    /** Company and product type, with a count. No client names. */
    missingSalaryGroups: Array<{ company: string; product: string; count: number }>;
    /** Net scope of the rows marked as new gathering. */
    gatheringScopeLabel: string;
    gatherings: number;
    /** Balances at a company outside the system, kept out of AUM and base salary. */
    outsideLabel: string | null;
    /** Extra spaces collapsed in names. A count, never the names. */
    whitespaceNames: number;
    problems: number;
    suggestions: number;
  };
  canCommit: boolean;
}

export interface ImportAmountRow {
  name: string;
  count: number;
  amountLabel: string;
  shareLabel: string;
  kindLabel?: string;
}

export interface ImportGatheringLine {
  clientId: string;
  clientName: string;
  productName: string;
  dealDate: string;
  scopeLabel: string;
}

export interface ImportCommitSummary {
  format: ImportFormat;
  clients: number;
  products: number;
  createdClients: number;
  updatedClients: number;
  createdProducts: number;
  updatedProducts: number;
  createdInstitutions: number;
  addedProductTypes: string[];
  deals: number;
  aumLabel: string;
  baseSalaryLabel: string;
  gatheringScopeLabel: string;
  outsideLabel: string;
  byProduct: ImportAmountRow[];
  byCompany: ImportAmountRow[];
  gatheringLines: ImportGatheringLine[];
  approvedFixes: number;
  editedCells: number;
  missingIds: number;
  whitespaceNames: number;
  reviews: ImportReviewLine[];
  namesSentence: string | null;
  /** Managed-at-the-bank products that have no trailing rule. A warning, not a block. */
  managedRuleWarnings: Array<{ company: string; product: string; count: number }>;
}

interface Assessed {
  format: ImportFormat;
  assessment: WorkbookAssessment;
  unknownInstitutions: string[];
  unknownInstitutionRows: UnknownInstitutionDetail[];
  productMapping: ProductMappingLine[];
}

async function lookupClients(db: Db, digits: readonly string[]) {
  const known = new Map<string, { id: string; normalizedName: string; archived: boolean }>();
  for (const value of digits) {
    if (known.has(value)) continue;
    // The client card stores the ID as typed, so an ID saved without its leading zeros hashes differently.
    for (const candidate of new Set([value, value.replace(/^0+/, '')])) {
      const hash = idNumberBlindIndex(candidate);
      if (!hash) continue;
      const found = await clientsModel.findClientByIdHash(db, hash);
      if (found) {
        known.set(value, found);
        break;
      }
    }
  }
  return known;
}

function groupByName(rows: readonly NamedClient[]): Map<string, NamedClient[]> {
  const grouped = new Map<string, NamedClient[]>();
  for (const row of rows) {
    const list = grouped.get(row.normalizedName) ?? [];
    list.push(row);
    grouped.set(row.normalizedName, list);
  }
  return grouped;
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

async function assessBuffer(
  db: Db,
  buffer: Buffer,
  today: string,
  overrides: ReadonlyMap<string, RowOverride> = new Map(),
  cells: ReadonlyMap<string, string> = new Map(),
  ignored: ReadonlySet<string> = new Set(),
  skipped: ReadonlySet<string> = new Set(),
  institutionTypes: Readonly<Record<string, InstitutionChoice>> = {},
): Promise<Assessed> {
  const parsed = await parseWorkbook(buffer);
  const sources = await settingsModel.listSources(db);
  const listed = await settingsModel.listInstitutions(db);
  const catalogInstitutions: CatalogName[] = [...listed, ...(await settingsModel.listInstitutionAliases(db))];
  const outsideInstitution = listed.find((institution) => institution.outsideSystem) ?? null;
  const catalogProducts = await settingsModel.listProducts(db);
  const tracks = await settingsModel.listInvestmentTracks(db);
  const activeNames = await clientsModel.listActiveNames(db);
  const knownByName = groupByName(await clientsModel.listImportNames(db));
  const digits = collectDigits(parsed);
  const knownByDigits = await lookupClients(db, digits);

  let institutions = catalogInstitutions;
  let productMap: Map<string, CatalogName> | undefined;
  let productMapping: ProductMappingLine[] = [];
  let unknownInstitutions: string[] = [];
  let unknownInstitutionRows: UnknownInstitutionDetail[] = [];
  if (parsed.format === 'wide') {
    const labels = parsed.products.map((row) => row.values.get('סוג מוצר') ?? '').filter(Boolean);
    const mapped = mapWideProducts(labels, catalogProducts);
    productMap = mapped.byLabel;
    productMapping = mapped.mapping;
    const realNames = catalogInstitutions.map((institution) => institution.nameHe);
    const editedProducts = parsed.products.map((row) => {
      const values = new Map(row.values);
      const rowId = row.lineKey ?? String(row.row);
      for (const header of values.keys()) {
        const edited = cells.get(cellKey('product', rowId, header));
        if (edited !== undefined) values.set(header, edited);
      }
      return { ...row, values };
    });
    const activeProducts = editedProducts.filter((row) => {
      const productKey = `product:${row.lineKey ?? String(row.row)}`;
      return !skipped.has(productKey) && !skipped.has(`client:${row.row}`);
    });
    unknownInstitutionRows = unknownInstitutionDetails(activeProducts, catalogInstitutions).filter((item) => {
      if (!suggestCompanyName(item.name, realNames)) return true;
      const rows = activeProducts.filter((row) => normalizeClientName(row.values.get('חברה') ?? '') === item.name);
      return rows.length > 0 && rows.every((row) => ignored.has(cellKey('product', row.lineKey ?? String(row.row), 'חברה')));
    });
    unknownInstitutions = unknownInstitutionRows.map((item) => item.name);
    institutions = [...catalogInstitutions, ...unknownInstitutions.map((name) => ({ id: pendingId('institution', name), nameHe: name }))];
  }

  const fileNames = new Set(parsed.clients.map(rowFullName));
  const clientIds = [
    ...new Set([
      ...[...knownByDigits.values()].map((client) => client.id),
      ...[...knownByName.entries()].filter(([name]) => fileNames.has(name)).flatMap(([, rows]) => rows.map((row) => row.id)),
    ]),
  ];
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
  const assessment = assessWorkbook({
    format: parsed.format,
    clients: parsed.clients,
    products: parsed.products,
    sources,
    institutions,
    catalogProducts,
    ...(productMap ? { productMap } : {}),
    tracks,
    knownByDigits,
    knownByName,
    knownAssets,
    activeNames,
    today,
    outsideInstitution,
    overrides,
    cells,
    ignored,
    skipped,
    acceptedInstitutions: new Set(Object.keys(institutionTypes)),
  });
  return { format: parsed.format, assessment, unknownInstitutions, unknownInstitutionRows, productMapping };
}

function rememberGap(
  groups: Map<string, { company: string; product: string; count: number }>,
  company: string,
  product: string,
): void {
  const key = `${company}\0${product}`;
  const current = groups.get(key) ?? { company, product, count: 0 };
  current.count += 1;
  groups.set(key, current);
}

function gapList(groups: Map<string, { company: string; product: string; count: number }>) {
  return [...groups.values()].sort((left, right) => left.company.localeCompare(right.company, 'he') || left.product.localeCompare(right.product, 'he'));
}

async function salaryFor(
  db: Db,
  products: readonly ProductWrite[],
): Promise<{
  agorot: number;
  missing: number;
  groups: Array<{ company: string; product: string; count: number }>;
  managedWarnings: Array<{ company: string; product: string; count: number }>;
}> {
  let agorot = 0;
  let missing = 0;
  const groups = new Map<string, { company: string; product: string; count: number }>();
  const warnings = new Map<string, { company: string; product: string; count: number }>();
  for (const product of products) {
    const balance = BigInt(product.balanceAgorot ?? 0);
    if (balance <= 0n) continue;
    const company = product.institutionName ?? '';
    const managedProduct =
      product.outsideSystem === true || product.productName === 'מוצר מובנה' || product.productName === 'מוצר מנוהל';
    if (managedProduct) {
      if (isPendingId(product.productId) || isPendingId(product.institutionId)) {
        rememberGap(warnings, company, product.productName);
        continue;
      }
      if (product.productName === 'מוצר מובנה' || product.productName === 'מוצר מנוהל') continue;
      const net = await quoteTrailingNetAgorot(db, {
        productId: product.productId,
        institutionId: product.institutionId,
        balanceAgorot: balance,
      });
      if (net == null) rememberGap(warnings, company, product.productName);
      continue;
    }
    if (isPendingId(product.productId) || isPendingId(product.institutionId)) {
      missing += 1;
      rememberGap(groups, company, product.productName);
      continue;
    }
    const net = await quoteTrailingNetAgorot(db, {
      productId: product.productId,
      institutionId: product.institutionId,
      balanceAgorot: balance,
    });
    if (net == null) {
      missing += 1;
      rememberGap(groups, company, product.productName);
      continue;
    }
    agorot += net;
  }
  return { agorot, missing, groups: gapList(groups), managedWarnings: gapList(warnings) };
}

export function gatheringDepositOf(product: ProductWrite): ReturnType<typeof gatheringDeposit> {
  return gatheringDeposit({
    oneTimeAgorot: product.gatheringOneTimeAgorot !== undefined ? product.gatheringOneTimeAgorot : product.oneTimeAgorot,
    monthlyAgorot: product.monthlyAgorot,
  });
}

/**
 * The file has no pension variant. Both pension variants carry the same contribution rate per
 * institution type, so a new pension gathering is priced on the comprehensive one.
 */
const PENSION_GATHERING_VARIANT = 'קרן פנסיה מקיפה';

async function gatheringVariantId(db: Db, productId: string): Promise<string | null> {
  const variants = await settingsModel.listVariants(db);
  return variants.find((variant) => variant.productId === productId && variant.nameHe === PENSION_GATHERING_VARIANT)?.id ?? null;
}

const NO_GATHERING_RATE = 'אין תעריף עמלת היקף לחברה ולסוג המוצר האלה, ולכן אי אפשר לסמן גיוס חדש';

/**
 * Prices every row marked as new gathering the way the deal flow will, without writing.
 * A row the deal flow would refuse becomes a row error, so the commit never fails halfway.
 */
async function priceGatherings(db: Db, assessed: Assessed): Promise<{ netAgorot: bigint; count: number }> {
  let netAgorot = 0n;
  let count = 0;
  for (const product of assessed.assessment.products) {
    if (!product.newRecruitment) continue;
    const line = assessed.assessment.lines.find((item) => item.gathering?.key === product.lineKey);
    const fail = (message: string) => {
      if (!line) throw new DomainError('IMPORT_INVALID');
      line.status = 'error';
      line.errors.push({ header: 'גיוס חדש', message });
    };
    const deposit = gatheringDepositOf(product);
    if (!deposit) {
      fail('גיוס חדש דורש סכום הפקדה');
      continue;
    }
    if (isPendingId(product.productId) || isPendingId(product.institutionId)) {
      fail(NO_GATHERING_RATE);
      continue;
    }
    try {
      const priced = await priceDeal(db, {
        productId: product.productId,
        variantId: await gatheringVariantId(db, product.productId),
        manufacturerId: product.institutionId,
        dealDate: product.openedOn,
        ...deposit,
      });
      if (!priced.quote.ready) {
        fail(priced.quote.message ?? NO_GATHERING_RATE);
        continue;
      }
      const net = shekelsToAgorot(priced.quote.legacy.netScope);
      netAgorot += net;
      count += 1;
      if (line?.gathering) line.gathering.scopeNetLabel = formatAgorotWords(net);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      fail(NO_GATHERING_RATE);
    }
  }
  return { netAgorot, count };
}

function previewFrom(
  assessed: Assessed,
  salary: {
    agorot: number;
    missing: number;
    groups: Array<{ company: string; product: string; count: number }>;
  },
  gathering: { netAgorot: bigint; count: number },
): ImportPreview {
  const { assessment } = assessed;
  const errors = assessment.lines.some((line) => line.status === 'error');
  const clients = assessment.clients.length;
  const products = assessment.products.length;
  return {
    format: assessed.format,
    lines: assessment.lines,
    unknownInstitutions: assessed.unknownInstitutions,
    unknownInstitutionRows: assessed.unknownInstitutionRows,
    productMapping: assessed.productMapping,
    reviews: [],
    namesSentence: null,
    totals: {
      clients,
      products,
      aumLabel: formatAgorotWords(assessment.aumAgorot),
      baseSalaryLabel: formatAgorotWords(BigInt(salary.agorot)),
      missingSalaryRules: salary.missing,
      missingSalaryGroups: salary.groups,
      gatheringScopeLabel: formatAgorotWords(gathering.netAgorot),
      gatherings: gathering.count,
      outsideLabel: assessment.outsideAgorot > 0n ? formatAgorotWords(assessment.outsideAgorot) : null,
      whitespaceNames: assessment.whitespaceNames,
      problems: assessment.lines.reduce((count, line) => count + (line.issues ?? []).filter((issue) => issue.severity === 'error').length, 0),
      suggestions: assessment.lines.reduce((count, line) => count + (line.issues ?? []).filter((issue) => issue.suggestion).length, 0),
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

export async function correctedWorkbook(buffer: Buffer, cells: ReadonlyMap<string, string>): Promise<Buffer> {
  return buildCorrectedWorkbook(buffer, cells);
}

const PREVIEW_STAGES = ['read', 'check'] as const satisfies readonly ImportStage[];

async function emitStage(
  onProgress: ((event: ImportProgress) => Promise<void>) | undefined,
  stage: ImportStage,
  done: number,
  total: number,
  active: readonly ImportStage[],
  failAfter?: ImportFailAfter,
): Promise<void> {
  await onProgress?.(progressEvent(stage, done, total, active));
  if (failAfter && failAfter.stage === stage && failAfter.count > 0 && done >= failAfter.count) {
    throw new Error('IMPORT_FAIL_AFTER');
  }
}

async function emitEach(
  onProgress: ((event: ImportProgress) => Promise<void>) | undefined,
  stage: ImportStage,
  total: number,
  active: readonly ImportStage[],
): Promise<void> {
  const count = Math.max(total, 1);
  if (total <= 0) {
    await emitStage(onProgress, stage, 0, count, active);
    return;
  }
  for (let done = 1; done <= total; done += 1) {
    await emitStage(onProgress, stage, done, total, active);
  }
}

function namesSentenceOf(summary: { created: number; reused: number; merged: number; skipped: number; needsReview: number }): string {
  return `נוספו ${summary.created} לקוחות, שוחזרו ${summary.reused}, אוחדו ${summary.merged} שמות זהים, דולגו ${summary.skipped} שורות ריקות, ו-${summary.needsReview} לקוחות דורשים בדיקה.`;
}

async function previewNames(db: Db, buffer: Buffer): Promise<ImportPreview> {
  const contentHash = createHash('sha256').update(buffer).digest('hex');
  const rows = await readClientNameColumn(buffer);
  const stored = await clientsModel.listReviewPatterns(db);
  const patterns = stored.length > 0 ? stored : defaultReviewPatterns;
  const existing = await clientsModel.listActiveNames(db);
  const knownHashes = await clientsModel.listBatchHashes(db);
  const plan = planImport({ rows, patterns, existing, contentHash, knownHashes });
  const reviews: ImportReviewLine[] = plan.clients.flatMap((client) =>
    client.needsReview && client.reviewReason ? [{ clientId: client.existingId, name: client.displayName, reason: client.reviewReason }] : [],
  );
  return {
    format: 'names',
    lines: plan.clients.map((client) => {
      const row = client.lines[0]?.lineNumber ?? 0;
      return {
        sheet: 'לקוחות' as const,
        row,
        status: client.existingId ? ('update' as const) : ('new' as const),
        skipKey: `client:${row}`,
        title: client.displayName,
        idMask: '—',
        errors: [],
        warning: client.reviewReason,
      };
    }),
    unknownInstitutions: [],
    unknownInstitutionRows: [],
    productMapping: [],
    reviews,
    namesSentence: namesSentenceOf(plan),
    totals: {
      clients: plan.uniqueClients,
      products: 0,
      aumLabel: formatAgorotWords(0n),
      baseSalaryLabel: formatAgorotWords(0n),
      missingSalaryRules: 0,
      missingSalaryGroups: [],
      gatheringScopeLabel: formatAgorotWords(0n),
      gatherings: 0,
      outsideLabel: null,
      whitespaceNames: 0,
      problems: 0,
      suggestions: 0,
    },
    canCommit: plan.uniqueClients > 0 && !plan.alreadyImported,
  };
}

export async function previewWorkbook(
  tenantId: string,
  buffer: Buffer,
  options: {
    overrides?: ReadonlyMap<string, RowOverride>;
    cells?: ReadonlyMap<string, string>;
    ignored?: ReadonlySet<string>;
    skipped?: ReadonlySet<string>;
    institutionTypes?: Readonly<Record<string, InstitutionChoice>>;
    onProgress?: (event: ImportProgress) => Promise<void>;
  } = {},
): Promise<ImportPreview> {
  await emitStage(options.onProgress, 'read', 0, 1, PREVIEW_STAGES);
  return withTenantTransaction(tenantId, async (db) => {
    await emitStage(options.onProgress, 'read', 1, 1, PREVIEW_STAGES);
    const parsed = await parseWorkbook(buffer);
    if (parsed.format === 'names') {
      const preview = await previewNames(db, buffer);
      await emitEach(options.onProgress, 'check', preview.lines.length, PREVIEW_STAGES);
      return preview;
    }
    const today = jerusalemToday();
    const assessed = await assessBuffer(
      db,
      buffer,
      today,
      options.overrides,
      options.cells,
      options.ignored,
      options.skipped,
      options.institutionTypes,
    );
    const salary = await salaryFor(db, assessed.assessment.products);
    const gathering = await priceGatherings(db, assessed);
    await emitEach(options.onProgress, 'check', assessed.assessment.lines.length, PREVIEW_STAGES);
    return previewFrom(assessed, salary, gathering);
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
      ...(client.setIdNumber && client.digits ? { idNumber: client.digits } : {}),
      ...(client.phone ? { phone: client.phone } : {}),
      ...(client.email ? { email: client.email } : {}),
      ...(client.birthDate ? { birthDate: client.birthDate } : {}),
      ...(client.sourceId ? { sourceId: client.sourceId } : {}),
      ...(client.joinedOn ? { joinedOn: client.joinedOn } : {}),
      ...(client.lastContactOn ? { lastContactOn: client.lastContactOn } : {}),
      ...(client.notes ? { notes: client.notes } : {}),
    });
    return updated.id;
  }
  const created = await createClientOn(db, tenantId, {
    fullName: client.fullName,
    ...(client.digits ? { idNumber: client.digits } : {}),
    ...(client.phone ? { phone: client.phone } : {}),
    ...(client.email ? { email: client.email } : {}),
    ...(client.birthDate ? { birthDate: client.birthDate } : {}),
    ...(client.sourceId ? { sourceId: client.sourceId } : {}),
    ...(client.joinedOn ? { joinedOn: client.joinedOn } : {}),
    ...(client.lastContactOn ? { lastContactOn: client.lastContactOn } : {}),
    ...(client.notes ? { notes: client.notes } : {}),
  });
  return created.id;
}

export interface ProductSaveOptions {
  assetId?: string;
  balanceAsOf?: string;
  /** Import commits products first, then opens gathering deals in their own stage. */
  deferDeals?: boolean;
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
  if (typeof product.powerOfAttorney === 'boolean') {
    await setPowerOfAttorney(db, assetId, product.powerOfAttorney);
  }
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
): Promise<{ deals: number; assetId: string | null }> {
  const asOf = options.balanceAsOf ?? today;
  if (options.assetId) {
    await updateNamedProduct(db, tenantId, clientId, product, options.assetId, asOf);
    if (product.dealKindId) {
      await setAssetAppointment(db, options.assetId, product.dealKindId, product.inheritanceOrigin ?? null);
    }
    return { deals: 0, assetId: options.assetId };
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
      depositKind: product.depositKind ?? null,
      ...(product.powerOfAttorney === true ? { powerOfAttorney: true } : {}),
      managedByMe: !product.outsideSystem,
      openedOn: product.openedOn,
      opening,
    });
    assetId = created.id;
  } else {
    if (product.trackName || product.policyNumber || product.depositKind) {
      await patchImportedAsset(db, assetId, {
        trackName: product.trackName,
        policyNumber: product.policyNumber,
        depositKind: product.depositKind ?? null,
      });
    }
    if (opening) await replaceBalanceOn(db, tenantId, assetId, opening);
    if (typeof product.powerOfAttorney === 'boolean') {
      await setPowerOfAttorney(db, assetId, product.powerOfAttorney);
    }
  }
  if (assetId && product.dealKindId) {
    await setAssetAppointment(db, assetId, product.dealKindId, product.inheritanceOrigin ?? null);
  }
  if (!options.deferDeals && shouldCreateDeal(undefined, product.status === 'new' && product.newRecruitment && product.powerOfAttorney !== true)) {
    const deposit = gatheringDepositOf(product);
    if (!deposit) throw new DomainError('DEPOSIT_REQUIRED', 'גיוס חדש דורש סכום הפקדה');
    await createDealOn(db, tenantId, {
      clientId,
      productId: product.productId,
      variantId: await gatheringVariantId(db, product.productId),
      manufacturerId: product.institutionId,
      assetId,
      dealDate: product.openedOn,
      ...deposit,
      ...(product.dealKindId ? { dealKindId: product.dealKindId } : {}),
      ...(product.inheritanceOrigin ? { inheritanceOrigin: product.inheritanceOrigin } : {}),
    });
    return { deals: 1, assetId };
  }
  return { deals: 0, assetId };
}

const institutionTypeNames: Record<InstitutionChoice, { typeName: string; manufacturerType: 'INSURANCE' | 'INVESTMENT_HOUSE' }> = {
  insurance: { typeName: 'חברות ביטוח', manufacturerType: 'INSURANCE' },
  investment_house: { typeName: 'בתי השקעות', manufacturerType: 'INVESTMENT_HOUSE' },
};

/** Creates the companies and product types the preview listed, and returns pending id → real id. */
async function createPendingCatalog(
  db: Db,
  tenantId: string,
  assessed: Assessed,
  choices: Readonly<Record<string, InstitutionChoice>>,
): Promise<{ resolved: Map<string, string>; addedProductTypes: string[] }> {
  const resolved = new Map<string, string>();
  const missingChoice = assessed.unknownInstitutions.some((name) => !choices[name]);
  if (missingChoice) throw new DomainError('IMPORT_INSTITUTION_TYPE');
  const types = await settingsModel.listInstitutionTypes(db);
  for (const name of assessed.unknownInstitutions) {
    const choice = institutionTypeNames[choices[name]!];
    const created = await createInstitutionOn(db, tenantId, {
      nameHe: name,
      institutionTypeId: types.find((type) => type.nameHe === choice.typeName)?.id ?? null,
      manufacturerType: choice.manufacturerType,
    });
    resolved.set(pendingId('institution', name), created.id);
  }
  const addedProductTypes: string[] = [];
  for (const product of assessed.assessment.products) {
    if (!isPendingId(product.productId) || resolved.has(product.productId)) continue;
    const created = await createProductOn(db, tenantId, product.productName);
    resolved.set(product.productId, created.id);
    addedProductTypes.push(created.nameHe);
  }
  return { resolved, addedProductTypes };
}

function shareOf(part: bigint, total: bigint): string {
  if (total <= 0n || part <= 0n) return '0%';
  const tenths = Number((part * 1000n) / total) / 10;
  return `${new Intl.NumberFormat('he-IL', { maximumFractionDigits: 1 }).format(tenths)}%`;
}

function companyKind(type: string | null | undefined): string {
  if (type === 'INSURANCE') return 'חברת ביטוח';
  if (type === 'INVESTMENT_HOUSE') return 'בית השקעות';
  return '—';
}

function amountTables(products: readonly ProductWrite[], aum: bigint, kinds: ReadonlyMap<string, string>): {
  byProduct: ImportAmountRow[];
  byCompany: ImportAmountRow[];
} {
  const byProduct = new Map<string, { count: number; agorot: bigint }>();
  const byCompany = new Map<string, { count: number; agorot: bigint }>();
  for (const product of products) {
    const amount = BigInt(product.balanceAgorot ?? 0);
    const productRow = byProduct.get(product.productName) ?? { count: 0, agorot: 0n };
    productRow.count += 1;
    if (!product.outsideSystem) productRow.agorot += amount;
    byProduct.set(product.productName, productRow);
    const companyName = product.institutionName || '—';
    const companyRow = byCompany.get(companyName) ?? { count: 0, agorot: 0n };
    companyRow.count += 1;
    companyRow.agorot += amount;
    byCompany.set(companyName, companyRow);
  }
  return {
    byProduct: [...byProduct.entries()].map(([name, row]) => ({
      name,
      count: row.count,
      amountLabel: formatAgorotWords(row.agorot),
      shareLabel: shareOf(row.agorot, aum),
    })),
    byCompany: [...byCompany.entries()].map(([name, row]) => ({
      name,
      count: row.count,
      amountLabel: formatAgorotWords(row.agorot),
      shareLabel: shareOf(row.agorot, aum),
      kindLabel: kinds.get(name) ?? '—',
    })),
  };
}

const COMMIT_STAGES = ['read', 'check', 'clients', 'products', 'deals', 'dashboard'] as const satisfies readonly ImportStage[];
const NAME_COMMIT_STAGES = ['read', 'check', 'clients', 'dashboard'] as const satisfies readonly ImportStage[];

export async function commitWorkbook(
  tenantId: string,
  buffer: Buffer,
  options: {
    institutionTypes?: Readonly<Record<string, InstitutionChoice>>;
    overrides?: ReadonlyMap<string, RowOverride>;
    cells?: ReadonlyMap<string, string>;
    ignored?: ReadonlySet<string>;
    skipped?: ReadonlySet<string>;
    approvedFixes?: number;
    onProgress?: (event: ImportProgress) => Promise<void>;
    failAfter?: ImportFailAfter;
    fileName?: string;
  } = {},
): Promise<ImportCommitSummary> {
  const failAfter = options.failAfter;
  try {
    return await withTenantTransaction(tenantId, async (db) => {
      const parsed = await parseWorkbook(buffer);
      if (parsed.format === 'names') {
        const emit = (stage: ImportStage, done: number, total: number) => emitStage(options.onProgress, stage, done, total, NAME_COMMIT_STAGES, failAfter);
        await emit('read', 1, 1);
        const written = await writeNameImport(db, tenantId, buffer, options.fileName ?? 'ייבוא.xlsx', async (event) => {
          if (event.stage === 'check' || event.stage === 'clients') await emit(event.stage, event.done, event.total);
        });
        await emit('dashboard', 0, 1);
        await emit('dashboard', 1, 1);
        const zero = formatAgorotWords(0n);
        return {
          format: 'names',
          clients: written.uniqueClients,
          products: 0,
          createdClients: written.created,
          updatedClients: written.reused,
          createdProducts: 0,
          updatedProducts: 0,
          createdInstitutions: 0,
          addedProductTypes: [],
          deals: 0,
          aumLabel: zero,
          baseSalaryLabel: zero,
          gatheringScopeLabel: zero,
          outsideLabel: zero,
          byProduct: [],
          byCompany: [],
          gatheringLines: [],
          approvedFixes: 0,
          editedCells: 0,
          missingIds: written.uniqueClients,
          whitespaceNames: 0,
          reviews: written.reviews,
          namesSentence: written.alreadyImported ? 'הקובץ הזה כבר יובא בעבר. לא נוספו לקוחות חדשים.' : namesSentenceOf(written),
          managedRuleWarnings: [],
        };
      }
      const emit = (stage: ImportStage, done: number, total: number) => emitStage(options.onProgress, stage, done, total, COMMIT_STAGES, failAfter);
      await emit('read', 1, 1);
      const today = jerusalemToday();
      const assessed = await assessBuffer(
        db,
        buffer,
        today,
        options.overrides,
        options.cells,
        options.ignored,
        options.skipped,
        options.institutionTypes,
      );
      const gathering = await priceGatherings(db, assessed);
      await emitEach(options.onProgress, 'check', assessed.assessment.lines.length, COMMIT_STAGES);
      const { assessment } = assessed;
      if (assessment.lines.some((line) => line.status === 'error') || (assessment.clients.length === 0 && assessment.products.length === 0)) {
        throw new DomainError('IMPORT_INVALID');
      }
      const { resolved, addedProductTypes } = await createPendingCatalog(db, tenantId, assessed, options.institutionTypes ?? {});
      const products = assessment.products.map((product) => ({
        ...product,
        institutionId: resolved.get(product.institutionId) ?? product.institutionId,
        productId: resolved.get(product.productId) ?? product.productId,
      }));
      const ids = new Map<string, string>();
      let savedClients = 0;
      for (const client of assessment.clients) {
        ids.set(client.key, await writeClient(db, tenantId, client));
        savedClients += 1;
        await emit('clients', savedClients, assessment.clients.length);
      }
      const savedAssets = new Map<ProductWrite, string>();
      let savedProducts = 0;
      for (const product of products) {
        const clientId = ids.get(product.clientKey) ?? product.existingClientId;
        if (!clientId) throw new DomainError('CLIENT_NOT_FOUND');
        const saved = await saveClientProduct(db, tenantId, clientId, product, today, { deferDeals: true });
        if (saved.assetId) savedAssets.set(product, saved.assetId);
        ids.set(product.clientKey, clientId);
        savedProducts += 1;
        await emit('products', savedProducts, products.length);
      }
      const gatherings = products.filter((product) => shouldCreateDeal(undefined, product.status === 'new' && product.newRecruitment));
      const gatheringLines: ImportGatheringLine[] = [];
      let deals = 0;
      for (const product of gatherings) {
        const clientId = ids.get(product.clientKey) ?? product.existingClientId;
        const assetId = savedAssets.get(product);
        if (!clientId || !assetId) throw new DomainError('CLIENT_NOT_FOUND');
        const deposit = gatheringDepositOf(product);
        if (!deposit) throw new DomainError('DEPOSIT_REQUIRED', 'גיוס חדש דורש סכום הפקדה');
        const created = await createDealOn(db, tenantId, {
          clientId,
          productId: product.productId,
          variantId: await gatheringVariantId(db, product.productId),
          manufacturerId: product.institutionId,
          assetId,
          dealDate: product.openedOn,
          ...deposit,
        });
        // A gathering already in the file is a closed gathering. The dashboard
        // counts scope only after absorption, in the month of absorbed_on.
        await absorbDealOn(db, tenantId, created.id, {}, { absorbedOn: product.openedOn });
        deals += 1;
        const scopeLabel = assessment.lines.find((line) => line.gathering?.key === product.lineKey)?.gathering?.scopeNetLabel ?? '';
        const clientName = assessment.clients.find((client) => client.key === product.clientKey)?.fullName ?? '';
        gatheringLines.push({ clientId, clientName, productName: product.productName, dealDate: product.openedOn, scopeLabel });
        await emit('deals', deals, gatherings.length);
      }
      if (gatherings.length === 0) await emit('deals', 0, 0);
      for (const clientId of new Set(ids.values())) {
        await clientsModel.insertImportedActivity(db, clientId);
      }
      await emit('dashboard', 0, 1);
      await syncPortfolioTask(db, today);
      await emit('dashboard', 1, 1);
      const salary = await salaryFor(db, products);
      const listed = await settingsModel.listInstitutions(db);
      const kinds = new Map(listed.map((institution) => [institution.nameHe, companyKind(institution.manufacturerType)]));
      const tables = amountTables(products, assessment.aumAgorot, kinds);
      const stored = await clientsModel.listReviewPatterns(db);
      const patterns = stored.length > 0 ? stored : defaultReviewPatterns;
      const universe = assessment.clients.map((client) => client.fullName);
      const reviews: ImportReviewLine[] = assessment.clients.flatMap((client) => {
        const review = reviewName(client.fullName, universe.filter((name) => name !== client.fullName), patterns);
        const clientId = ids.get(client.key);
        if (!review.needsReview || !review.reviewReason || !clientId) return [];
        return [{ clientId, name: client.fullName, reason: review.reviewReason }];
      });
      return {
        format: assessed.format,
        clients: assessment.clients.length,
        products: products.length,
        createdClients: assessment.clients.filter((client) => client.status === 'new').length,
        updatedClients: assessment.clients.filter((client) => client.status === 'update').length,
        createdProducts: products.filter((product) => product.status === 'new').length,
        updatedProducts: products.filter((product) => product.status === 'update').length,
        createdInstitutions: assessed.unknownInstitutions.length,
        addedProductTypes,
        deals,
        aumLabel: formatAgorotWords(assessment.aumAgorot),
        baseSalaryLabel: formatAgorotWords(BigInt(salary.agorot)),
        gatheringScopeLabel: formatAgorotWords(gathering.netAgorot),
        outsideLabel: formatAgorotWords(assessment.outsideAgorot),
        ...tables,
        gatheringLines,
        approvedFixes: options.approvedFixes ?? 0,
        editedCells: options.cells?.size ?? 0,
        missingIds: assessment.clients.filter((client) => !client.digits).length,
        whitespaceNames: assessment.whitespaceNames,
        reviews,
        namesSentence: null,
        managedRuleWarnings: salary.managedWarnings,
      };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new DomainError('IMPORT_CONFLICT');
    throw error;
  }
}
