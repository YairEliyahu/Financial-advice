import { progressLabel, quarterContaining } from '../../../../shared/quarter.js';
import { queryRows, type Db } from '../../db/transaction.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

export interface ActiveHoldingRow {
  asset_id: string;
  client_id: string;
  client_name: string;
  id_number_iv: string | null;
  id_number_ciphertext: string | null;
  id_number_auth_tag: string | null;
  id_number_hash: string | null;
  institution_name: string;
  product_name: string;
  policy_number: string | null;
  opened_on: string;
  balance_agorot: string | null;
  as_of: string | null;
}

export interface PortfolioProgress {
  key: string;
  title: string;
  start: string;
  end: string;
  updated: number;
  clients: number;
  /** Active products. The task closes only when this is above zero and every one has a snapshot. */
  products: number;
  updatedProducts: number;
  label: string;
  done: boolean;
}

const ACTIVE_CLIENT = `
  c.archived_at IS NULL
  AND c.merged_into_client_id IS NULL
  AND c.archive_reason IS DISTINCT FROM 'mistake'
`;

export async function listActiveHoldings(db: Db): Promise<ActiveHoldingRow[]> {
  return queryRows<ActiveHoldingRow>(
    db,
    `SELECT
       a.id AS asset_id,
       c.id AS client_id,
       c.full_name AS client_name,
       c.id_number_iv,
       c.id_number_ciphertext,
       c.id_number_auth_tag,
       c.id_number_hash,
       m.name_he AS institution_name,
       p.name_he AS product_name,
       a.policy_number,
       a.opened_on::text AS opened_on,
       latest.balance_agorot::text AS balance_agorot,
       latest.as_of::text AS as_of
     FROM client_assets a
     JOIN clients c ON c.id = a.client_id
     JOIN manufacturers m ON m.id = a.institution_id
     JOIN products p ON p.id = a.product_id
     LEFT JOIN LATERAL (
       SELECT b.balance_agorot, b.as_of
       FROM client_asset_balances b
       WHERE b.asset_id = a.id
       ORDER BY b.as_of DESC, b.created_at DESC
       LIMIT 1
     ) latest ON true
     WHERE a.status = 'active'
       AND a.tenant_id = ${TENANT}
       AND ${ACTIVE_CLIENT}
     ORDER BY c.full_name, m.name_he, p.name_he, a.policy_number NULLS FIRST, a.id`,
  );
}

export async function portfolioProgress(db: Db, today: string): Promise<PortfolioProgress> {
  const quarter = quarterContaining(today);
  const rows = await queryRows<{ clients: number; updated: number; products: number; updated_products: number }>(
    db,
    `WITH holdings AS (
       SELECT a.client_id,
              EXISTS (
                SELECT 1 FROM client_asset_balances b
                WHERE b.asset_id = a.id
                  AND b.as_of >= $1::date
                  AND b.as_of <= $2::date
              ) AS ready
       FROM client_assets a
       JOIN clients c ON c.id = a.client_id
       WHERE a.status = 'active'
         AND a.tenant_id = ${TENANT}
         AND ${ACTIVE_CLIENT}
     )
     SELECT
       count(*)::int AS products,
       count(*) FILTER (WHERE ready)::int AS updated_products,
       count(DISTINCT client_id)::int AS clients,
       count(DISTINCT client_id) FILTER (
         WHERE client_id IN (
           SELECT client_id FROM holdings GROUP BY client_id HAVING bool_and(ready)
         )
       )::int AS updated
     FROM holdings`,
    [quarter.start, quarter.end],
  );
  const clients = rows[0]?.clients ?? 0;
  const updated = rows[0]?.updated ?? 0;
  const products = rows[0]?.products ?? 0;
  const updatedProducts = rows[0]?.updated_products ?? 0;
  return {
    key: quarter.key,
    title: quarter.title,
    start: quarter.start,
    end: quarter.end,
    updated,
    clients,
    products,
    updatedProducts,
    label: progressLabel(updated, clients),
    done: products > 0 && updatedProducts === products,
  };
}

export async function syncPortfolioTask(db: Db, today: string): Promise<PortfolioProgress> {
  const progress = await portfolioProgress(db, today);
  await db.query(
    `INSERT INTO task_kinds (tenant_id, name_he, key, sort, active)
     SELECT ${TENANT}, 'עדכון תיקים', 'portfolio', 5, true
     WHERE ${TENANT} IS NOT NULL
     ON CONFLICT (tenant_id, key) DO NOTHING`,
  );
  await db.query(
    `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on, portfolio_quarter)
     SELECT ${TENANT}, NULL, k.id, $1, $2::date, $3
     FROM task_kinds k
     WHERE k.key = 'portfolio'
       AND k.tenant_id = ${TENANT}
     ON CONFLICT (tenant_id, portfolio_quarter) WHERE portfolio_quarter IS NOT NULL DO NOTHING`,
    [progress.title, progress.start, progress.key],
  );
  if (progress.done) {
    await db.query(
      `UPDATE tasks
       SET done_at = COALESCE(done_at, now())
       WHERE portfolio_quarter = $1
         AND tenant_id = ${TENANT}
         AND done_at IS NULL`,
      [progress.key],
    );
  } else {
    await db.query(
      `UPDATE tasks
       SET done_at = NULL
       WHERE portfolio_quarter = $1
         AND tenant_id = ${TENANT}
         AND done_at IS NOT NULL`,
      [progress.key],
    );
  }
  return progress;
}
