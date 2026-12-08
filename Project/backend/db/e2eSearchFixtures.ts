import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';

const here = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) throw new Error('E2E_DATABASE_URL is required');
  assertNotNeonHost(connectionString, 'E2E_DATABASE_URL');
  const databaseName = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (!/e2e|test/i.test(databaseName)) {
    throw new Error('Refusing to reset a database whose name does not include e2e or test');
  }
  process.env.DATABASE_URL = connectionString;
  const seed = JSON.parse(readFileSync(path.resolve(here, '../../frontend/e2e/.auth/seed.json'), 'utf8')) as {
    tenantId: string;
  };
  const { closePool } = await import('../src/db/pool.js');
  const { withTenantTransaction } = await import('../src/db/transaction.js');

  await withTenantTransaction(seed.tenantId, async (db) => {
    await db.query(`DELETE FROM client_asset_balances`);
    await db.query(`DELETE FROM client_assets`);
    const product = await db.query<{ id: string }>(`SELECT id FROM products WHERE name_he = 'חיסכון' AND tenant_id = $1 LIMIT 1`, [seed.tenantId]);
    const phoenix = await db.query<{ id: string }>(
      `SELECT id FROM manufacturers WHERE name_he = 'הפניקס' AND merged_into_manufacturer_id IS NULL AND tenant_id = $1 LIMIT 1`,
      [seed.tenantId],
    );
    const clal = await db.query<{ id: string }>(`SELECT id FROM manufacturers WHERE name_he = 'כלל' AND tenant_id = $1 LIMIT 1`, [seed.tenantId]);
    const ruth = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name = 'רותי חיפוש' LIMIT 1`);
    const first = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name = 'לקוח בדיקה 1' LIMIT 1`);
    const second = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name = 'לקוח בדיקה 2' LIMIT 1`);
    const productId = product.rows[0]?.id;
    const phoenixId = phoenix.rows[0]?.id;
    if (!productId || !phoenixId || !clal.rows[0] || !ruth.rows[0] || !first.rows[0] || !second.rows[0]) {
      throw new Error('E2E_CATALOG');
    }
    await db.query(
      `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
       VALUES ($1, $2, $3, $4, true, '2026-01-01'),
              ($1, $5, $3, $4, true, '2026-01-01'),
              ($1, $6, $3, $7, true, '2026-01-01')`,
      [seed.tenantId, first.rows[0].id, productId, phoenixId, ruth.rows[0].id, second.rows[0].id, clal.rows[0].id],
    );
  });
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
