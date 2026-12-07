import pg from 'pg';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) throw new Error('E2E_DATABASE_URL is required');
  assertNotNeonHost(connectionString, 'E2E_DATABASE_URL');
  const databaseName = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (!/e2e|test/i.test(databaseName)) {
    throw new Error('E2E_DATABASE_URL database name must include "e2e" or "test"');
  }

  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_ID]);
    const product = await client.query<{ id: string }>(`SELECT id FROM products WHERE name_he = 'חיסכון' AND tenant_id = $1 LIMIT 1`, [
      TENANT_ID,
    ]);
    const phoenix = await client.query<{ id: string }>(
      `SELECT id FROM manufacturers WHERE name_he = 'הפניקס' AND tenant_id = $1 LIMIT 1`,
      [TENANT_ID],
    );
    const clal = await client.query<{ id: string }>(
      `SELECT id FROM manufacturers WHERE name_he = 'כלל' AND tenant_id = $1 LIMIT 1`,
      [TENANT_ID],
    );
    const first = await client.query<{ id: string }>(
      `SELECT id FROM clients WHERE full_name = 'לקוח בדיקה 1' AND tenant_id = $1 LIMIT 1`,
      [TENANT_ID],
    );
    const second = await client.query<{ id: string }>(
      `SELECT id FROM clients WHERE full_name = 'לקוח בדיקה 2' AND tenant_id = $1 LIMIT 1`,
      [TENANT_ID],
    );
    const productId = product.rows[0]?.id;
    const phoenixId = phoenix.rows[0]?.id;
    const clalId = clal.rows[0]?.id;
    const firstId = first.rows[0]?.id;
    const secondId = second.rows[0]?.id;
    if (!productId || !phoenixId || !clalId || !firstId || !secondId) {
      throw new Error('E2E_CATALOG');
    }
    await client.query(
      `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
       SELECT $1, $2, $3, $4, true, '2026-01-01'
       WHERE NOT EXISTS (
         SELECT 1 FROM client_assets
         WHERE tenant_id = $1 AND client_id = $2 AND product_id = $3 AND institution_id = $4 AND status = 'active'
       )`,
      [TENANT_ID, firstId, productId, phoenixId],
    );
    await client.query(
      `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
       SELECT $1, $2, $3, $4, true, '2026-01-01'
       WHERE NOT EXISTS (
         SELECT 1 FROM client_assets
         WHERE tenant_id = $1 AND client_id = $2 AND product_id = $3 AND institution_id = $4 AND status = 'active'
       )`,
      [TENANT_ID, secondId, productId, clalId],
    );
    await client.query('COMMIT');
    console.log('Dashboard holdings seeded for הפניקס and כלל.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
