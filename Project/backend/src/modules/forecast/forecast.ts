import { labels } from '../../../../shared/labels.js';
import { annualForecastExplanation } from '../../../../shared/explanations.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { formatAgorot, formatAgorotWords } from '../commission/money.js';
import { yearBounds } from '../dashboard/dates.js';

export interface ForecastMoney {
  scopeGrossAgorot: string;
  scopeNetAgorot: string;
  trailingGrossAgorot: string;
  trailingNetAgorot: string;
  ongoingGrossAgorot: string;
  ongoingNetAgorot: string;
  totalGrossAgorot: string;
  totalNetAgorot: string;
}

export interface ForecastRow extends ForecastMoney {
  institutionId: string;
  institutionName: string;
}

export interface AnnualForecast {
  year: number;
  explanation: string;
  rows: ForecastRow[];
  totals: ForecastMoney;
}

interface ForecastSqlRow {
  institution_id: string;
  institution_name: string;
  scope_gross: string;
  scope_net: string;
  trailing_gross: string;
  trailing_net: string;
  ongoing_gross: string;
  ongoing_net: string;
}

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

function add(left: bigint, right: string): bigint {
  return left + BigInt(right);
}

function money(parts: {
  scopeGross: bigint;
  scopeNet: bigint;
  trailingGross: bigint;
  trailingNet: bigint;
  ongoingGross: bigint;
  ongoingNet: bigint;
}): ForecastMoney {
  const totalGross = parts.scopeGross + parts.trailingGross + parts.ongoingGross;
  const totalNet = parts.scopeNet + parts.trailingNet + parts.ongoingNet;
  return {
    scopeGrossAgorot: parts.scopeGross.toString(),
    scopeNetAgorot: parts.scopeNet.toString(),
    trailingGrossAgorot: parts.trailingGross.toString(),
    trailingNetAgorot: parts.trailingNet.toString(),
    ongoingGrossAgorot: parts.ongoingGross.toString(),
    ongoingNetAgorot: parts.ongoingNet.toString(),
    totalGrossAgorot: totalGross.toString(),
    totalNetAgorot: totalNet.toString(),
  };
}

function emptyMoney(): ForecastMoney {
  return money({
    scopeGross: 0n,
    scopeNet: 0n,
    trailingGross: 0n,
    trailingNet: 0n,
    ongoingGross: 0n,
    ongoingNet: 0n,
  });
}

export function formatForecastAmount(agorot: string): string {
  return `${formatAgorot(BigInt(agorot))} ₪`;
}

export async function loadAnnualForecast(db: Db, year: number): Promise<AnnualForecast> {
  const bounds = yearBounds(year);
  const rows = await queryRows<ForecastSqlRow>(
    db,
    `WITH deal_parts AS (
       SELECT
         d.manufacturer_id,
         COALESCE(scope_line.gross, CASE WHEN scope_line.deal_id IS NULL THEN ROUND(COALESCE(d.recognized_gross_scope, 0) * 100)::bigint ELSE 0 END, 0) AS scope_gross,
         COALESCE(scope_line.net, CASE WHEN scope_line.deal_id IS NULL THEN ROUND(COALESCE(d.recognized_net_scope, 0) * 100)::bigint ELSE 0 END, 0) AS scope_net,
         COALESCE(trail.gross, 0) AS trailing_gross,
         COALESCE(trail.net, 0) AS trailing_net,
         COALESCE(NULLIF(d.calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}', '')::bigint, 0) AS ongoing_gross,
         COALESCE(
           NULLIF(d.calculation_snapshot #>> '{amounts,ongoingPocketAgorot}', '')::bigint,
           CASE
           WHEN COALESCE(NULLIF(d.calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}', '')::bigint, 0) = 0 THEN 0
           ELSE (
             (
               COALESCE(NULLIF(d.calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}', '')::bigint, 0)
                 * (10000 - ROUND(COALESCE(version.hq_overhead_rate, 0.10) * 10000)::bigint)
                 * ROUND(COALESCE(version.partner_split_rate, 0.50) * 10000)::bigint
                 * 10000
               + (
                   10000::bigint * 10000
                   * (10000 + ROUND(COALESCE(version.vat_rate, 0.18) * 10000)::bigint)
                 ) / 2
             ) / (
               10000::bigint * 10000
               * (10000 + ROUND(COALESCE(version.vat_rate, 0.18) * 10000)::bigint)
             )
           )
         END
         ) AS ongoing_net
       FROM deals d
       LEFT JOIN agreement_versions pinned ON pinned.id = d.agreement_version_id
       LEFT JOIN LATERAL (
         SELECT v.vat_rate, v.hq_overhead_rate, v.partner_split_rate
         FROM agreement_versions v
         WHERE v.tenant_id = ${TENANT}
           AND v.valid_from <= d.deal_date
           AND (v.valid_to IS NULL OR v.valid_to >= d.deal_date)
         ORDER BY v.valid_from DESC
         LIMIT 1
       ) open_version ON pinned.id IS NULL
       CROSS JOIN LATERAL (
         SELECT
           COALESCE(pinned.vat_rate, open_version.vat_rate) AS vat_rate,
           COALESCE(pinned.hq_overhead_rate, open_version.hq_overhead_rate) AS hq_overhead_rate,
           COALESCE(pinned.partner_split_rate, open_version.partner_split_rate) AS partner_split_rate
       ) version
       LEFT JOIN LATERAL (
         SELECT
           d.id AS deal_id,
           SUM(cl.amount_agorot)::bigint AS gross,
           SUM(cl.net_agorot)::bigint AS net
         FROM commission_lines cl
         WHERE cl.deal_id = d.id
           AND cl.tenant_id = ${TENANT}
           AND cl.kind = 'scope'
       ) scope_line ON true
       LEFT JOIN LATERAL (
         SELECT SUM(cl.amount_agorot)::bigint AS gross, SUM(cl.net_agorot)::bigint AS net
         FROM commission_lines cl
         WHERE cl.deal_id = d.id
           AND cl.tenant_id = ${TENANT}
           AND cl.kind = 'trailing'
       ) trail ON true
       WHERE d.tenant_id = ${TENANT}
         AND d.deal_status <> 'CHURNED'
         AND d.deal_date >= $1::date
         AND d.deal_date < $2::date
     )
     SELECT
       m.id AS institution_id,
       m.name_he AS institution_name,
       COALESCE(SUM(parts.scope_gross), 0)::text AS scope_gross,
       COALESCE(SUM(parts.scope_net), 0)::text AS scope_net,
       COALESCE(SUM(parts.trailing_gross), 0)::text AS trailing_gross,
       COALESCE(SUM(parts.trailing_net), 0)::text AS trailing_net,
       COALESCE(SUM(parts.ongoing_gross), 0)::text AS ongoing_gross,
       COALESCE(SUM(parts.ongoing_net), 0)::text AS ongoing_net
     FROM deal_parts parts
     JOIN manufacturers m ON m.id = parts.manufacturer_id
     GROUP BY m.id, m.name_he
     ORDER BY m.name_he`,
    [bounds.start, bounds.end],
  );

  const mapped = rows.map((row) => {
    const parts = {
      scopeGross: BigInt(row.scope_gross),
      scopeNet: BigInt(row.scope_net),
      trailingGross: BigInt(row.trailing_gross),
      trailingNet: BigInt(row.trailing_net),
      ongoingGross: BigInt(row.ongoing_gross),
      ongoingNet: BigInt(row.ongoing_net),
    };
    return {
      institutionId: row.institution_id,
      institutionName: row.institution_name,
      ...money(parts),
    };
  });
  const parts = mapped.reduce(
    (sum, row) => ({
      scopeGross: add(sum.scopeGross, row.scopeGrossAgorot),
      scopeNet: add(sum.scopeNet, row.scopeNetAgorot),
      trailingGross: add(sum.trailingGross, row.trailingGrossAgorot),
      trailingNet: add(sum.trailingNet, row.trailingNetAgorot),
      ongoingGross: add(sum.ongoingGross, row.ongoingGrossAgorot),
      ongoingNet: add(sum.ongoingNet, row.ongoingNetAgorot),
    }),
    { scopeGross: 0n, scopeNet: 0n, trailingGross: 0n, trailingNet: 0n, ongoingGross: 0n, ongoingNet: 0n },
  );
  const totals = mapped.length > 0 ? money(parts) : emptyMoney();

  return {
    year,
    explanation: annualForecastExplanation(formatAgorotWords(BigInt(totals.totalNetAgorot)), String(year)),
    rows: mapped,
    totals,
  };
}

export function forecastShekels(agorot: string): number {
  const value = BigInt(agorot);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const number = Number(abs / 100n) + Number(abs % 100n) / 100;
  return negative ? -number : number;
}

export const forecastColumnLabels = [
  labels.forecast.institution,
  labels.forecast.scopeGross,
  labels.forecast.scopeNet,
  labels.forecast.trailingGross,
  labels.forecast.trailingNet,
  labels.forecast.ongoingGross,
  labels.forecast.ongoingNet,
  labels.forecast.totalGross,
  labels.forecast.totalNet,
] as const;
