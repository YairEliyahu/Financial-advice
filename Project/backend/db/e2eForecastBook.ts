import pg from 'pg';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const PORTFOLIO_DEAL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const SAVINGS_DEAL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) throw new Error('E2E_DATABASE_URL is required');
  assertNotNeonHost(connectionString, 'E2E_DATABASE_URL');
  const databaseName = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (databaseName === 'shadow_test') {
    throw new Error('This Playwright fixture must not write the shadow_test database');
  }
  if (!/e2e|test/i.test(databaseName)) {
    throw new Error('E2E_DATABASE_URL database name must include "e2e" or "test"');
  }

  const year = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Jerusalem', year: 'numeric' }).format(new Date());
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [TENANT_ID]);
    const product = await client.query<{ id: string }>(
      `SELECT id FROM products WHERE name_he = 'חיסכון' AND tenant_id = $1 LIMIT 1`,
      [TENANT_ID],
    );
    const makers = await client.query<{ id: string; name_he: string }>(
      `SELECT id, name_he FROM manufacturers
       WHERE tenant_id = $1 AND name_he IN ('הפניקס', 'כלל', 'אלטשולר שחם')`,
      [TENANT_ID],
    );
    const clients = await client.query<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM clients
       WHERE tenant_id = $1 AND full_name IN ('לקוח בדיקה 1', 'לקוח בדיקה 2')`,
      [TENANT_ID],
    );
    const productId = product.rows[0]?.id;
    const byMaker = new Map(makers.rows.map((row) => [row.name_he, row.id]));
    const byClient = new Map(clients.rows.map((row) => [row.full_name, row.id]));
    const phoenix = byMaker.get('הפניקס');
    const clal = byMaker.get('כלל');
    const altshuler = byMaker.get('אלטשולר שחם');
    const first = byClient.get('לקוח בדיקה 1');
    const second = byClient.get('לקוח בדיקה 2');
    if (!productId || !phoenix || !clal || !altshuler || !first || !second) {
      throw new Error('E2E_CATALOG');
    }

    const holdings: Array<[string, string, string]> = [
      [first, phoenix, '25000000'],
      [second, clal, '18000000'],
      [first, altshuler, '12000000'],
    ];
    for (const [clientId, makerId, balance] of holdings) {
      await client.query(
        `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
         SELECT $1, $2, $3, $4, true, '2020-01-01'
         WHERE NOT EXISTS (
           SELECT 1 FROM client_assets
           WHERE tenant_id = $1 AND client_id = $2 AND product_id = $3 AND institution_id = $4 AND status = 'active'
         )`,
        [TENANT_ID, clientId, productId, makerId],
      );
      await client.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot)
         SELECT $1, a.id, '2020-06-01', $2
         FROM client_assets a
         WHERE a.tenant_id = $1 AND a.client_id = $3 AND a.institution_id = $4 AND a.status = 'active'
           AND NOT EXISTS (
             SELECT 1 FROM client_asset_balances b WHERE b.asset_id = a.id AND b.as_of = '2020-06-01'
           )`,
        [TENANT_ID, balance, clientId, makerId],
      );
    }

    await client.query(
      `INSERT INTO deals (
         id, tenant_id, client_id, manufacturer_id, product_type, deal_date, absorbed_on,
         expected_amount, actual_amount, recognized_net_scope,
         enters_aum, deal_status, reconciliation_status
       ) VALUES
         ($1, $2, $3, $4, 'PORTFOLIO_MANAGEMENT', $7, $7, 10000, 10000, 513.00, true, 'ABSORBED', 'MATCHED'),
         ($5, $2, $6, $8, 'SAVINGS', $7, $7, 8000, 8000, 200.00, true, 'ABSORBED', 'MATCHED')
       ON CONFLICT (id) DO NOTHING`,
      [PORTFOLIO_DEAL, TENANT_ID, first, phoenix, SAVINGS_DEAL, second, `${year}-06-15`, clal],
    );

    await client.query('COMMIT');
    console.log('Forecast book seeded for three institutions.');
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
