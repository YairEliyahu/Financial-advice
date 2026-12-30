import type { WaterfallRates } from '../commission/commission.rules.js';
import { parseDecimal, percentGrossAgorot, roundDiv, trailingPocketAgorot } from '../commission/money.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { memoKeys, memoized, primeMemo } from './dashboard.memo.js';

export interface TrailingHolding {
  balanceAgorot: bigint;
  annualRate: string | null;
  rates: WaterfallRates;
  productNameHe?: string;
  trailingPartnerSplit?: boolean;
}

export interface TrailingProductBreakdown {
  productNameHe: string;
  holdingsCount: number;
  balanceAgorot: number;
  monthlyTrailingAgorot: number;
  effectiveMonthlyPct: number;
}

export interface TrailingBreakdown {
  lines: TrailingProductBreakdown[];
  excludedHoldingsCount: number;
  monthlyTrailingAgorot: number;
}

export interface TrailingBook {
  monthlyNetAgorot: number;
  monthlyGrossAgorot: number;
  annualNetAgorot: number;
  missingRuleCount: number;
}

export function monthlyTrailingGrossAgorot(balanceAgorot: bigint, annualRate: string): bigint {
  return roundDiv(percentGrossAgorot(balanceAgorot, annualRate, null), 12n);
}

/** ייפוי כוח pays trailing only at an insurer, matching מינוי סוכן. */

const APPOINTMENT_RATE_SQL = `
  CASE
    WHEN dk.trailing_policy = 'none' THEN '0'
    WHEN prod.name_he = 'פנסיה' AND dk.pays_scope = false THEN '0'
    WHEN dk.name_he = 'מינוי סוכן (ארבע עונות)' AND a.inheritance_origin = 'ירושה – ניוד' THEN rule.rate_value::text
    WHEN dk.name_he = 'מינוי סוכן (ארבע עונות)'
      AND a.inheritance_origin = 'ירושה – מינוי סוכן'
      AND m.manufacturer_type = 'INSURANCE' THEN rule.rate_value::text
    WHEN dk.name_he = 'מינוי סוכן (ארבע עונות)' THEN '0'
    WHEN dk.trailing_policy = 'insurer_only' AND m.manufacturer_type IS DISTINCT FROM 'INSURANCE' THEN '0'
    ELSE rule.rate_value::text
  END`;
export function powerOfAttorneyTrailingApplies(
  manufacturerType: string | null | undefined,
  institutionTypeName?: string | null,
): boolean {
  return manufacturerType === 'INSURANCE' || institutionTypeName === 'חברות ביטוח';
}

const INSURER_SQL = `(m.manufacturer_type = 'INSURANCE' OR itype.name_he = 'חברות ביטוח')`;

const POWER_OF_ATTORNEY_TRAILING_SQL = `
    AND (
      a.is_power_of_attorney = false
      OR ${INSURER_SQL}
    )`;

const MANAGED_OR_POA_INSURER_SQL = `
    AND (
      a.managed_by_me
      OR (a.is_power_of_attorney AND ${INSURER_SQL})
    )`;

export function holdingTrailingNetAgorot(holding: TrailingHolding): number | null {
  if (!holding.annualRate) return null;
  if (holding.balanceAgorot <= 0n) return 0;
  return Number(
    trailingPocketAgorot(
      monthlyTrailingGrossAgorot(holding.balanceAgorot, holding.annualRate),
      parseDecimal(String(holding.rates.vatRate)),
      parseDecimal(String(holding.rates.hqOverheadRate)),
      holding.trailingPartnerSplit ? parseDecimal(String(holding.rates.partnerSplitRate)) : null,
    ),
  );
}

export function summarizeTrailingBook(holdings: readonly TrailingHolding[]): TrailingBook {
  let monthlyNetAgorot = 0;
  let monthlyGrossAgorot = 0;
  let missingRuleCount = 0;
  for (const holding of holdings) {
    if (!holding.annualRate) {
      missingRuleCount += 1;
      continue;
    }
    monthlyGrossAgorot += Number(monthlyTrailingGrossAgorot(holding.balanceAgorot, holding.annualRate));
    const net = holdingTrailingNetAgorot(holding);
    if (net == null) {
      missingRuleCount += 1;
      continue;
    }
    monthlyNetAgorot += net;
  }
  return {
    monthlyNetAgorot,
    monthlyGrossAgorot,
    annualNetAgorot: monthlyNetAgorot * 12,
    missingRuleCount,
  };
}

interface HoldingRow {
  balance_agorot: string | null;
  rate_value: string | null;
  vat_rate: string | null;
  hq_overhead_rate: string | null;
  split_rate: string | null;
  product_name?: string | null;
  trailing_partner_split?: boolean | string | null;
}

function splitApplies(value: boolean | string | null | undefined): boolean {
  return value === true || value === 't' || value === 'true';
}

interface InstitutionHoldingRow extends HoldingRow {
  institution_id: string;
  institution_name: string;
}

export interface TrailingInstitution {
  institutionId: string;
  institutionName: string;
  monthlyNetAgorot: bigint;
  hasBalance: boolean;
}

function rateNumber(value: string | null, fallback: number): number {
  if (value == null || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function holdingsFromRows(rows: readonly HoldingRow[]): TrailingHolding[] {
  return rows.map((row) => ({
    balanceAgorot: BigInt(row.balance_agorot ?? '0'),
    annualRate: row.rate_value,
    rates: {
      vatRate: rateNumber(row.vat_rate, 0.18),
      hqOverheadRate: rateNumber(row.hq_overhead_rate, 0.1),
      partnerSplitRate: rateNumber(row.split_rate, 0.5),
    },
    ...(row.product_name ? { productNameHe: row.product_name } : {}),
    trailingPartnerSplit: splitApplies(row.trailing_partner_split),
  }));
}

export function summarizeTrailingBreakdown(holdings: readonly TrailingHolding[]): TrailingBreakdown {
  const grouped = new Map<string, TrailingProductBreakdown>();
  let excludedHoldingsCount = 0;
  let monthlyTrailingAgorot = 0;
  for (const holding of holdings) {
    const net = holdingTrailingNetAgorot(holding);
    if (net == null || net <= 0) {
      excludedHoldingsCount += 1;
      continue;
    }
    const productNameHe = holding.productNameHe?.trim() || 'מוצר';
    const current = grouped.get(productNameHe) ?? {
      productNameHe,
      holdingsCount: 0,
      balanceAgorot: 0,
      monthlyTrailingAgorot: 0,
      effectiveMonthlyPct: 0,
    };
    current.holdingsCount += 1;
    current.balanceAgorot += Number(holding.balanceAgorot);
    current.monthlyTrailingAgorot += net;
    monthlyTrailingAgorot += net;
    grouped.set(productNameHe, current);
  }
  const lines = [...grouped.values()]
    .map((line) => ({
      ...line,
      effectiveMonthlyPct: line.balanceAgorot > 0 ? (line.monthlyTrailingAgorot / line.balanceAgorot) * 100 : 0,
    }))
    .sort((left, right) => right.monthlyTrailingAgorot - left.monthlyTrailingAgorot || left.productNameHe.localeCompare(right.productNameHe, 'he'));
  return { lines, excludedHoldingsCount, monthlyTrailingAgorot };
}

const HOLDING_SQL = `
  WITH version AS (
    SELECT id, vat_rate::text AS vat_rate, hq_overhead_rate::text AS hq_overhead_rate,
           partner_split_rate::text AS partner_split_rate
    FROM agreement_versions
    WHERE valid_to IS NULL
    ORDER BY valid_from DESC
    LIMIT 1
  )
  SELECT
    COALESCE(latest.balance_agorot, 0)::text AS balance_agorot,
    ${APPOINTMENT_RATE_SQL} AS rate_value,
    version.vat_rate,
    version.hq_overhead_rate,
    COALESCE(split.rate::text, version.partner_split_rate, '0.50') AS split_rate,
    prod.name_he AS product_name,
    COALESCE(rule.trailing_partner_split, false) AS trailing_partner_split
  FROM client_assets a
  JOIN clients c ON c.id = a.client_id
    AND c.merged_into_client_id IS NULL
    AND c.archive_reason IS DISTINCT FROM 'mistake'
    AND (c.archived_at IS NULL OR c.archive_reason = 'left')
  JOIN manufacturers m ON m.id = a.institution_id
  LEFT JOIN institution_types itype ON itype.id = m.institution_type_id
  JOIN products prod ON prod.id = a.product_id AND prod.name_he NOT IN ('מוצר מובנה', 'מוצר מנוהל')
  LEFT JOIN deal_kinds dk ON dk.id = a.deal_kind_id
  LEFT JOIN version ON true
  LEFT JOIN LATERAL (
    SELECT b.balance_agorot
    FROM client_asset_balances b
    WHERE b.asset_id = a.id
      AND b.as_of < $1::date
    ORDER BY b.as_of DESC, b.created_at DESC
    LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT r.rate_value, r.trailing_partner_split
    FROM rate_rules r
    WHERE version.id IS NOT NULL
      AND r.agreement_version_id = version.id
      AND r.product_id = a.product_id
      AND r.kind = 'trailing'
      AND r.active
      AND r.rate_type = 'percent'
      AND r.rate_value IS NOT NULL
      AND r.variant_id IS NOT DISTINCT FROM a.variant_id
      AND (
        r.institution_id = a.institution_id
        OR (r.institution_id IS NULL AND r.institution_type_id IS NOT NULL AND r.institution_type_id = m.institution_type_id)
        OR (r.institution_id IS NULL AND r.institution_type_id IS NULL)
      )
    ORDER BY
      CASE
        WHEN r.institution_id = a.institution_id THEN 0
        WHEN r.institution_type_id IS NOT NULL THEN 1
        ELSE 2
      END
    LIMIT 1
  ) rule ON true
  LEFT JOIN LATERAL (
    SELECT s.rate
    FROM partner_split_rules s
    WHERE version.id IS NOT NULL
      AND s.agreement_version_id = version.id
      AND (s.product_id = a.product_id OR s.product_id IS NULL)
    ORDER BY CASE WHEN s.product_id = a.product_id THEN 0 ELSE 1 END
    LIMIT 1
  ) split ON true
  WHERE a.opened_on < $1::date
    AND (a.closed_on IS NULL OR a.closed_on >= $2::date)
    ${MANAGED_OR_POA_INSURER_SQL}
    ${POWER_OF_ATTORNEY_TRAILING_SQL}
`;

export async function quoteTrailingNetAgorot(
  db: Db,
  input: {
    productId: string;
    institutionId: string;
    balanceAgorot: bigint;
    powerOfAttorney?: boolean;
    trailingPolicy?: 'standard' | 'none' | 'insurer_only';
    /** When set with paysScope=false, pension appointments are a known zero — not a missing rule. */
    productNameHe?: string | null;
    paysScope?: boolean;
  },
): Promise<number | null> {
  if (input.productNameHe === 'פנסיה' && input.paysScope === false) return 0;
  const makers = await queryRows<{ manufacturer_type: string | null; type_name: string | null }>(
    db,
    `SELECT m.manufacturer_type, t.name_he AS type_name
     FROM manufacturers m
     LEFT JOIN institution_types t ON t.id = m.institution_type_id
     WHERE m.id = $1`,
    [input.institutionId],
  );
  const manufacturerType = makers[0]?.manufacturer_type ?? null;
  const institutionTypeName = makers[0]?.type_name ?? null;
  const insurer = powerOfAttorneyTrailingApplies(manufacturerType, institutionTypeName);
  if (input.powerOfAttorney && !insurer) return 0;
  if (
    input.trailingPolicy === 'none' ||
    (input.trailingPolicy === 'insurer_only' && !insurer)
  ) {
    return 0;
  }
  const rows = await queryRows<HoldingRow>(
    db,
    `WITH version AS (
       SELECT id, vat_rate::text AS vat_rate, hq_overhead_rate::text AS hq_overhead_rate,
              partner_split_rate::text AS partner_split_rate
       FROM agreement_versions
       WHERE valid_to IS NULL
       ORDER BY valid_from DESC
       LIMIT 1
     )
     SELECT
       $3::text AS balance_agorot,
       rule.rate_value::text AS rate_value,
       version.vat_rate,
       version.hq_overhead_rate,
       COALESCE(split.rate::text, version.partner_split_rate, '0.50') AS split_rate,
       COALESCE(rule.trailing_partner_split, false) AS trailing_partner_split
     FROM manufacturers m
     LEFT JOIN version ON true
     LEFT JOIN LATERAL (
       SELECT r.rate_value, r.trailing_partner_split
       FROM rate_rules r
       WHERE version.id IS NOT NULL
         AND r.agreement_version_id = version.id
         AND r.product_id = $1::uuid
         AND r.kind = 'trailing'
         AND r.active
         AND r.rate_type = 'percent'
         AND r.rate_value IS NOT NULL
         AND r.variant_id IS NULL
         AND (
           r.institution_id = m.id
           OR (r.institution_id IS NULL AND r.institution_type_id IS NOT NULL AND r.institution_type_id = m.institution_type_id)
           OR (r.institution_id IS NULL AND r.institution_type_id IS NULL)
         )
       ORDER BY
         CASE
           WHEN r.institution_id = m.id THEN 0
           WHEN r.institution_type_id IS NOT NULL THEN 1
           ELSE 2
         END
       LIMIT 1
     ) rule ON true
     LEFT JOIN LATERAL (
       SELECT s.rate
       FROM partner_split_rules s
       WHERE version.id IS NOT NULL
         AND s.agreement_version_id = version.id
         AND (s.product_id = $1::uuid OR s.product_id IS NULL)
       ORDER BY CASE WHEN s.product_id = $1::uuid THEN 0 ELSE 1 END
       LIMIT 1
     ) split ON true
     WHERE m.id = $2::uuid
       AND NOT EXISTS (
         SELECT 1 FROM products p
         WHERE p.id = $1::uuid AND p.name_he IN ('מוצר מובנה', 'מוצר מנוהל')
       )`,
    [input.productId, input.institutionId, input.balanceAgorot.toString()],
  );
  const holding = holdingsFromRows(rows)[0];
  if (!holding) return null;
  return holdingTrailingNetAgorot(holding);
}

export async function loadTrailingHoldings(db: Db, monthStart: string, monthEnd: string): Promise<TrailingHolding[]> {
  return memoized(memoKeys.holdings(monthStart, monthEnd), async () => {
    const rows = await queryRows<HoldingRow>(db, HOLDING_SQL, [monthEnd, monthStart]);
    return holdingsFromRows(rows);
  });
}

export interface ClientTrailingHolding extends TrailingHolding {
  assetId: string;
}

interface ClientHoldingRow extends HoldingRow {
  asset_id: string;
}

/** Same rules as loadTrailingHoldings, scoped to one client, with asset ids for the card. */
export async function loadClientTrailingHoldings(
  db: Db,
  clientId: string,
  monthStart: string,
  monthEnd: string,
): Promise<ClientTrailingHolding[]> {
  const rows = await queryRows<ClientHoldingRow>(
    db,
    HOLDING_SQL.replace(
      `SELECT
    COALESCE(latest.balance_agorot, 0)::text AS balance_agorot,`,
      `SELECT
    a.id::text AS asset_id,
    COALESCE(latest.balance_agorot, 0)::text AS balance_agorot,`,
    ) + `
    AND a.client_id = $3`,
    [monthEnd, monthStart, clientId],
  );
  return rows.map((row) => {
    const holding = holdingsFromRows([row])[0]!;
    return { ...holding, assetId: row.asset_id };
  });
}

const INSTITUTION_HOLDING_SQL = `
  WITH version AS (
    SELECT id, vat_rate::text AS vat_rate, hq_overhead_rate::text AS hq_overhead_rate,
           partner_split_rate::text AS partner_split_rate
    FROM agreement_versions
    WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      AND valid_to IS NULL
    ORDER BY valid_from DESC
    LIMIT 1
  )
  SELECT
    m.id::text AS institution_id,
    m.name_he AS institution_name,
    COALESCE(latest.balance_agorot, 0)::text AS balance_agorot,
    ${APPOINTMENT_RATE_SQL} AS rate_value,
    version.vat_rate,
    version.hq_overhead_rate,
    COALESCE(split.rate::text, version.partner_split_rate, '0.50') AS split_rate,
    COALESCE(rule.trailing_partner_split, false) AS trailing_partner_split
  FROM client_assets a
  JOIN clients c ON c.id = a.client_id
    AND c.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND c.merged_into_client_id IS NULL
    AND c.archive_reason IS DISTINCT FROM 'mistake'
    AND (c.archived_at IS NULL OR c.archive_reason = 'left')
  JOIN manufacturers m ON m.id = a.institution_id
    AND m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND NOT m.outside_system
  LEFT JOIN institution_types itype ON itype.id = m.institution_type_id
  JOIN products prod ON prod.id = a.product_id AND prod.name_he NOT IN ('מוצר מובנה', 'מוצר מנוהל')
  LEFT JOIN deal_kinds dk ON dk.id = a.deal_kind_id
  LEFT JOIN version ON true
  LEFT JOIN LATERAL (
    SELECT b.balance_agorot
    FROM client_asset_balances b
    WHERE b.asset_id = a.id
      AND b.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
      AND b.as_of < $1::date
    ORDER BY b.as_of DESC, b.created_at DESC
    LIMIT 1
  ) latest ON true
  LEFT JOIN LATERAL (
    SELECT r.rate_value, r.trailing_partner_split
    FROM rate_rules r
    WHERE version.id IS NOT NULL
      AND r.agreement_version_id = version.id
      AND r.product_id = a.product_id
      AND r.kind = 'trailing'
      AND r.active
      AND r.rate_type = 'percent'
      AND r.rate_value IS NOT NULL
      AND r.variant_id IS NOT DISTINCT FROM a.variant_id
      AND (
        r.institution_id = a.institution_id
        OR (r.institution_id IS NULL AND r.institution_type_id IS NOT NULL AND r.institution_type_id = m.institution_type_id)
        OR (r.institution_id IS NULL AND r.institution_type_id IS NULL)
      )
    ORDER BY
      CASE
        WHEN r.institution_id = a.institution_id THEN 0
        WHEN r.institution_type_id IS NOT NULL THEN 1
        ELSE 2
      END
    LIMIT 1
  ) rule ON true
  LEFT JOIN LATERAL (
    SELECT s.rate
    FROM partner_split_rules s
    WHERE version.id IS NOT NULL
      AND s.agreement_version_id = version.id
      AND (s.product_id = a.product_id OR s.product_id IS NULL)
    ORDER BY CASE WHEN s.product_id = a.product_id THEN 0 ELSE 1 END
    LIMIT 1
  ) split ON true
  WHERE a.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND a.opened_on < $1::date
    AND (a.closed_on IS NULL OR a.closed_on >= $2::date)
    ${MANAGED_OR_POA_INSURER_SQL}
    ${POWER_OF_ATTORNEY_TRAILING_SQL}
`;

function monthlyNetAgorot(holding: TrailingHolding): bigint | null {
  if (!holding.annualRate) return null;
  if (holding.balanceAgorot <= 0n) return 0n;
  return trailingPocketAgorot(
    monthlyTrailingGrossAgorot(holding.balanceAgorot, holding.annualRate),
    parseDecimal(String(holding.rates.vatRate)),
    parseDecimal(String(holding.rates.hqOverheadRate)),
    holding.trailingPartnerSplit ? parseDecimal(String(holding.rates.partnerSplitRate)) : null,
  );
}

/** Managed book grouped by institution. Same holding rules as loadTrailingBook, without bank / outside-system assets. */
function institutionsFromRows(rows: readonly InstitutionHoldingRow[]): TrailingInstitution[] {
  const grouped = new Map<string, TrailingInstitution>();
  for (const row of rows) {
    const holding = holdingsFromRows([row])[0];
    if (!holding) continue;
    const current = grouped.get(row.institution_id) ?? {
      institutionId: row.institution_id,
      institutionName: row.institution_name,
      monthlyNetAgorot: 0n,
      hasBalance: false,
    };
    if (holding.balanceAgorot > 0n) current.hasBalance = true;
    const net = monthlyNetAgorot(holding);
    if (net != null) current.monthlyNetAgorot += net;
    grouped.set(row.institution_id, current);
  }
  return [...grouped.values()];
}

export async function loadTrailingInstitutions(db: Db, monthStart: string, monthEnd: string): Promise<TrailingInstitution[]> {
  return memoized(memoKeys.institutions(monthStart, monthEnd), async () => {
    const rows = await queryRows<InstitutionHoldingRow>(db, INSTITUTION_HOLDING_SQL, [monthEnd, monthStart]);
    return institutionsFromRows(rows);
  });
}

function bindCut(sql: string): string {
  return sql.replaceAll('$1::date', 'cuts.month_end').replaceAll('$2::date', 'cuts.month_start');
}

/** One round trip for every trailing month the dashboard will summarize. */
export async function primeTrailingCuts(
  db: Db,
  cuts: Array<{ monthStart: string; monthEnd: string }>,
): Promise<void> {
  const pending = cuts.filter(
    (cut) => cut.monthStart < cut.monthEnd,
  );
  const unique = [...new Map(pending.map((cut) => [`${cut.monthStart}|${cut.monthEnd}`, cut])).values()];
  for (const cut of unique) {
    primeMemo(memoKeys.holdings(cut.monthStart, cut.monthEnd), []);
    primeMemo(memoKeys.institutions(cut.monthStart, cut.monthEnd), []);
    primeMemo(memoKeys.trailingBreakdown(cut.monthStart, cut.monthEnd), {
      lines: [],
      excludedHoldingsCount: 0,
      monthlyTrailingAgorot: 0,
    });
  }
  if (unique.length === 0) return;
  const rows = await queryRows<{
    kind: 'book' | 'inst';
    month_start: string;
    month_end: string;
    balance_agorot: string;
    rate_value: string | null;
    vat_rate: string | null;
    hq_overhead_rate: string | null;
    split_rate: string | null;
    trailing_partner_split: boolean | string | null;
    institution_id: string | null;
    institution_name: string | null;
    product_name: string | null;
  }>(
    db,
    `WITH cuts AS (
       SELECT month_start, month_end
       FROM unnest($1::date[], $2::date[]) AS t(month_start, month_end)
     )
     SELECT 'book'::text AS kind, cuts.month_start::text AS month_start, cuts.month_end::text AS month_end,
            book.balance_agorot, book.rate_value, book.vat_rate, book.hq_overhead_rate, book.split_rate,
            book.trailing_partner_split,
            NULL::text AS institution_id, NULL::text AS institution_name, book.product_name
     FROM cuts
     CROSS JOIN LATERAL (
       SELECT * FROM (${bindCut(HOLDING_SQL)}) holding
     ) book
     UNION ALL
     SELECT 'inst'::text, cuts.month_start::text, cuts.month_end::text,
            inst.balance_agorot, inst.rate_value, inst.vat_rate, inst.hq_overhead_rate, inst.split_rate,
            inst.trailing_partner_split,
            inst.institution_id, inst.institution_name, NULL::text AS product_name
     FROM cuts
     CROSS JOIN LATERAL (
       SELECT * FROM (${bindCut(INSTITUTION_HOLDING_SQL)}) institution
     ) inst`,
    [unique.map((cut) => cut.monthStart), unique.map((cut) => cut.monthEnd)],
  );
  const books = new Map<string, HoldingRow[]>();
  const institutions = new Map<string, InstitutionHoldingRow[]>();
  for (const row of rows) {
    const key = `${row.month_start}|${row.month_end}`;
    if (row.kind === 'book') {
      const list = books.get(key) ?? [];
      list.push(row);
      books.set(key, list);
    } else if (row.institution_id && row.institution_name) {
      const list = institutions.get(key) ?? [];
      list.push({ ...row, institution_id: row.institution_id, institution_name: row.institution_name });
      institutions.set(key, list);
    }
  }
  for (const cut of unique) {
    const key = `${cut.monthStart}|${cut.monthEnd}`;
    const holdings = holdingsFromRows(books.get(key) ?? []);
    primeMemo(memoKeys.holdings(cut.monthStart, cut.monthEnd), holdings);
    primeMemo(memoKeys.institutions(cut.monthStart, cut.monthEnd), institutionsFromRows(institutions.get(key) ?? []));
    primeMemo(memoKeys.trailingBreakdown(cut.monthStart, cut.monthEnd), summarizeTrailingBreakdown(holdings));
  }
}

function previousMonthStart(monthStart: string): string {
  const [year, month] = monthStart.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 2, 1));
  return date.toISOString().slice(0, 10);
}

export async function loadTrailingBook(db: Db, monthStart: string, monthEnd: string): Promise<TrailingBook & { previousMonthlyNetAgorot: number }> {
  const current = await loadTrailingHoldings(db, monthStart, monthEnd);
  const previous = await loadTrailingHoldings(db, previousMonthStart(monthStart), monthStart);
  const book = summarizeTrailingBook(current);
  return {
    ...book,
    previousMonthlyNetAgorot: summarizeTrailingBook(previous).monthlyNetAgorot,
  };
}

export async function loadTrailingBreakdown(db: Db, monthStart: string, monthEnd: string): Promise<TrailingBreakdown> {
  return memoized(memoKeys.trailingBreakdown(monthStart, monthEnd), async () => {
    const holdings = await loadTrailingHoldings(db, monthStart, monthEnd);
    return summarizeTrailingBreakdown(holdings);
  });
}
