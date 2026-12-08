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
    throw new Error('Refusing to change a database whose name does not include e2e or test');
  }
  process.env.DATABASE_URL = connectionString;
  const seed = JSON.parse(readFileSync(path.resolve(here, '../../frontend/e2e/.auth/seed.json'), 'utf8')) as {
    tenantId: string;
  };
  const { closePool } = await import('../src/db/pool.js');
  const { withTenantTransaction } = await import('../src/db/transaction.js');

  await withTenantTransaction(seed.tenantId, async (db) => {
    await db.query(
      `UPDATE clients SET last_contact_on = CURRENT_DATE WHERE full_name = 'לקוח בדיקה 1'`,
    );
    await db.query(
      `UPDATE clients SET last_contact_on = CURRENT_DATE - interval '7 months' WHERE full_name = 'לקוח בדיקה 2'`,
    );
    const product = await db.query<{ id: string }>(`SELECT id FROM products WHERE name_he = 'חיסכון' AND tenant_id = $1 LIMIT 1`, [seed.tenantId]);
    const clal = await db.query<{ id: string }>(`SELECT id FROM manufacturers WHERE name_he = 'כלל' AND tenant_id = $1 LIMIT 1`, [seed.tenantId]);
    const second = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name = 'לקוח בדיקה 2' LIMIT 1`);
    if (!product.rows[0] || !clal.rows[0] || !second.rows[0]) throw new Error('E2E_CATALOG');
    await db.query(
      `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
       SELECT $1, $2, $3, $4, true, '2026-01-01'
       WHERE NOT EXISTS (
         SELECT 1 FROM client_assets WHERE client_id = $2 AND institution_id = $4 AND product_id = $3
       )`,
      [seed.tenantId, second.rows[0].id, product.rows[0].id, clal.rows[0].id],
    );
    const asset = await db.query<{ id: string }>(
      `SELECT id FROM client_assets WHERE client_id = $1 AND institution_id = $2 LIMIT 1`,
      [second.rows[0].id, clal.rows[0].id],
    );
    const assetId = asset.rows[0]?.id;
    if (!assetId) throw new Error('E2E_ASSET');
    await db.query(
      `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot)
       VALUES ($1, $2, '2026-01-10', 5000000)
       ON CONFLICT (asset_id, as_of) DO UPDATE SET balance_agorot = EXCLUDED.balance_agorot`,
      [seed.tenantId, assetId],
    );
  });
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
