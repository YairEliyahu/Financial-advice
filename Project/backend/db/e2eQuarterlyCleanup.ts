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
  if (!/e2e|test/i.test(databaseName)) throw new Error('Refusing to clean a database whose name does not include e2e or test');
  const seed = JSON.parse(readFileSync(path.resolve(here, '../../frontend/e2e/.auth/seed.json'), 'utf8')) as { tenantId: string };
  const { closePool } = await import('../src/db/pool.js');
  const { withTenantTransaction } = await import('../src/db/transaction.js');
  process.env.DATABASE_URL = connectionString;
  await withTenantTransaction(seed.tenantId, async (db) => {
    await db.query(
      `DELETE FROM client_asset_balances
       WHERE asset_id IN (
         SELECT a.id FROM client_assets a
         JOIN clients c ON c.id = a.client_id
         WHERE c.full_name LIKE 'רבעון סינתטי%'
       )`,
    );
    await db.query(
      `DELETE FROM client_assets
       WHERE client_id IN (SELECT id FROM clients WHERE full_name LIKE 'רבעון סינתטי%')`,
    );
    await db.query(`DELETE FROM clients WHERE full_name LIKE 'רבעון סינתטי%'`);
    // The quarter task is created once and closed when every client is updated (0 of 0 counts), so an
    // earlier spec can leave it closed; the next task list recreates it from the current holdings.
    await db.query(`DELETE FROM tasks WHERE portfolio_quarter IS NOT NULL`);
  });
  console.log('Removed synthetic quarterly clients and the quarter task.');
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
