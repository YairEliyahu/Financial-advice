import { queryRows, type Db } from '../../db/transaction.js';

export type PortfolioDimension = 'company' | 'product';

export interface PortfolioGroupRow {
  id: string;
  name: string;
  amountAgorot: number;
  clientCount: number;
  holdingCount: number;
}

export interface PortfolioTotals {
  amountAgorot: number;
  clientCount: number;
  holdingCount: number;
}

export interface BirthdayClientRow {
  id: string;
  fullName: string;
  phone: string | null;
  birthDate: string;
}

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

const HOLDINGS = `
WITH holdings AS (
  SELECT
    a.id,
    a.client_id,
    a.product_id,
    p.name_he AS product_name,
    COALESCE(m.merged_into_manufacturer_id, m.id) AS company_id,
    canon.name_he AS company_name,
    COALESCE(latest.balance_agorot, 0)::bigint AS balance_agorot
  FROM client_assets a
  JOIN clients c ON c.id = a.client_id
  JOIN products p ON p.id = a.product_id
  JOIN manufacturers m ON m.id = a.institution_id
  JOIN manufacturers canon ON canon.id = COALESCE(m.merged_into_manufacturer_id, m.id)
  LEFT JOIN LATERAL (
    SELECT b.balance_agorot
    FROM client_asset_balances b
    WHERE b.asset_id = a.id
      AND b.tenant_id = ${TENANT}
    ORDER BY b.as_of DESC, b.created_at DESC
    LIMIT 1
  ) latest ON true
  WHERE a.tenant_id = ${TENANT}
    AND c.tenant_id = ${TENANT}
    AND a.status = 'active'
    AND a.closed_on IS NULL
    AND c.archived_at IS NULL
    AND c.merged_into_client_id IS NULL
    AND ($1::uuid IS NULL OR COALESCE(m.merged_into_manufacturer_id, m.id) = $1)
    AND ($2::uuid IS NULL OR a.product_id = $2)
)
`;

function agorot(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new Error('BAD_AGOROT');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error('BAD_AGOROT');
  }
  return parsed;
}

export async function portfolioGroups(
  db: Db,
  filter: { companyId: string | null; productId: string | null; dimension: PortfolioDimension },
): Promise<{ rows: PortfolioGroupRow[]; totals: PortfolioTotals }> {
  const params = [filter.companyId, filter.productId];
  const grouped = await queryRows<{
    id: string;
    name: string;
    amount_agorot: string;
    client_count: number;
    holding_count: number;
  }>(
    db,
    `${HOLDINGS}
     SELECT
       CASE WHEN $3 = 'product' THEN product_id ELSE company_id END AS id,
       CASE WHEN $3 = 'product' THEN product_name ELSE company_name END AS name,
       SUM(balance_agorot)::text AS amount_agorot,
       COUNT(DISTINCT client_id)::int AS client_count,
       COUNT(*)::int AS holding_count
     FROM holdings
     GROUP BY 1, 2
     ORDER BY SUM(balance_agorot) DESC, 2 ASC`,
    [...params, filter.dimension],
  );
  const totals = await queryRows<{ amount_agorot: string; client_count: number; holding_count: number }>(
    db,
    `${HOLDINGS}
     SELECT
       COALESCE(SUM(balance_agorot), 0)::text AS amount_agorot,
       COUNT(DISTINCT client_id)::int AS client_count,
       COUNT(*)::int AS holding_count
     FROM holdings`,
    params,
  );
  const total = totals[0];
  return {
    rows: grouped.map((row) => ({
      id: row.id,
      name: row.name,
      amountAgorot: agorot(row.amount_agorot),
      clientCount: row.client_count,
      holdingCount: row.holding_count,
    })),
    totals: {
      amountAgorot: agorot(total?.amount_agorot ?? '0'),
      clientCount: total?.client_count ?? 0,
      holdingCount: total?.holding_count ?? 0,
    },
  };
}

export async function birthdayClients(db: Db): Promise<BirthdayClientRow[]> {
  const rows = await queryRows<{ id: string; full_name: string; phone: string | null; birth_date: string }>(
    db,
    `SELECT id, full_name, phone, birth_date::text AS birth_date
     FROM clients
     WHERE tenant_id = ${TENANT}
       AND archived_at IS NULL
       AND merged_into_client_id IS NULL
       AND birth_date IS NOT NULL`,
  );
  return rows.map((row) => ({
    id: row.id,
    fullName: row.full_name,
    phone: row.phone,
    birthDate: row.birth_date.slice(0, 10),
  }));
}
