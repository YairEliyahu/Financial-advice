import { labels } from '../../../../shared/labels.js';
import { annualForecastExplanation } from '../../../../shared/explanations.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { formatAgorot, formatAgorotWords, parseDecimal, roundDiv } from '../commission/money.js';
import { jerusalemYearMonth, monthBounds, yearBounds } from '../dashboard/dates.js';
import { memoKeys, memoized } from '../dashboard/dashboard.memo.js';
import { loadTrailingInstitutions } from '../dashboard/trailingBook.js';

export interface ForecastMoney {
  scopeNetAgorot: string;
  scopeInvoiceAgorot: string;
  trailingNetAgorot: string;
  trailingInvoiceAgorot: string;
  totalNetAgorot: string;
  totalInvoiceAgorot: string;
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

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

/** Invoice including VAT is the advisor's net pocket times (1 + VAT), never agency gross. */
export function invoiceFromNetAgorot(netAgorot: bigint, vatRate: string): bigint {
  const vat = parseDecimal(vatRate);
  return roundDiv(netAgorot * (vat.den + vat.num), vat.den);
}

export function vatMultiplierLabel(vatRate: string): string {
  const vat = parseDecimal(vatRate);
  const hundredths = roundDiv((vat.den + vat.num) * 100n, vat.den);
  const whole = hundredths / 100n;
  const fraction = hundredths % 100n;
  if (fraction === 0n) return whole.toString();
  if (fraction % 10n === 0n) return `${whole}.${(fraction / 10n).toString()}`;
  return `${whole}.${fraction.toString().padStart(2, '0')}`;
}

/**
 * Book month for the selected year: the current month while that year is underway,
 * December once the year has ended, January if it has not started.
 * January and December of the same open year therefore share one annual pace.
 */
export function trailingSnapshotBounds(year: number, now = new Date()): { start: string; end: string } {
  const current = jerusalemYearMonth(now);
  if (year < current.year) return monthBounds(year, 12);
  if (year > current.year) return monthBounds(year, 1);
  return monthBounds(current.year, current.month);
}

function money(scopeNet: bigint, trailingNet: bigint, vatRate: string): ForecastMoney {
  const totalNet = scopeNet + trailingNet;
  return {
    scopeNetAgorot: scopeNet.toString(),
    scopeInvoiceAgorot: invoiceFromNetAgorot(scopeNet, vatRate).toString(),
    trailingNetAgorot: trailingNet.toString(),
    trailingInvoiceAgorot: invoiceFromNetAgorot(trailingNet, vatRate).toString(),
    totalNetAgorot: totalNet.toString(),
    totalInvoiceAgorot: invoiceFromNetAgorot(totalNet, vatRate).toString(),
  };
}

function emptyMoney(): ForecastMoney {
  return money(0n, 0n, '0.18');
}

export function formatForecastAmount(agorot: string): string {
  return `${formatAgorot(BigInt(agorot))} ₪`;
}

interface ScopeRow {
  institution_id: string;
  institution_name: string;
  scope_net: string;
}

interface VatRow {
  vat_rate: string | null;
}

export async function loadAnnualForecast(db: Db, year: number): Promise<AnnualForecast> {
  const bounds = yearBounds(year);
  const snapshot = trailingSnapshotBounds(year);
  const trailing = await loadTrailingInstitutions(db, snapshot.start, snapshot.end);
  const scopeRows = await memoized(memoKeys.forecastScope(year), () => queryRows<ScopeRow>(
      db,
      `SELECT
         m.id::text AS institution_id,
         m.name_he AS institution_name,
         COALESCE(SUM(
           CASE
             WHEN scope_line.net_agorot IS NOT NULL THEN scope_line.net_agorot
             ELSE ROUND(COALESCE(d.recognized_net_scope, 0) * 100)::bigint
           END
         ), 0)::text AS scope_net
       FROM deals d
       JOIN clients c ON c.id = d.client_id
         AND c.tenant_id = ${TENANT}
         AND c.archive_reason IS DISTINCT FROM 'mistake'
       JOIN manufacturers m ON m.id = d.manufacturer_id
         AND m.tenant_id = ${TENANT}
         AND (
           NOT m.outside_system
           OR EXISTS (
             SELECT 1 FROM products structured_product
             WHERE structured_product.id = d.product_id AND structured_product.name_he = 'מוצר מובנה'
           )
         )
       LEFT JOIN LATERAL (
         SELECT SUM(cl.net_agorot)::bigint AS net_agorot
         FROM commission_lines cl
         WHERE cl.deal_id = d.id
           AND cl.tenant_id = ${TENANT}
           AND cl.kind = 'scope'
           AND cl.voided_at IS NULL
       ) scope_line ON true
       WHERE d.tenant_id = ${TENANT}
         AND d.deal_status = 'ABSORBED'
         AND d.absorbed_on >= $1::date
         AND d.absorbed_on < $2::date
       GROUP BY m.id, m.name_he`,
      [bounds.start, bounds.end],
    ));
  const vatRows = await memoized(memoKeys.forecastVat, () => queryRows<VatRow>(
      db,
      `SELECT vat_rate::text AS vat_rate
       FROM agreement_versions
       WHERE tenant_id = ${TENANT}
         AND valid_to IS NULL
       ORDER BY valid_from DESC
       LIMIT 1`,
    ));

  const vatRate = vatRows[0]?.vat_rate && vatRows[0].vat_rate.trim() !== '' ? vatRows[0].vat_rate : '0.18';
  const byId = new Map<string, { name: string; scopeNet: bigint; trailingNet: bigint; hasBalance: boolean }>();

  for (const institution of trailing) {
    byId.set(institution.institutionId, {
      name: institution.institutionName,
      scopeNet: 0n,
      trailingNet: institution.monthlyNetAgorot * 12n,
      hasBalance: institution.hasBalance,
    });
  }
  for (const row of scopeRows) {
    const current = byId.get(row.institution_id) ?? {
      name: row.institution_name,
      scopeNet: 0n,
      trailingNet: 0n,
      hasBalance: false,
    };
    current.scopeNet += BigInt(row.scope_net);
    current.name = row.institution_name;
    byId.set(row.institution_id, current);
  }

  const rows: ForecastRow[] = [...byId.entries()]
    .filter(([, row]) => row.hasBalance || row.scopeNet !== 0n || row.trailingNet !== 0n)
    .map(([institutionId, row]) => ({
      institutionId,
      institutionName: row.name,
      ...money(row.scopeNet, row.trailingNet, vatRate),
    }))
    .sort((left, right) => {
      const net = BigInt(right.totalNetAgorot) - BigInt(left.totalNetAgorot);
      if (net !== 0n) return net > 0n ? 1 : -1;
      return left.institutionName.localeCompare(right.institutionName, 'he');
    });

  let scopeNet = 0n;
  let trailingNet = 0n;
  for (const row of rows) {
    scopeNet += BigInt(row.scopeNetAgorot);
    trailingNet += BigInt(row.trailingNetAgorot);
  }
  const totals = rows.length > 0 ? money(scopeNet, trailingNet, vatRate) : emptyMoney();

  return {
    year,
    explanation: annualForecastExplanation(
      formatAgorotWords(BigInt(totals.totalNetAgorot)),
      String(year),
      vatMultiplierLabel(vatRate),
    ),
    rows,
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
  labels.forecast.scopeNet,
  labels.forecast.scopeInvoice,
  labels.forecast.trailingAnnualNet,
  labels.forecast.trailingAnnualInvoice,
  labels.forecast.totalNet,
  labels.forecast.totalInvoice,
] as const;
