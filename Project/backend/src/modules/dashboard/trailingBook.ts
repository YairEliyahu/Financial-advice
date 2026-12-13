import type { WaterfallRates } from '../commission/commission.rules.js';
import { parseDecimal, percentGrossAgorot, roundDiv, trailingPocketAgorot } from '../commission/money.js';
import { queryRows, type Db } from '../../db/transaction.js';

export interface TrailingHolding {
  balanceAgorot: bigint;
  annualRate: string | null;
  rates: WaterfallRates;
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

export function holdingTrailingNetAgorot(holding: TrailingHolding): number | null {
  if (!holding.annualRate) return null;
  if (holding.balanceAgorot <= 0n) return 0;
  return Number(
    trailingPocketAgorot(
      monthlyTrailingGrossAgorot(holding.balanceAgorot, holding.annualRate),
      parseDecimal(String(holding.rates.vatRate)),
      parseDecimal(String(holding.rates.hqOverheadRate)),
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
  }));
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
    rule.rate_value::text AS rate_value,
    version.vat_rate,
    version.hq_overhead_rate,
    COALESCE(split.rate::text, version.partner_split_rate, '0.50') AS split_rate
  FROM client_assets a
  JOIN clients c ON c.id = a.client_id
    AND c.merged_into_client_id IS NULL
    AND c.archive_reason IS DISTINCT FROM 'mistake'
    AND (c.archived_at IS NULL OR c.archive_reason = 'left')
  JOIN manufacturers m ON m.id = a.institution_id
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
    SELECT r.rate_value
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
  WHERE a.managed_by_me
    AND a.opened_on < $1::date
    AND (a.closed_on IS NULL OR a.closed_on >= $2::date)
`;

export async function quoteTrailingNetAgorot(
  db: Db,
  input: { productId: string; institutionId: string; balanceAgorot: bigint },
): Promise<number | null> {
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
       COALESCE(split.rate::text, version.partner_split_rate, '0.50') AS split_rate
     FROM manufacturers m
     LEFT JOIN version ON true
     LEFT JOIN LATERAL (
       SELECT r.rate_value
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
     WHERE m.id = $2::uuid`,
    [input.productId, input.institutionId, input.balanceAgorot.toString()],
  );
  const holding = holdingsFromRows(rows)[0];
  if (!holding) return null;
  return holdingTrailingNetAgorot(holding);
}

export async function loadTrailingHoldings(db: Db, monthStart: string, monthEnd: string): Promise<TrailingHolding[]> {
  const rows = await queryRows<HoldingRow>(db, HOLDING_SQL, [monthEnd, monthStart]);
  return holdingsFromRows(rows);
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
    rule.rate_value::text AS rate_value,
    version.vat_rate,
    version.hq_overhead_rate,
    COALESCE(split.rate::text, version.partner_split_rate, '0.50') AS split_rate
  FROM client_assets a
  JOIN clients c ON c.id = a.client_id
    AND c.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND c.merged_into_client_id IS NULL
    AND c.archive_reason IS DISTINCT FROM 'mistake'
    AND (c.archived_at IS NULL OR c.archive_reason = 'left')
  JOIN manufacturers m ON m.id = a.institution_id
    AND m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND NOT m.outside_system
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
    SELECT r.rate_value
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
    AND a.managed_by_me
    AND a.opened_on < $1::date
    AND (a.closed_on IS NULL OR a.closed_on >= $2::date)
`;

function monthlyNetAgorot(holding: TrailingHolding): bigint | null {
  if (!holding.annualRate) return null;
  if (holding.balanceAgorot <= 0n) return 0n;
  return trailingPocketAgorot(
    monthlyTrailingGrossAgorot(holding.balanceAgorot, holding.annualRate),
    parseDecimal(String(holding.rates.vatRate)),
    parseDecimal(String(holding.rates.hqOverheadRate)),
  );
}

/** Managed book grouped by institution. Same holding rules as loadTrailingBook, without bank / outside-system assets. */
export async function loadTrailingInstitutions(db: Db, monthStart: string, monthEnd: string): Promise<TrailingInstitution[]> {
  const rows = await queryRows<InstitutionHoldingRow>(db, INSTITUTION_HOLDING_SQL, [monthEnd, monthStart]);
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
