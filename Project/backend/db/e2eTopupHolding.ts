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
    throw new Error('Refusing to seed a database whose name does not include e2e or test');
  }
  process.env.DATABASE_URL = connectionString;

  const seed = JSON.parse(readFileSync(path.resolve(here, '../../frontend/e2e/.auth/seed.json'), 'utf8')) as {
    tenantId: string;
  };
  const { closePool } = await import('../src/db/pool.js');
  const { withTenantTransaction } = await import('../src/db/transaction.js');

  await withTenantTransaction(seed.tenantId, async (db) => {
    const client = await db.query<{ id: string }>(
      `SELECT id FROM clients WHERE tenant_id = $1 AND full_name = 'לקוח בדיקה 1' LIMIT 1`,
      [seed.tenantId],
    );
    const product = await db.query<{ id: string }>(
      `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון' LIMIT 1`,
      [seed.tenantId],
    );
    const house = await db.query<{ id: string }>(
      `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס' LIMIT 1`,
      [seed.tenantId],
    );
    const clientId = client.rows[0]?.id;
    const productId = product.rows[0]?.id;
    const institutionId = house.rows[0]?.id;
    if (!clientId || !productId || !institutionId) throw new Error('E2E_TOPUP_CATALOG');
    await db.query(
      `INSERT INTO client_assets (
         tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
       )
       SELECT $1, $2, $3, $4, true, 'active', '2026-01-01'
       WHERE NOT EXISTS (
         SELECT 1 FROM client_assets
         WHERE tenant_id = $1 AND client_id = $2 AND product_id = $3 AND institution_id = $4 AND status = 'active'
       )`,
      [seed.tenantId, clientId, productId, institutionId],
    );
  });

  console.log('E2E top-up holding ready for לקוח בדיקה 1.');
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
