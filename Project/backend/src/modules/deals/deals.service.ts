import { legacyExplanation, legacyExplanations, type DealExplanations } from '../../../../shared/explanations.js';
import { labels, type DecisionKey } from '../../../../shared/labels.js';
import { BatchItemError, DomainError, DuplicateIdNumberError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { CALCULATION_BASE_LABELS, PRODUCT_LABELS, type ProductType } from '../commission/catalog.js';
import { formatAgorot, shekelsToAgorot } from '../commission/money.js';
import * as clientsModel from '../clients/clients.model.js';
import { createClientOn } from '../clients/clients.service.js';
import { idNumberBlindIndex } from '../clients/idNumber.js';
import { appendDepositSnapshot, createClientAssetOn } from '../assets/assets.service.js';
import { findInstitution } from '../assets/assets.model.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { pageWindow } from '../pagination.js';
import * as settingsModel from '../settings/settings.model.js';
import * as dealsModel from './deals.model.js';
import { priceDeal, type PricedDeal, type PricingInput } from './deals.pricing.js';
import {
  explainBalance,
  explainStoredClawback,
  intakeQuoteDate,
  legacyBreakdown,
  planClientLeft,
  remainingAgorot,
  type CalculationSnapshot,
  type ClawbackBase,
  type DepositKind,
  type StoredDeposit,
} from './deals.quote.js';

export interface QuoteRequest {
  productType?: ProductType;
  productId?: string;
  variantId?: string | null;
  dealKindId?: string;
  assetId?: string | null;
  investmentTrackId?: string | null;
  manufacturerId: string;
  dealDate: string;
  aumAmount: string | number;
  calculationBaseAmount?: string | number;
  manualAmount?: string | number;
  clientId?: string;
  depositType?: DepositKind | null;
  oneTimeAmount?: string | number | null;
  monthlyDeposit?: string | number | null;
  issuanceFeePct?: string | number | null;
  inheritanceOrigin?: string | null;
  topUp?: boolean;
}

export interface PreviewResult {
  ready: boolean;
  message: string | null;
  showSeparateBase: boolean;
  showManualAmount: boolean;
  calculationBaseLabel: string | null;
  entersAum: boolean;
  grossScope: number | null;
  netScope: number | null;
  grossMonthlyOngoing: number | null;
  netMonthlyOngoing: number | null;
  annualPaceGross: number | null;
  annualPaceNet: number | null;
  breakdown: Array<{ text: string }>;
  countsAsRaise: boolean;
  raiseLabel: string;
  scopeLabel: string | null;
  trailingLabel: string | null;
  trailingNetLabel: string | null;
  agencyShareLabel: string | null;
  myShareLabel: string | null;
  receivedLabel: string | null;
  remainingLabel: string | null;
  trailingAnnualLabel: string | null;
  ongoingAnnualLabel: string | null;
  explanations: DealExplanations;
}

const STATUS_LABELS: Record<dealsModel.DealStatus, string> = labels.dealStatus;

const RECONCILIATION_LABELS: Record<dealsModel.ReconciliationStatus, string> = {
  PENDING_INTAKE: 'ממתין לקליטה',
  PENDING_REVIEW: 'ממתין לאימות',
  MATCHED: 'תואם',
  DISCREPANCY: 'פער',
};

function shekelText(agorot: bigint | null): string | null {
  return agorot == null ? null : `${formatAgorot(agorot)} ₪`;
}

function readSnapshot(value: unknown): CalculationSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const snapshot = value as CalculationSnapshot;
  return Array.isArray(snapshot.lines) ? snapshot : null;
}

function readDeposit(value: unknown): StoredDeposit | null {
  const snapshot = readSnapshot(value);
  const deposit = snapshot?.deposit;
  if (!deposit || (deposit.type !== 'monthly' && deposit.type !== 'one_time' && deposit.type !== 'both')) return null;
  return deposit;
}

function shekelsFromAgorot(value: string | null): number | null {
  if (value == null) return null;
  const shekels = Number(value) / 100;
  return Number.isFinite(shekels) ? shekels : null;
}

const DEPOSIT_LABELS: Record<DepositKind, string> = {
  monthly: labels.deposits.typeMonthly,
  one_time: labels.deposits.typeOneTime,
  both: labels.deposits.typeBoth,
};

function presentDeal(deal: dealsModel.DealRecord, lines: dealsModel.CommissionLineRecord[]) {
  const snapshot = readSnapshot(deal.calculationSnapshot);
  const scopeText = deal.recognizedGrossScopeText ?? deal.expectedGrossScopeText;
  const netText = deal.recognizedNetScopeText ?? deal.expectedNetScopeText;
  const monthlyText = deal.recognizedGrossMonthlyText ?? deal.expectedGrossMonthlyText;
  const scopeAgorot = scopeText ? shekelsToAgorot(scopeText) : 0n;
  const received = BigInt(deal.receivedAgorot || '0');
  const remaining = remainingAgorot(scopeAgorot, received);
  const countsAsRaise = snapshot?.countsAsRaise ?? deal.countsAsRaise;
  const breakdown = snapshot?.lines ?? legacyBreakdown({ grossScope: scopeText, netScope: netText, monthly: monthlyText });
  const agency = snapshot?.amounts.agencyShareAgorot ? BigInt(snapshot.amounts.agencyShareAgorot) : null;
  const mine = snapshot?.amounts.scopeNetAgorot
    ? BigInt(snapshot.amounts.scopeNetAgorot)
    : netText
      ? shekelsToAgorot(netText)
      : null;
  const trailing = snapshot?.amounts.trailingMonthlyGrossAgorot
    ? BigInt(snapshot.amounts.trailingMonthlyGrossAgorot)
    : monthlyText
      ? shekelsToAgorot(monthlyText)
      : null;
  const trailingNet = snapshot?.amounts.trailingMonthlyNetAgorot ? BigInt(snapshot.amounts.trailingMonthlyNetAgorot) : null;
  const trailingAnnual = snapshot?.amounts.trailingAnnualGrossAgorot ? BigInt(snapshot.amounts.trailingAnnualGrossAgorot) : null;
  const ongoingAnnual = snapshot?.amounts.ongoingAnnualGrossAgorot ? BigInt(snapshot.amounts.ongoingAnnualGrossAgorot) : null;
  const ongoingPocket = snapshot?.amounts.ongoingPocketAgorot ? BigInt(snapshot.amounts.ongoingPocketAgorot) : null;
  const deposit = readDeposit(deal.calculationSnapshot);
  const balance = explainBalance(scopeAgorot, received);
  const explanations: DealExplanations = snapshot?.explanations
    ? { ...snapshot.explanations, received: balance.received, remaining: balance.remaining }
    : legacyExplanations();
  return {
    ...deal,
    productLabel: deal.productName ?? PRODUCT_LABELS[deal.productType],
    variantLabel: deal.variantName,
    dealKindLabel: deal.dealKindName,
    inheritanceOrigin: deal.inheritanceOrigin,
    calculationBaseLabel: deal.calculationBase ? CALCULATION_BASE_LABELS[deal.calculationBase] : null,
    dealStatusLabel: STATUS_LABELS[deal.dealStatus],
    reconciliationStatusLabel: RECONCILIATION_LABELS[deal.reconciliationStatus],
    legacy: snapshot == null,
    countsAsRaise,
    raiseLabel: countsAsRaise == null ? null : countsAsRaise ? labels.countsAsRaise : labels.notRaise,
    breakdown,
    scopeLabel: snapshot?.amounts.pensionOneTime ? shekelText(mine) : shekelText(scopeAgorot),
    trailingLabel: shekelText(trailing),
    trailingNetLabel: shekelText(trailingNet),
    trailingAnnualLabel: shekelText(trailingAnnual),
    ongoingAnnualLabel: snapshot?.amounts.pensionOneTime ? null : shekelText(ongoingPocket ?? ongoingAnnual),
    agencyShareLabel: shekelText(agency),
    myShareLabel: shekelText(mine),
    receivedLabel: shekelText(received),
    remainingLabel: shekelText(remaining),
    remainingAgorot: remaining.toString(),
    depositType: deposit?.type ?? null,
    depositTypeLabel: deposit ? DEPOSIT_LABELS[deposit.type] : null,
    oneTimeAmount: shekelsFromAgorot(deposit?.oneTimeAgorot ?? null),
    monthlyDeposit: shekelsFromAgorot(deposit?.monthlyAgorot ?? null),
    explanations,
    lines: lines.map((line) => ({
      ...line,
      kindLabel: labels.lineKind[line.kind],
      amountLabel: shekelText(BigInt(line.amountAgorot)),
      netLabel: shekelText(BigInt(line.netAgorot)),
      explanation: line.kind === 'clawback' ? clawbackExplanationFor(line, snapshot) : null,
    })),
  };
}

function clawbackExplanationFor(line: dealsModel.CommissionLineRecord, snapshot: CalculationSnapshot | null): string {
  if (!snapshot) return legacyExplanation;
  const stored = line.clawbackSnapshot;
  if (!stored || typeof stored !== 'object') return legacyExplanation;
  const rule = stored as { withinMonths?: number; percent?: string; validFrom?: string; base?: string };
  if (rule.withinMonths == null || rule.percent == null || rule.validFrom == null) return legacyExplanation;
  const decision = snapshot.decisions.find((item) => item.key === 'clawback_base');
  const base: ClawbackBase = rule.base === 'agent_net' ? 'agent_net' : 'gross_incl_vat';
  return explainStoredClawback({
    amountAgorot: BigInt(line.amountAgorot),
    netAgorot: BigInt(line.netAgorot),
    withinMonths: rule.withinMonths,
    percent: rule.percent,
    validFrom: rule.validFrom,
    base,
    baseOpen: decision?.status !== 'decided',
  });
}

function pricingInput(request: QuoteRequest, clientId?: string): PricingInput {
  return {
    ...(request.productId ? { productId: request.productId } : {}),
    ...(request.productType ? { productType: request.productType } : {}),
    variantId: request.variantId ?? null,
    ...(request.dealKindId ? { dealKindId: request.dealKindId } : {}),
    assetId: request.assetId ?? null,
    manufacturerId: request.manufacturerId,
    dealDate: request.dealDate,
    aumAmount: request.aumAmount,
    calculationBaseAmount: request.calculationBaseAmount ?? null,
    manualAmount: request.manualAmount ?? null,
    ...(request.depositType != null ? { depositType: request.depositType } : {}),
    ...(request.oneTimeAmount != null ? { oneTimeAmount: request.oneTimeAmount } : {}),
    ...(request.monthlyDeposit != null ? { monthlyDeposit: request.monthlyDeposit } : {}),
    ...(request.issuanceFeePct != null && request.issuanceFeePct !== '' ? { issuanceFeePct: request.issuanceFeePct } : {}),
    ...(request.inheritanceOrigin != null ? { inheritanceOrigin: request.inheritanceOrigin } : {}),
    ...(clientId ? { clientId } : {}),
  };
}

function numberOrNull(value: string | null): number | null {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function previewFromPriced(priced: PricedDeal): PreviewResult {
  const quote = priced.quote;
  return {
    ready: quote.ready,
    message: quote.message,
    showSeparateBase: quote.showSeparateBase,
    showManualAmount: quote.manualRequired,
    calculationBaseLabel: quote.calculationBaseLabel,
    entersAum: quote.entersAum,
    grossScope: quote.ready ? numberOrNull(quote.legacy.grossScope) : null,
    netScope: quote.ready ? numberOrNull(quote.legacy.netScope) : null,
    grossMonthlyOngoing: quote.ready ? numberOrNull(quote.legacy.grossMonthly) : null,
    netMonthlyOngoing: quote.ready ? numberOrNull(quote.legacy.netMonthly) : null,
    annualPaceGross: quote.ready ? numberOrNull(quote.legacy.annualGross) : null,
    annualPaceNet: quote.ready ? numberOrNull(quote.legacy.annualNet) : null,
    breakdown: quote.lines,
    countsAsRaise: quote.countsAsRaise,
    raiseLabel: quote.countsAsRaise ? labels.countsAsRaise : labels.notRaise,
    scopeLabel: quote.figures.pensionOneTime && quote.figures.scopeNetAgorot
      ? `${formatAgorot(BigInt(quote.figures.scopeNetAgorot))} ₪`
      : quote.figures.scopeGrossAgorot
        ? `${formatAgorot(BigInt(quote.figures.scopeGrossAgorot))} ₪`
        : null,
    trailingLabel: quote.figures.trailingMonthlyGrossAgorot
      ? `${formatAgorot(BigInt(quote.figures.trailingMonthlyGrossAgorot))} ₪`
      : null,
    trailingNetLabel: quote.figures.trailingMonthlyNetAgorot
      ? `${formatAgorot(BigInt(quote.figures.trailingMonthlyNetAgorot))} ₪`
      : null,
    agencyShareLabel: quote.figures.agencyShareAgorot ? `${formatAgorot(BigInt(quote.figures.agencyShareAgorot))} ₪` : null,
    myShareLabel: quote.figures.scopeNetAgorot ? `${formatAgorot(BigInt(quote.figures.scopeNetAgorot))} ₪` : null,
    receivedLabel: `${formatAgorot(0n)} ₪`,
    remainingLabel: quote.figures.scopeGrossAgorot ? `${formatAgorot(BigInt(quote.figures.scopeGrossAgorot))} ₪` : null,
    trailingAnnualLabel: quote.figures.trailingAnnualGrossAgorot
      ? `${formatAgorot(BigInt(quote.figures.trailingAnnualGrossAgorot))} ₪`
      : null,
    ongoingAnnualLabel: quote.figures.pensionOneTime
      ? null
      : quote.figures.ongoingPocketAgorot
        ? `${formatAgorot(BigInt(quote.figures.ongoingPocketAgorot))} ₪`
        : quote.figures.ongoingAnnualGrossAgorot
          ? `${formatAgorot(BigInt(quote.figures.ongoingAnnualGrossAgorot))} ₪`
          : null,
    explanations: quote.explanations,
  };
}

async function persistLines(db: Db, tenantId: string, dealId: string, priced: PricedDeal): Promise<void> {
  const figures = priced.quote.figures;
  if (figures.scopeGrossAgorot != null && figures.scopeNetAgorot != null) {
    await dealsModel.upsertEarnedLine(db, {
      tenantId,
      dealId,
      kind: 'scope',
      amountAgorot: BigInt(figures.scopeGrossAgorot),
      netAgorot: BigInt(figures.scopeNetAgorot),
    });
  }
  if (
    figures.trailingAnnualGrossAgorot != null &&
    figures.trailingAnnualNetAgorot != null &&
    BigInt(figures.trailingAnnualGrossAgorot) !== 0n
  ) {
    await dealsModel.upsertEarnedLine(db, {
      tenantId,
      dealId,
      kind: 'trailing',
      amountAgorot: BigInt(figures.trailingAnnualGrossAgorot),
      netAgorot: BigInt(figures.trailingAnnualNetAgorot),
    });
  }
}

async function savePriced(
  db: Db,
  dealId: string,
  priced: PricedDeal,
  tenantId: string,
  investmentTrackId: string | null = null,
  topUp = false,
): Promise<void> {
  await dealsModel.savePhase4(db, dealId, {
    productId: priced.productId,
    variantId: priced.variantId,
    dealKindId: priced.dealKindId,
    assetId: priced.assetId,
    investmentTrackId,
    inheritanceOrigin: priced.inheritanceOrigin,
    calculationSnapshot: topUp ? { ...priced.snapshot, topUp: true } : priced.snapshot,
  });
  await persistLines(db, tenantId, dealId, priced);
}

export async function preview(tenantId: string, request: QuoteRequest): Promise<PreviewResult> {
  return withTenantTransaction(tenantId, async (db) => previewFromPriced(await priceDeal(db, pricingInput(request, request.clientId))));
}

export async function clawbackEnabled(tenantId: string): Promise<boolean> {
  return withTenantTransaction(tenantId, async (db) => {
    const rows = await queryRows<{ clawback_enabled: boolean }>(
      db,
      `SELECT clawback_enabled FROM tenants WHERE id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
    );
    return rows[0]?.clawback_enabled ?? false;
  });
}

export async function listDeals(
  tenantId: string,
  filter: {
    range?: { start: string; end: string };
    q?: string;
    manufacturerId?: string;
    dealStatus?: dealsModel.DealStatus;
    clientIds?: string[];
    limit?: number;
    offset?: number;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const window = pageWindow(filter);
  return withTenantTransaction(tenantId, async (db) => {
    const page = await dealsModel.listDealsPage(db, {
      ...(filter.range ? { range: filter.range } : {}),
      ...(filter.q ? { q: filter.q } : {}),
      ...(filter.manufacturerId ? { manufacturerId: filter.manufacturerId } : {}),
      ...(filter.dealStatus ? { dealStatus: filter.dealStatus } : {}),
      ...(filter.clientIds && filter.clientIds.length > 0 ? { clientIds: filter.clientIds } : {}),
      limit: window.limit,
      offset: window.offset,
    });
    const lines = await dealsModel.listCommissionLines(db);
    const intake = await dealsModel.summarizeDeals(db, {
      ...(filter.range ? { range: filter.range } : {}),
      ...(filter.q ? { q: filter.q } : {}),
      ...(filter.manufacturerId ? { manufacturerId: filter.manufacturerId } : {}),
      ...(filter.clientIds && filter.clientIds.length > 0 ? { clientIds: filter.clientIds } : {}),
    });
    const dealClients = await dealsModel.listDealClients(db, {
      ...(filter.range ? { range: filter.range } : {}),
    });
    return {
      deals: page.deals.map((deal) => presentDeal(deal, lines.filter((line) => line.dealId === deal.id))),
      total: page.total,
      limit: window.limit,
      offset: window.offset,
      intake,
      dealClients,
    };
  });
}

async function shown(db: Db, deal: dealsModel.DealRecord) {
  return presentDeal(deal, await dealsModel.listCommissionLines(db, deal.id));
}

type NewDealInput = QuoteRequest & { clientId: string; note?: string | null; policyNumber?: string | null };

export const RECRUITMENT_SOURCES = ['גיוס אישי', 'גיוס שותפות'] as const;
export type RecruitmentSource = (typeof RECRUITMENT_SOURCES)[number];

export interface NewClientDraft {
  fullName: string;
  idNumber: string;
  phone?: string | null;
  acquisitionType: RecruitmentSource;
}

type DealClientChoice = { clientId?: string; newClient?: NewClientDraft };

async function recruitmentSourceId(db: Db, tenantId: string, name: RecruitmentSource): Promise<string> {
  const found = await queryRows<{ id: string }>(db, `SELECT id FROM client_sources WHERE name_he = $1 LIMIT 1`, [name]);
  if (found[0]) return found[0].id;
  const inserted = await queryRows<{ id: string }>(
    db,
    `INSERT INTO client_sources (tenant_id, name_he)
     SELECT $1, $2
     WHERE NOT EXISTS (
       SELECT 1 FROM client_sources existing WHERE existing.tenant_id = $1 AND existing.name_he = $2
     )
     RETURNING id`,
    [tenantId, name],
  );
  if (inserted[0]) return inserted[0].id;
  const again = await queryRows<{ id: string }>(db, `SELECT id FROM client_sources WHERE name_he = $1 LIMIT 1`, [name]);
  if (!again[0]) throw new DomainError('SETTINGS_NOT_FOUND');
  return again[0].id;
}

async function rejectDuplicateId(db: Db, idNumber: string): Promise<void> {
  const hash = idNumberBlindIndex(idNumber);
  if (!hash) return;
  const existing = await clientsModel.findClientByIdHash(db, hash);
  if (existing) throw new DuplicateIdNumberError({ id: existing.id, fullName: existing.fullName });
}

/** Creates the inline client, or returns the existing client id. Never both, never neither. */
async function ensureDealClient(db: Db, tenantId: string, input: DealClientChoice): Promise<string> {
  const hasClient = input.clientId != null && input.clientId !== '';
  const hasNew = input.newClient != null;
  if (hasClient === hasNew) {
    throw new DomainError('CLIENT_CHOICE', 'צריך לבחור לקוח קיים או ליצור לקוח חדש');
  }
  if (hasClient && input.clientId) return input.clientId;
  const draft = input.newClient;
  if (!draft) throw new DomainError('CLIENT_CHOICE', 'צריך לבחור לקוח קיים או ליצור לקוח חדש');
  const fullName = draft.fullName.trim();
  const idNumber = draft.idNumber.trim();
  if (!fullName) throw new DomainError('NAME_TOO_SHORT');
  if (!idNumber) throw new DomainError('INVALID_ID', 'תעודת הזהות לא תקינה');
  if (!RECRUITMENT_SOURCES.includes(draft.acquisitionType)) {
    throw new DomainError('ACQUISITION_REQUIRED', 'צריך לבחור סוג גיוס');
  }
  await rejectDuplicateId(db, idNumber);
  const sourceId = await recruitmentSourceId(db, tenantId, draft.acquisitionType);
  const phone = draft.phone?.trim() ? draft.phone.trim() : null;
  try {
    const client = await createClientOn(db, tenantId, { fullName, idNumber, phone, sourceId });
    return client.id;
  } catch (error) {
    if (error instanceof DomainError && error.code === 'DUPLICATE_ID_NUMBER') {
      await rejectDuplicateId(db, idNumber);
    }
    throw error;
  }
}

function cleanText(value: string | null | undefined, max: number): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed.slice(0, max) : null;
}

export function storedPolicyNumber(snapshot: unknown): string | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const value = (snapshot as { policyNumber?: unknown }).policyNumber;
  return typeof value === 'string' ? cleanText(value, 80) : null;
}

export function storedIssuanceFee(snapshot: unknown): string | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const value = (snapshot as { issuanceFeePct?: unknown }).issuanceFeePct;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return null;
}

export async function createDealOn(
  db: Db,
  tenantId: string,
  input: NewDealInput,
) {
  const client = await clientsModel.findClient(db, input.clientId);
  if (!client || client.archivedAt) {
    throw new DomainError(client ? 'CLIENT_ARCHIVED' : 'CLIENT_NOT_FOUND');
  }
  const priced = await priceDeal(db, pricingInput(input, input.clientId));
  if (!priced.quote.ready || !priced.quote.versionId) {
    throw new DomainError('QUOTE_BLOCKED', priced.quote.message ?? labels.quoteBlocked);
  }
  const deal = await dealsModel.insertDeal(db, {
    tenantId,
    clientId: input.clientId,
    manufacturerId: input.manufacturerId,
    productType: priced.productType,
    dealDate: input.dealDate,
    expectedAmount: priced.aumText,
    calculationBaseAmount: priced.baseText,
    manualAmount: priced.manualText,
    expectedGrossScope: priced.quote.legacy.grossScope,
    expectedNetScope: priced.quote.legacy.netScope,
    expectedGrossMonthlyOngoing: priced.quote.legacy.grossMonthly,
    expectedNetMonthlyOngoing: priced.quote.legacy.netMonthly,
    expectedAnnualPaceGross: priced.quote.legacy.annualGross,
    expectedAnnualPaceNet: priced.quote.legacy.annualNet,
    entersAum: priced.quote.entersAum,
    showSeparateBase: priced.quote.showSeparateBase,
    requiresManualAmount: priced.quote.manualRequired,
    calculationBase: priced.calculationBase,
    agreementVersionId: priced.quote.versionId,
    ruleSnapshot: priced.snapshot,
  });
  await savePriced(db, deal.id, priced, tenantId, input.investmentTrackId ?? null, input.topUp === true && input.assetId != null);
  const note = cleanText(input.note, 2000);
  const policyNumber = priced.productType === 'STRUCTURED' ? null : cleanText(input.policyNumber, 80);
  if (note) {
    await db.query(`UPDATE deals SET note = $2, updated_at = now() WHERE id = $1`, [deal.id, note]);
  }
  if (priced.productType === 'STRUCTURED') {
    await db.query(`UPDATE deals SET issuance_fee_pct = $2, updated_at = now() WHERE id = $1`, [
      deal.id,
      priced.snapshot.issuanceFeePct,
    ]);
  }
  if (policyNumber) {
    await db.query(
      `UPDATE deals
       SET calculation_snapshot = COALESCE(calculation_snapshot, '{}'::jsonb) || jsonb_build_object('policyNumber', $2::text),
           updated_at = now()
       WHERE id = $1`,
      [deal.id, policyNumber],
    );
  }
  return shown(db, (await dealsModel.findDealForUpdate(db, deal.id)) ?? deal);
}

export async function createDeal(
  tenantId: string,
  input: Omit<NewDealInput, 'clientId'> & DealClientChoice,
  followUpId?: string,
  options: { absorbImmediately?: boolean } = {},
) {
  return withTenantTransaction(tenantId, async (db) => {
    const clientId = await ensureDealClient(db, tenantId, input);
    const created = await createDealOn(db, tenantId, { ...input, clientId });
    if (followUpId) {
      const { linkFollowUp } = await import('../followups/followups.service.js');
      await linkFollowUp(db, followUpId, created.id, clientId);
    }
    if (!options.absorbImmediately) return created;
    return absorbDealOn(db, tenantId, created.id, {}, { absorbedOn: input.dealDate });
  });
}

/** Several products for one client. Any failure rolls the whole batch back. */
export async function createDealsBatch(
  tenantId: string,
  input: DealClientChoice & { followUpId?: string; absorbImmediately?: boolean; deals: Array<Omit<NewDealInput, 'clientId'> & { clientId?: string }> },
) {
  if (input.deals.length < 1 || input.deals.length > 12) {
    throw new DomainError('BATCH_SIZE', 'אפשר לשמור בין מוצר אחד ל-12 מוצרים בבת אחת');
  }
  return withTenantTransaction(tenantId, async (db) => {
    const clientId = await ensureDealClient(db, tenantId, input);
    const created = [];
    for (let index = 0; index < input.deals.length; index += 1) {
      const item = input.deals[index];
      if (!item) continue;
      try {
        const createdDeal = await createDealOn(db, tenantId, { ...item, clientId });
        created.push(
          input.absorbImmediately
            ? await absorbDealOn(db, tenantId, createdDeal.id, {}, { absorbedOn: item.dealDate })
            : createdDeal,
        );
      } catch (error) {
        throw new BatchItemError(index + 1, error);
      }
    }
    const first = created[0];
    if (input.followUpId && first) {
      const { linkFollowUp } = await import('../followups/followups.service.js');
      await linkFollowUp(db, input.followUpId, first.id, clientId);
    }
    return created;
  });
}

/** A new product has no holding until absorption. Top-ups and imports already point at one. */
async function openAbsorbedHolding(
  db: Db,
  tenantId: string,
  dealId: string,
  clientId: string,
  manufacturerId: string,
  absorbedOn: string,
  priced: PricedDeal,
  policyNumber: string | null,
): Promise<void> {
  const institution = await findInstitution(db, manufacturerId);
  if (!institution || institution.outsideSystem) return;
  const today = jerusalemToday();
  if (absorbedOn > today) return;
  const deposit = readDeposit(priced.snapshot);
  const balanceAgorot = Number(shekelsToAgorot(priced.aumText));
  const monthlyAgorot = deposit?.monthlyAgorot != null ? Number(deposit.monthlyAgorot) : 0;
  if (balanceAgorot <= 0 && monthlyAgorot <= 0) return;
  const tracks = await queryRows<{ investment_track_id: string | null }>(
    db,
    `SELECT investment_track_id FROM deals WHERE id = $1`,
    [dealId],
  );
  const created = await createClientAssetOn(db, tenantId, clientId, {
    productId: priced.productId,
    institutionId: manufacturerId,
    variantId: priced.variantId,
    trackName: null,
    investmentTrackId: tracks[0]?.investment_track_id ?? null,
    managedByMe: true,
    ...(policyNumber ? { policyNumber } : {}),
    dealKindId: priced.dealKindId,
    inheritanceOrigin: priced.inheritanceOrigin,
    openedOn: absorbedOn,
    opening: {
      asOf: absorbedOn,
      balanceAgorot,
      ...(monthlyAgorot > 0 ? { monthlyDepositAgorot: monthlyAgorot } : {}),
      ...(balanceAgorot > 0 ? { oneTimeDepositAgorot: balanceAgorot } : {}),
    },
  });
  await db.query(`UPDATE deals SET asset_id = $2, updated_at = now() WHERE id = $1`, [dealId, created.id]);
}

export async function absorbDealOn(
  db: Db,
  tenantId: string,
  dealId: string,
  input: {
    actualAmount?: string | number;
    calculationBaseAmount?: string | number;
    manualAmount?: string | number;
    depositType?: DepositKind;
    oneTimeAmount?: string | number;
    monthlyDeposit?: string | number;
  },
  options: { absorbedOn?: string } = {},
) {
    const existing = await dealsModel.findDealForUpdate(db, dealId);
    if (!existing) {
      throw new DomainError('DEAL_NOT_FOUND');
    }
    // A second click returns the absorbed deal. Holdings and commission lines stay as they are.
    if (existing.dealStatus === 'ABSORBED') {
      return shown(db, existing);
    }
    if (existing.dealStatus !== 'SUBMITTED') {
      throw new DomainError('ALREADY_ABSORBED');
    }
    const absorbedOn = options.absorbedOn ?? jerusalemToday();
    const storedDeposit = readDeposit(existing.calculationSnapshot);
    const depositType = input.depositType ?? storedDeposit?.type;
    const oneTimeAmount =
      input.oneTimeAmount ??
      (depositType && depositType !== 'monthly' ? input.actualAmount : undefined) ??
      (storedDeposit?.oneTimeAgorot != null ? Number(storedDeposit.oneTimeAgorot) / 100 : undefined);
    const monthlyDeposit =
      input.monthlyDeposit ??
      (storedDeposit?.monthlyAgorot != null && depositType !== 'one_time' ? Number(storedDeposit.monthlyAgorot) / 100 : undefined);
    const priced = await priceDeal(db, {
      ...(existing.productId ? { productId: existing.productId } : { productType: existing.productType }),
      variantId: existing.variantId,
      ...(existing.dealKindId ? { dealKindId: existing.dealKindId } : {}),
      ...(existing.inheritanceOrigin ? { inheritanceOrigin: existing.inheritanceOrigin } : {}),
      assetId: existing.assetId,
      manufacturerId: existing.manufacturerId,
      clientId: existing.clientId,
      dealDate: intakeQuoteDate(existing.dealDate),
      aumAmount: depositType ? (oneTimeAmount ?? '0') : (input.actualAmount ?? existing.expectedAmount),
      calculationBaseAmount: input.calculationBaseAmount ?? existing.calculationBaseAmount,
      manualAmount: input.manualAmount ?? existing.manualAmount,
      ...(depositType ? { depositType } : {}),
      ...(oneTimeAmount != null && depositType && depositType !== 'monthly' ? { oneTimeAmount } : {}),
      ...(monthlyDeposit != null && depositType && depositType !== 'one_time' ? { monthlyDeposit } : {}),
      ...(storedIssuanceFee(existing.calculationSnapshot)
        ? { issuanceFeePct: storedIssuanceFee(existing.calculationSnapshot) }
        : {}),
    });
    if (!priced.quote.ready || !priced.quote.versionId) {
      throw new DomainError('QUOTE_BLOCKED', priced.quote.message ?? labels.quoteBlocked);
    }
    const deal = await dealsModel.markAbsorbed(db, {
      dealId,
      absorbedOn,
      actualAmount: priced.aumText,
      calculationBaseAmount: priced.baseText,
      manualAmount: priced.manualText,
      recognizedGrossScope: priced.quote.legacy.grossScope,
      recognizedNetScope: priced.quote.legacy.netScope,
      recognizedGrossMonthlyOngoing: priced.quote.legacy.grossMonthly,
      recognizedNetMonthlyOngoing: priced.quote.legacy.netMonthly,
      recognizedAnnualPaceGross: priced.quote.legacy.annualGross,
      recognizedAnnualPaceNet: priced.quote.legacy.annualNet,
      entersAum: priced.quote.entersAum,
      showSeparateBase: priced.quote.showSeparateBase,
      requiresManualAmount: priced.quote.manualRequired,
      calculationBase: priced.calculationBase,
      agreementVersionId: priced.quote.versionId,
      ruleSnapshot: priced.snapshot,
    });
    const policyNumber = priced.productType === 'STRUCTURED' ? null : storedPolicyNumber(existing.calculationSnapshot);
    const topUp = readSnapshot(existing.calculationSnapshot)?.topUp === true && existing.assetId != null;
    if (priced.productType === 'STRUCTURED') {
      await db.query(`UPDATE deals SET issuance_fee_pct = $2 WHERE id = $1`, [deal.id, priced.snapshot.issuanceFeePct]);
    }
    await savePriced(db, deal.id, priced, tenantId, null, topUp);
    if (policyNumber) {
      await db.query(
        `UPDATE deals
         SET calculation_snapshot = COALESCE(calculation_snapshot, '{}'::jsonb) || jsonb_build_object('policyNumber', $2::text)
         WHERE id = $1`,
        [deal.id, policyNumber],
      );
    }
    if (topUp && existing.assetId) {
      const addedBalance =
        depositType && depositType !== 'monthly' && oneTimeAmount != null ? Number(shekelsToAgorot(String(oneTimeAmount))) : 0;
      const addedMonthly =
        depositType && depositType !== 'one_time' && monthlyDeposit != null ? Number(shekelsToAgorot(String(monthlyDeposit))) : 0;
      await appendDepositSnapshot(db, tenantId, existing.assetId, {
        asOf: absorbedOn,
        addedBalanceAgorot: addedBalance,
        addedMonthlyAgorot: addedMonthly,
      });
    } else if (!existing.assetId) {
      await openAbsorbedHolding(db, tenantId, deal.id, existing.clientId, existing.manufacturerId, absorbedOn, priced, policyNumber);
    }
    return shown(db, (await dealsModel.findDealForUpdate(db, deal.id)) ?? deal);
}

export async function absorbDeal(
  tenantId: string,
  dealId: string,
  input: {
    actualAmount?: string | number;
    calculationBaseAmount?: string | number;
    manualAmount?: string | number;
    depositType?: DepositKind;
    oneTimeAmount?: string | number;
    monthlyDeposit?: string | number;
  },
  options: { absorbedOn?: string } = {},
) {
  return withTenantTransaction(tenantId, (db) => absorbDealOn(db, tenantId, dealId, input, options));
}

export interface DealPatch {
  clientId?: string;
  manufacturerId?: string;
  productType?: ProductType;
  productId?: string;
  variantId?: string | null;
  dealKindId?: string;
  investmentTrackId?: string | null;
  assetId?: string | null;
  dealDate?: string;
  expectedAmount?: string | number;
  calculationBaseAmount?: string | number | null;
  manualAmount?: string | number | null;
  depositType?: DepositKind | null;
  oneTimeAmount?: string | number | null;
  monthlyDeposit?: string | number | null;
  reconciliationStatus?: 'PENDING_REVIEW' | 'MATCHED' | 'DISCREPANCY';
  note?: string | null;
  actualAmount?: string | number;
  issuanceFeePct?: string | number | null;
  inheritanceOrigin?: string | null;
}

function hasOwn(input: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(input, key);
}

export async function updateDeal(tenantId: string, dealId: string, input: DealPatch) {
  return withTenantTransaction(tenantId, async (db) => {
    const existing = await dealsModel.findDealForUpdate(db, dealId);
    if (!existing) {
      throw new DomainError('DEAL_NOT_FOUND');
    }
    if (existing.dealStatus === 'CHURNED') {
      throw new DomainError('LOCKED');
    }

    const note = hasOwn(input, 'note') ? (input.note ?? null) : existing.note;

    if (existing.dealStatus === 'SUBMITTED') {
      if (input.reconciliationStatus != null || input.actualAmount != null) {
        throw new DomainError('NOT_ABSORBED');
      }
      const financial =
        input.manufacturerId != null ||
        input.productType != null ||
        input.productId != null ||
        input.variantId !== undefined ||
        input.dealKindId != null ||
        hasOwn(input, 'inheritanceOrigin') ||
        input.dealDate != null ||
        input.expectedAmount != null ||
        hasOwn(input, 'calculationBaseAmount') ||
        hasOwn(input, 'manualAmount') ||
        input.depositType != null ||
        input.oneTimeAmount != null ||
        input.monthlyDeposit != null ||
        input.issuanceFeePct != null;
      const clientId = input.clientId ?? existing.clientId;
      if (input.clientId != null) {
        const client = await clientsModel.findClient(db, input.clientId);
        if (!client) {
          throw new DomainError('CLIENT_NOT_FOUND');
        }
      }
      if (!financial) {
        const deal = await dealsModel.updateSubmittedIdentity(db, dealId, clientId, note);
        return shown(db, deal);
      }
      const manufacturerId = input.manufacturerId ?? existing.manufacturerId;
      const dealDate = input.dealDate ?? existing.dealDate;
      const expectedAmount = input.expectedAmount ?? existing.expectedAmount;
      const calculationBaseAmount = hasOwn(input, 'calculationBaseAmount')
        ? (input.calculationBaseAmount ?? null)
        : existing.calculationBaseAmount;
      const manualAmount = hasOwn(input, 'manualAmount') ? (input.manualAmount ?? null) : existing.manualAmount;
      const productId = input.productId ?? existing.productId ?? undefined;
      const dealKindId = input.dealKindId ?? existing.dealKindId ?? undefined;
      const priced = await priceDeal(db, {
        ...(productId ? { productId } : { productType: input.productType ?? existing.productType }),
        variantId: input.variantId !== undefined ? input.variantId : existing.variantId,
        ...(dealKindId ? { dealKindId } : {}),
        inheritanceOrigin: hasOwn(input, 'inheritanceOrigin') ? (input.inheritanceOrigin ?? null) : existing.inheritanceOrigin,
        assetId: input.assetId !== undefined ? input.assetId : existing.assetId,
        manufacturerId,
        clientId,
        dealDate,
        aumAmount: input.oneTimeAmount ?? expectedAmount,
        calculationBaseAmount,
        manualAmount,
        ...(input.depositType != null ? { depositType: input.depositType } : {}),
        ...(input.oneTimeAmount != null ? { oneTimeAmount: input.oneTimeAmount } : {}),
        ...(input.monthlyDeposit != null ? { monthlyDeposit: input.monthlyDeposit } : {}),
        ...(input.issuanceFeePct != null
          ? { issuanceFeePct: input.issuanceFeePct }
          : storedIssuanceFee(existing.calculationSnapshot)
            ? { issuanceFeePct: storedIssuanceFee(existing.calculationSnapshot) }
            : {}),
      });
      if (!priced.quote.ready || !priced.quote.versionId) {
        throw new DomainError('QUOTE_BLOCKED', priced.quote.message ?? labels.quoteBlocked);
      }
      const deal = await dealsModel.updateSubmittedDeal(db, {
        dealId,
        clientId,
        manufacturerId,
        productType: priced.productType,
        dealDate,
        expectedAmount: priced.aumText,
        calculationBaseAmount: priced.baseText,
        manualAmount: priced.manualText,
        expectedGrossScope: priced.quote.legacy.grossScope,
        expectedNetScope: priced.quote.legacy.netScope,
        expectedGrossMonthlyOngoing: priced.quote.legacy.grossMonthly,
        expectedNetMonthlyOngoing: priced.quote.legacy.netMonthly,
        expectedAnnualPaceGross: priced.quote.legacy.annualGross,
        expectedAnnualPaceNet: priced.quote.legacy.annualNet,
        entersAum: priced.quote.entersAum,
        showSeparateBase: priced.quote.showSeparateBase,
        requiresManualAmount: priced.quote.manualRequired,
        calculationBase: priced.calculationBase,
        agreementVersionId: priced.quote.versionId,
        ruleSnapshot: priced.snapshot,
        note,
      });
      await savePriced(
        db,
        deal.id,
        priced,
        tenantId,
        input.investmentTrackId ?? null,
        readSnapshot(existing.calculationSnapshot)?.topUp === true,
      );
      if (priced.productType === 'STRUCTURED') {
        await db.query(`UPDATE deals SET issuance_fee_pct = $2, updated_at = now() WHERE id = $1`, [
          deal.id,
          priced.snapshot.issuanceFeePct,
        ]);
      }
      return shown(db, (await dealsModel.findDealForUpdate(db, deal.id)) ?? deal);
    }

    if (
      input.clientId != null ||
      input.manufacturerId != null ||
      input.productType != null ||
      input.dealDate != null ||
      input.expectedAmount != null
    ) {
      throw new DomainError('ALREADY_ABSORBED');
    }

    const touchesSnapshot =
      input.actualAmount != null || hasOwn(input, 'calculationBaseAmount') || hasOwn(input, 'manualAmount');
    if (touchesSnapshot) {
      if (existing.reconciliationStatus === 'MATCHED') {
        throw new DomainError('LOCKED');
      }
      if (!existing.absorbedOn) {
        throw new DomainError('NOT_READY');
      }
      const actualAmount = input.actualAmount ?? existing.actualAmount;
      if (actualAmount == null) {
        throw new DomainError('NOT_READY');
      }
      const calculationBaseAmount = hasOwn(input, 'calculationBaseAmount')
        ? (input.calculationBaseAmount ?? null)
        : existing.calculationBaseAmount;
      const manualAmount = hasOwn(input, 'manualAmount') ? (input.manualAmount ?? null) : existing.manualAmount;
      const priced = await priceDeal(db, {
        ...(existing.productId ? { productId: existing.productId } : { productType: existing.productType }),
        variantId: existing.variantId,
        ...(existing.dealKindId ? { dealKindId: existing.dealKindId } : {}),
        ...(existing.inheritanceOrigin ? { inheritanceOrigin: existing.inheritanceOrigin } : {}),
        assetId: existing.assetId,
        manufacturerId: existing.manufacturerId,
        clientId: existing.clientId,
        dealDate: intakeQuoteDate(existing.dealDate),
        aumAmount: actualAmount,
        calculationBaseAmount,
        manualAmount,
      });
      if (!priced.quote.ready || !priced.quote.versionId) {
        throw new DomainError('QUOTE_BLOCKED', priced.quote.message ?? labels.quoteBlocked);
      }
      await dealsModel.correctAbsorbedSnapshot(db, {
        dealId,
        actualAmount: priced.aumText,
        calculationBaseAmount: priced.baseText,
        manualAmount: priced.manualText,
        recognizedGrossScope: priced.quote.legacy.grossScope,
        recognizedNetScope: priced.quote.legacy.netScope,
        recognizedGrossMonthlyOngoing: priced.quote.legacy.grossMonthly,
        recognizedNetMonthlyOngoing: priced.quote.legacy.netMonthly,
        recognizedAnnualPaceGross: priced.quote.legacy.annualGross,
        recognizedAnnualPaceNet: priced.quote.legacy.annualNet,
        entersAum: priced.quote.entersAum,
        showSeparateBase: priced.quote.showSeparateBase,
        requiresManualAmount: priced.quote.manualRequired,
        calculationBase: priced.calculationBase,
        agreementVersionId: priced.quote.versionId,
        ruleSnapshot: priced.snapshot,
      });
      await savePriced(db, dealId, priced, tenantId, null, readSnapshot(existing.calculationSnapshot)?.topUp === true);
    }

    const nextStatus = input.reconciliationStatus ?? existing.reconciliationStatus;
    if (nextStatus === 'PENDING_INTAKE') {
      throw new DomainError('NOT_READY');
    }
    if (nextStatus === 'DISCREPANCY' && (note ?? '').trim().length === 0) {
      throw new DomainError('NOTE_REQUIRED');
    }
    if (input.reconciliationStatus != null || hasOwn(input, 'note')) {
      const deal = await dealsModel.updateReconciliation(db, dealId, nextStatus, note);
      return shown(db, deal);
    }
    const deal = await dealsModel.findDealForUpdate(db, dealId);
    if (!deal) {
      throw new DomainError('DEAL_NOT_FOUND');
    }
    return shown(db, deal);
  });
}

export async function reconcileDeal(
  tenantId: string,
  dealId: string,
  input: { status: 'MATCHED' | 'DISCREPANCY'; note: string | null },
) {
  return withTenantTransaction(tenantId, async (db) => {
    const existing = await dealsModel.findDealForUpdate(db, dealId);
    if (!existing) {
      throw new DomainError('DEAL_NOT_FOUND');
    }
    if (existing.reconciliationStatus === 'MATCHED') {
      throw new DomainError('LOCKED');
    }
    if (existing.reconciliationStatus === 'PENDING_INTAKE' || existing.dealStatus !== 'ABSORBED') {
      throw new DomainError('NOT_READY');
    }
    const note = input.status === 'DISCREPANCY' ? input.note : existing.note;
    const deal = await dealsModel.updateReconciliation(db, dealId, input.status, note);
    return shown(db, deal);
  });
}

export async function recordReceipt(tenantId: string, dealId: string, receivedAgorot: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const existing = await dealsModel.findDealForUpdate(db, dealId);
    if (!existing) throw new DomainError('DEAL_NOT_FOUND');
    await dealsModel.setReceivedAgorot(db, dealId, receivedAgorot);
    const deal = await dealsModel.findDealForUpdate(db, dealId);
    if (!deal) throw new DomainError('DEAL_NOT_FOUND');
    return shown(db, deal);
  });
}

export async function clientLeft(tenantId: string, dealId: string, leftOn: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const existing = await dealsModel.findDealForUpdate(db, dealId);
    if (!existing) throw new DomainError('DEAL_NOT_FOUND');
    const currentLines = await dealsModel.listCommissionLines(db, dealId);
    const existingClawback = currentLines.find((line) => line.kind === 'clawback');
    if (existingClawback || existing.dealStatus === 'CHURNED') {
      const deal = existing.dealStatus === 'CHURNED' ? existing : await dealsModel.findDealForUpdate(db, dealId);
      if (!deal) throw new DomainError('DEAL_NOT_FOUND');
      return {
        applied: Boolean(existingClawback),
        message: existingClawback ? labels.clawback : labels.noClawback,
        line: existingClawback ?? null,
        deal: await shown(db, deal),
      };
    }
    const versions = await settingsModel.listVersions(db);
    const clawbacks = [];
    const decisions = [];
    for (const version of versions) {
      const tiers = await settingsModel.listClawbackTiers(db, version.id);
      for (const rule of tiers) {
        clawbacks.push({
          versionId: version.id,
          withinMonths: rule.toMonth ?? rule.withinMonths,
          percent: rule.percent,
          fromMonth: rule.fromMonth,
          toMonth: rule.toMonth,
          productScope: rule.productScope,
          institutionId: rule.institutionId,
        });
      }
      decisions.push(...(await settingsModel.listDecisions(db, version.id)));
    }
    const productRows = existing.productId
      ? await queryRows<{ name_he: string }>(db, `SELECT name_he FROM products WHERE id = $1`, [existing.productId])
      : [];
    const flagRows = await queryRows<{ clawback_enabled: boolean }>(
      db,
      `SELECT clawback_enabled FROM tenants WHERE id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
    );
    const scopeLine = currentLines.find((line) => line.kind === 'scope');
    const grossText = existing.recognizedGrossScopeText ?? existing.expectedGrossScopeText;
    const netText = existing.recognizedNetScopeText ?? existing.expectedNetScopeText;
    const scopeGross = scopeLine ? BigInt(scopeLine.amountAgorot) : grossText ? shekelsToAgorot(grossText) : 0n;
    const scopeNet = scopeLine ? BigInt(scopeLine.netAgorot) : netText ? shekelsToAgorot(netText) : 0n;
    const plan = planClientLeft({
      dealDate: existing.dealDate,
      leftOn,
      versions: versions.map((version) => ({
        id: version.id,
        validFrom: version.validFrom,
        validTo: version.validTo,
        vatRate: version.vatRate,
        hqOverheadRate: version.hqOverheadRate,
      })),
      clawbacks,
      decisions: decisions.map((decision) => ({
        versionId: decision.versionId,
        key: decision.key as DecisionKey,
        status: decision.status === 'decided' ? ('decided' as const) : ('open' as const),
        value: decision.value,
      })),
      scopeGrossAgorot: scopeGross,
      scopeNetAgorot: scopeNet,
      alreadySettled: false,
      enabled: flagRows[0]?.clawback_enabled ?? false,
      productName: productRows[0]?.name_he ?? null,
      institutionId: existing.manufacturerId,
    });
    let line = null;
    if (plan.applied && plan.amountAgorot != null && plan.netAgorot != null) {
      const sourceId =
        scopeLine?.id ??
        (await dealsModel.upsertEarnedLine(db, {
          tenantId,
          dealId,
          kind: 'scope',
          amountAgorot: scopeGross,
          netAgorot: scopeNet,
        }));
      line = await dealsModel.insertClawbackLine(db, {
        tenantId,
        dealId,
        amountAgorot: plan.amountAgorot,
        netAgorot: plan.netAgorot,
        sourceLineId: sourceId,
        leftOn,
        clawbackSnapshot: plan.rule,
      });
    }
    await dealsModel.markClientLeft(db, dealId);
    const deal = await dealsModel.findDealForUpdate(db, dealId);
    if (!deal) throw new DomainError('DEAL_NOT_FOUND');
    return { applied: plan.applied, message: plan.message, line, deal: await shown(db, deal) };
  });
}
