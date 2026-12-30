import { isAppointmentKind } from '../../../../shared/appointment.js';
import {
  monthlyTrailingExplanation,
  scopeIncomeExplanation,
  scopeNetSumExplanation,
  trailingNetExplanation,
} from '../../../../shared/explanations.js';
import { labels } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { formatAgorot, formatAgorotWords, formatRatePercent } from '../commission/money.js';
import { jerusalemYearMonth, monthBounds } from '../dashboard/dates.js';
import {
  holdingTrailingNetAgorot,
  loadClientTrailingHoldings,
  monthlyTrailingGrossAgorot,
  type ClientTrailingHolding,
} from '../dashboard/trailingBook.js';
import { remainingAgorot as remainingScopeAgorot } from '../deals/deals.quote.js';
import * as assetsModel from '../assets/assets.model.js';
import { latestReading, type AssetStatus } from '../assets/assets.rules.js';

export interface CommissionDealDetail {
  dealId: string;
  status: 'ABSORBED' | 'SUBMITTED';
  statusLabel: string;
  dealDate: string;
  absorbedOn: string | null;
  productName: string | null;
  institutionName: string;
  scopeGrossAgorot: number | null;
  scopeNetAgorot: number | null;
  scopeGrossLabel: string | null;
  scopeNetLabel: string | null;
  hqRateLabel: string | null;
  splitRateLabel: string | null;
  vatRateLabel: string | null;
  scopeExplanation: string | null;
  receivedAgorot: number;
  remainingAgorot: number;
  receivedLabel: string;
  remainingLabel: string;
  oneTimeDepositLabel: string | null;
  monthlyDepositLabel: string | null;
}

export interface CommissionProductRow {
  key: string;
  assetId: string | null;
  productName: string;
  institutionName: string;
  balanceAgorot: number | null;
  balanceLabel: string | null;
  scopeNetAgorot: number | null;
  scopeNetLabel: string | null;
  scopeKind: 'amount' | 'dash' | 'zero';
  scopeNote: string | null;
  scopeHelp: string | null;
  trailingNetAgorot: number | null;
  trailingNetLabel: string | null;
  trailingKind: 'amount' | 'dash' | 'zero';
  trailingNote: string | null;
  trailingHelp: string | null;
  trailingGrossAgorot: number | null;
  trailingGrossLabel: string | null;
  trailingAnnualRateLabel: string | null;
  hqRateLabel: string | null;
  splitRateLabel: string | null;
  vatRateLabel: string | null;
  managementFeeLabel: string | null;
  oneTimeDepositLabel: string | null;
  monthlyDepositLabel: string | null;
  openedOn: string | null;
  closedOn: string | null;
  statusLabel: string | null;
  history: Array<{ asOf: string; balanceLabel: string | null }>;
  absorbedDeals: CommissionDealDetail[];
  pendingDeals: CommissionDealDetail[];
  unlinked: boolean;
}

export interface ClientCommissionSummary {
  rows: CommissionProductRow[];
  totals: {
    scopeNetAgorot: number;
    scopeNetLabel: string;
    trailingNetAgorot: number;
    trailingNetLabel: string;
    scopeExplanation: string;
    trailingExplanation: string;
  };
  monthStart: string;
  monthEnd: string;
}

interface DealScopeRow {
  id: string;
  asset_id: string | null;
  deal_status: 'ABSORBED' | 'SUBMITTED';
  deal_date: string;
  absorbed_on: string | null;
  product_name: string | null;
  institution_name: string;
  scope_gross_agorot: string | null;
  scope_net_agorot: string | null;
  received_agorot: string;
  calculation_snapshot: unknown;
  deal_kind_name: string | null;
  pays_scope: boolean | null;
}

function moneyLabel(agorot: number | bigint | null | undefined): string | null {
  if (agorot == null) return null;
  return `₪${formatAgorot(BigInt(agorot))}`;
}

function feeLabel(rate: string | null): string | null {
  if (rate == null) return null;
  const millionths = Math.round(Number(rate) * 1_000_000);
  if (!Number.isFinite(millionths)) return null;
  const hundredths = Math.round(millionths / 100);
  const whole = Math.trunc(hundredths / 100);
  const fraction = String(Math.abs(hundredths % 100)).padStart(2, '0');
  return `${whole}.${fraction}%`;
}

function asNumber(value: string | null | undefined): number | null {
  if (value == null || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function snapshotRates(snapshot: unknown): {
  hq: string | null;
  split: string | null;
  vat: string | null;
  scopeExplanation: string | null;
} {
  if (!snapshot || typeof snapshot !== 'object') {
    return { hq: null, split: null, vat: null, scopeExplanation: null };
  }
  const root = snapshot as {
    rates?: { hqOverheadRate?: string; partnerSplitRate?: string; vatRate?: string };
    explanations?: { scope?: string | null };
  };
  return {
    hq: root.rates?.hqOverheadRate ? formatRatePercent(root.rates.hqOverheadRate) : null,
    split: root.rates?.partnerSplitRate ? formatRatePercent(root.rates.partnerSplitRate) : null,
    vat: root.rates?.vatRate ? formatRatePercent(root.rates.vatRate) : null,
    scopeExplanation: root.explanations?.scope ?? null,
  };
}

function snapshotDeposits(snapshot: unknown): { oneTimeLabel: string | null; monthlyLabel: string | null } {
  if (!snapshot || typeof snapshot !== 'object') return { oneTimeLabel: null, monthlyLabel: null };
  const deposit = (snapshot as { deposit?: { oneTimeAgorot?: string | null; monthlyAgorot?: string | null } }).deposit;
  if (!deposit) return { oneTimeLabel: null, monthlyLabel: null };
  return {
    oneTimeLabel: deposit.oneTimeAgorot != null ? moneyLabel(BigInt(deposit.oneTimeAgorot)) : null,
    monthlyLabel: deposit.monthlyAgorot != null ? moneyLabel(BigInt(deposit.monthlyAgorot)) : null,
  };
}

function presentDealDetail(row: DealScopeRow): CommissionDealDetail {
  const rates = snapshotRates(row.calculation_snapshot);
  const deposits = snapshotDeposits(row.calculation_snapshot);
  const gross = asNumber(row.scope_gross_agorot);
  const net = asNumber(row.scope_net_agorot);
  const received = Number(row.received_agorot || '0');
  const due = gross ?? 0;
  const remaining = Number(remainingScopeAgorot(BigInt(due), BigInt(received)));
  return {
    dealId: row.id,
    status: row.deal_status,
    statusLabel: labels.dealStatus[row.deal_status],
    dealDate: row.deal_date.slice(0, 10),
    absorbedOn: row.absorbed_on?.slice(0, 10) ?? null,
    productName: row.product_name,
    institutionName: row.institution_name,
    scopeGrossAgorot: gross,
    scopeNetAgorot: net,
    scopeGrossLabel: moneyLabel(gross),
    scopeNetLabel: moneyLabel(net),
    hqRateLabel: rates.hq,
    splitRateLabel: rates.split,
    vatRateLabel: rates.vat,
    scopeExplanation: rates.scopeExplanation,
    receivedAgorot: received,
    remainingAgorot: remaining,
    receivedLabel: moneyLabel(received) ?? '₪0.00',
    remainingLabel: moneyLabel(remaining) ?? '₪0.00',
    oneTimeDepositLabel: deposits.oneTimeLabel,
    monthlyDepositLabel: deposits.monthlyLabel,
  };
}

async function loadClientDeals(db: Db, clientId: string, from?: string, to?: string): Promise<DealScopeRow[]> {
  const bounds: string[] = [clientId];
  let absorbedFilter = '';
  if (from && to) {
    bounds.push(from, to);
    absorbedFilter = `AND (
      d.deal_status = 'SUBMITTED'
      OR (d.deal_status = 'ABSORBED' AND d.absorbed_on >= $2::date AND d.absorbed_on < $3::date)
    )`;
  }
  return queryRows<DealScopeRow>(
    db,
    `SELECT
       d.id::text,
       d.asset_id::text AS asset_id,
       d.deal_status,
       d.deal_date::text,
       d.absorbed_on::text,
       p.name_he AS product_name,
       m.name_he AS institution_name,
       CASE
         WHEN scope_line.amount_agorot IS NOT NULL THEN scope_line.amount_agorot::text
         WHEN d.deal_status = 'ABSORBED' THEN ROUND(COALESCE(d.recognized_gross_scope, 0) * 100)::bigint::text
         ELSE ROUND(COALESCE(d.expected_gross_scope, 0) * 100)::bigint::text
       END AS scope_gross_agorot,
       CASE
         WHEN scope_line.net_agorot IS NOT NULL THEN scope_line.net_agorot::text
         WHEN d.deal_status = 'ABSORBED' THEN ROUND(COALESCE(d.recognized_net_scope, 0) * 100)::bigint::text
         ELSE ROUND(COALESCE(d.expected_net_scope, 0) * 100)::bigint::text
       END AS scope_net_agorot,
       COALESCE(d.received_agorot, 0)::text AS received_agorot,
       d.calculation_snapshot,
       dk.name_he AS deal_kind_name,
       dk.pays_scope
     FROM deals d
     JOIN manufacturers m ON m.id = d.manufacturer_id
     LEFT JOIN products p ON p.id = d.product_id
     LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
     LEFT JOIN LATERAL (
       SELECT SUM(cl.amount_agorot)::bigint AS amount_agorot, SUM(cl.net_agorot)::bigint AS net_agorot
       FROM commission_lines cl
       WHERE cl.deal_id = d.id
         AND cl.kind = 'scope'
         AND cl.voided_at IS NULL
     ) scope_line ON true
     WHERE d.client_id = $1
       AND d.deal_status IN ('ABSORBED', 'SUBMITTED')
       ${absorbedFilter}
     ORDER BY d.deal_date, d.id`,
    bounds,
  );
}

function missingTrailingNote(asset: assetsModel.AssetRow | null): string {
  if (!asset) return labels.clientCard.noTrailing;
  if (asset.status === 'closed' || asset.closedOn) return labels.clientCard.closedNoTrailing;
  if (!asset.managedByMe) return labels.clientCard.unmanagedNoTrailing;
  return labels.clientCard.noTrailing;
}

function trailingHelpText(input: {
  note: string | null;
  net: number | null;
  gross: number | null;
  hq: string | null;
  split: string | null;
  vat: string | null;
}): string | null {
  if (input.note) return input.note;
  if (input.net == null || input.gross == null || !input.hq || !input.vat) return null;
  const math = trailingNetExplanation({
    gross: formatAgorotWords(BigInt(input.gross)),
    hq: input.hq,
    vat: input.vat,
    net: formatAgorotWords(BigInt(input.net)),
    partnerSplit: input.split,
  });
  return `התעריף שנתי; הברוטו חודשי (חלקי 12). ${math}`;
}

function scopeHelpText(input: {
  note: string | null;
  absorbed: CommissionDealDetail[];
  net: number | null;
}): string | null {
  if (input.note) return input.note;
  if (input.net == null) return null;
  if (input.absorbed.length === 1 && input.absorbed[0]?.scopeExplanation) {
    return input.absorbed[0].scopeExplanation;
  }
  if (input.absorbed.length > 1) {
    return scopeNetSumExplanation(formatAgorotWords(BigInt(input.net)), 'על מוצר זה');
  }
  if (input.absorbed.length === 1) {
    return scopeIncomeExplanation(formatAgorotWords(BigInt(input.net)), 'על מוצר זה');
  }
  return null;
}

function trailingFromHolding(
  holding: ClientTrailingHolding | undefined,
  asset: assetsModel.AssetRow | null,
): {
  net: number | null;
  gross: number | null;
  annualRateLabel: string | null;
  hq: string | null;
  split: string | null;
  vat: string | null;
  kind: 'amount' | 'dash' | 'zero';
  note: string | null;
} {
  if (!holding) {
    return {
      net: null,
      gross: null,
      annualRateLabel: null,
      hq: null,
      split: null,
      vat: null,
      kind: 'dash',
      note: missingTrailingNote(asset),
    };
  }
  const rates = {
    hq: formatRatePercent(String(holding.rates.hqOverheadRate)),
    split: holding.trailingPartnerSplit ? formatRatePercent(String(holding.rates.partnerSplitRate)) : null,
    vat: formatRatePercent(String(holding.rates.vatRate)),
  };
  if (holding.annualRate === '0' && isPensionProduct(holding.productNameHe)) {
    return {
      net: 0,
      gross: 0,
      annualRateLabel: formatRatePercent('0'),
      ...rates,
      kind: 'zero',
      note: labels.pensionAppointmentNote,
    };
  }
  if (!holding.annualRate) {
    return {
      net: null,
      gross: null,
      annualRateLabel: null,
      ...rates,
      kind: 'dash',
      note: labels.baseSalary.missing,
    };
  }
  const gross = Number(monthlyTrailingGrossAgorot(holding.balanceAgorot, holding.annualRate));
  const net = holdingTrailingNetAgorot(holding);
  return {
    net,
    gross,
    annualRateLabel: formatRatePercent(holding.annualRate),
    ...rates,
    kind: net === 0 ? 'zero' : 'amount',
    note: null,
  };
}

function isPensionProduct(name: string | null | undefined): boolean {
  return name === 'פנסיה';
}

function isPensionAppointment(productName: string | null, kindName: string | null, paysScope: boolean | null): boolean {
  return isPensionProduct(productName) && (paysScope === false || isAppointmentKind(kindName));
}

function scopeForAsset(input: {
  absorbed: CommissionDealDetail[];
  productName: string;
  dealKindName: string | null;
  paysScope: boolean | null;
  hasAnyDeal: boolean;
}): { net: number | null; kind: 'amount' | 'dash' | 'zero'; note: string | null } {
  const net = input.absorbed.reduce((sum, deal) => sum + (deal.scopeNetAgorot ?? 0), 0);
  // Absorbed scope wins over the appointment note: the dashboard counts it whatever the deal kind.
  if (net === 0 && isPensionAppointment(input.productName, input.dealKindName, input.paysScope)) {
    return { net: 0, kind: 'zero', note: labels.pensionAppointmentNote };
  }
  if (input.absorbed.length === 0) {
    return {
      net: null,
      kind: 'dash',
      note: input.hasAnyDeal
        ? 'עסקה ממתינה — עמלת היקף נספרת רק אחרי קליטה'
        : 'מוצר קיים — אין עמלת היקף שנקלטה',
    };
  }
  return { net, kind: net === 0 ? 'zero' : 'amount', note: null };
}

function buildAssetRow(
  asset: assetsModel.AssetRow,
  readings: assetsModel.StoredReading[],
  trailingMap: Map<string, ClientTrailingHolding>,
  absorbed: CommissionDealDetail[],
  pending: CommissionDealDetail[],
  dealMeta: { dealKindName: string | null; paysScope: boolean | null },
): CommissionProductRow {
  const history = readings.filter((reading) => reading.assetId === asset.id);
  const current = latestReading(history);
  const trailing = trailingFromHolding(trailingMap.get(asset.id), asset);
  const scope = scopeForAsset({
    absorbed,
    productName: asset.productName,
    dealKindName: dealMeta.dealKindName ?? asset.dealKindName,
    paysScope: dealMeta.paysScope,
    hasAnyDeal: absorbed.length + pending.length > 0 || asset.hasDeal,
  });
  return {
    key: asset.id,
    assetId: asset.id,
    productName: asset.productName,
    institutionName: asset.institutionName,
    balanceAgorot: current?.balanceAgorot ?? null,
    balanceLabel: moneyLabel(current?.balanceAgorot ?? null),
    scopeNetAgorot: scope.net,
    scopeNetLabel: scope.net == null ? null : moneyLabel(scope.net),
    scopeKind: scope.kind,
    scopeNote: scope.note,
    scopeHelp: scopeHelpText({ note: scope.note, absorbed, net: scope.net }),
    trailingNetAgorot: trailing.net,
    trailingNetLabel: trailing.net == null ? null : moneyLabel(trailing.net),
    trailingKind: trailing.kind,
    trailingNote: trailing.note,
    trailingHelp: trailingHelpText({
      note: trailing.note,
      net: trailing.net,
      gross: trailing.gross,
      hq: trailing.hq,
      split: trailing.split,
      vat: trailing.vat,
    }),
    trailingGrossAgorot: trailing.gross,
    trailingGrossLabel: trailing.gross == null ? null : moneyLabel(trailing.gross),
    trailingAnnualRateLabel: trailing.annualRateLabel,
    hqRateLabel: trailing.hq,
    splitRateLabel: trailing.split,
    vatRateLabel: trailing.vat,
    managementFeeLabel: feeLabel(current?.managementFeeRate ?? null),
    oneTimeDepositLabel: moneyLabel(current?.oneTimeDepositAgorot ?? null),
    monthlyDepositLabel: moneyLabel(current?.monthlyDepositAgorot ?? null),
    openedOn: asset.openedOn,
    closedOn: asset.closedOn,
    statusLabel: labels.assets.status[asset.status as AssetStatus] ?? asset.status,
    history: [...history]
      .sort((left, right) => (left.asOf < right.asOf ? 1 : -1))
      .map((point) => ({ asOf: point.asOf, balanceLabel: moneyLabel(point.balanceAgorot) })),
    absorbedDeals: absorbed,
    pendingDeals: pending,
    unlinked: false,
  };
}

function buildUnlinkedRow(deal: CommissionDealDetail, pending: boolean, pensionAppointment: boolean): CommissionProductRow {
  const scopeNote = pending
    ? 'עסקה ממתינה — עמלת היקף נספרת רק אחרי קליטה'
    : pensionAppointment && !deal.scopeNetAgorot
      ? labels.pensionAppointmentNote
      : labels.clientCard.unlinkedDeal;
  const absorbed = pending ? [] : [deal];
  const scopeNet = pending ? null : deal.scopeNetAgorot;
  const scopeMath = scopeNet ? scopeHelpText({ note: null, absorbed, net: scopeNet }) : null;
  return {
    key: `deal:${deal.dealId}`,
    assetId: null,
    productName: deal.productName ?? 'עסקה ללא מוצר מקושר',
    institutionName: deal.institutionName,
    balanceAgorot: null,
    balanceLabel: null,
    scopeNetAgorot: scopeNet,
    scopeNetLabel: pending ? null : deal.scopeNetLabel,
    scopeKind: pending ? 'dash' : deal.scopeNetAgorot === 0 ? 'zero' : 'amount',
    scopeNote,
    scopeHelp: scopeMath ? `${scopeNote}. ${scopeMath}` : scopeNote,
    trailingNetAgorot: null,
    trailingNetLabel: null,
    trailingKind: 'dash',
    trailingNote: 'אין החזקה מקושרת לנפרעים',
    trailingHelp: 'אין החזקה מקושרת לנפרעים',
    trailingGrossAgorot: null,
    trailingGrossLabel: null,
    trailingAnnualRateLabel: null,
    hqRateLabel: deal.hqRateLabel,
    splitRateLabel: deal.splitRateLabel,
    vatRateLabel: deal.vatRateLabel,
    managementFeeLabel: null,
    oneTimeDepositLabel: deal.oneTimeDepositLabel,
    monthlyDepositLabel: deal.monthlyDepositLabel,
    openedOn: deal.dealDate,
    closedOn: null,
    statusLabel: deal.statusLabel,
    history: [],
    absorbedDeals: absorbed,
    pendingDeals: pending ? [deal] : [],
    unlinked: true,
  };
}

async function buildSummary(
  db: Db,
  clientId: string,
  options: { from?: string; to?: string } = {},
): Promise<ClientCommissionSummary> {
  if (!(await assetsModel.clientExists(db, clientId))) {
    throw new DomainError('CLIENT_NOT_FOUND');
  }
  const { year, month } = jerusalemYearMonth();
  const bounds = monthBounds(year, month);
  const assets = await assetsModel.listAssets(db, clientId);
  const readings = await assetsModel.listReadings(
    db,
    assets.map((row) => row.id),
  );
  const trailingHoldings = await loadClientTrailingHoldings(db, clientId, bounds.start, bounds.end);
  const deals = await loadClientDeals(db, clientId, options.from, options.to);
  const trailingMap = new Map(trailingHoldings.map((holding) => [holding.assetId, holding]));
  const dealsByAsset = new Map<string, DealScopeRow[]>();
  const unlinked: DealScopeRow[] = [];
  for (const deal of deals) {
    if (deal.asset_id) {
      const list = dealsByAsset.get(deal.asset_id) ?? [];
      list.push(deal);
      dealsByAsset.set(deal.asset_id, list);
    } else {
      unlinked.push(deal);
    }
  }

  const rows: CommissionProductRow[] = assets.map((asset) => {
    const linked = dealsByAsset.get(asset.id) ?? [];
    const absorbed = linked.filter((deal) => deal.deal_status === 'ABSORBED').map(presentDealDetail);
    const pending = linked.filter((deal) => deal.deal_status === 'SUBMITTED').map(presentDealDetail);
    const meta = linked[0];
    return buildAssetRow(asset, readings, trailingMap, absorbed, pending, {
      dealKindName: meta?.deal_kind_name ?? asset.dealKindName,
      paysScope: meta?.pays_scope ?? null,
    });
  });

  for (const deal of unlinked) {
    rows.push(
      buildUnlinkedRow(
        presentDealDetail(deal),
        deal.deal_status === 'SUBMITTED',
        isPensionAppointment(deal.product_name, deal.deal_kind_name, deal.pays_scope),
      ),
    );
  }

  let scopeTotal = 0;
  let trailingTotal = 0;
  for (const row of rows) {
    if (row.scopeKind !== 'dash' && row.scopeNetAgorot != null) scopeTotal += row.scopeNetAgorot;
    if (row.trailingKind !== 'dash' && row.trailingNetAgorot != null) trailingTotal += row.trailingNetAgorot;
  }

  const scopePeriod =
    options.from && options.to
      ? `${options.from} עד ${options.to}`
      : 'כל העסקאות שנקלטו ללקוח זה עד היום';
  return {
    rows,
    totals: {
      scopeNetAgorot: scopeTotal,
      scopeNetLabel: moneyLabel(scopeTotal) ?? '₪0.00',
      trailingNetAgorot: trailingTotal,
      trailingNetLabel: moneyLabel(trailingTotal) ?? '₪0.00',
      scopeExplanation: scopeNetSumExplanation(formatAgorotWords(BigInt(scopeTotal)), scopePeriod),
      trailingExplanation: monthlyTrailingExplanation(formatAgorotWords(BigInt(trailingTotal)), 'החודש הנוכחי'),
    },
    monthStart: bounds.start,
    monthEnd: bounds.end,
  };
}

export async function clientCommissionSummary(
  tenantId: string,
  clientId: string,
  options: { from?: string; to?: string } = {},
): Promise<ClientCommissionSummary> {
  return withTenantTransaction(tenantId, (db) => buildSummary(db, clientId, options));
}
