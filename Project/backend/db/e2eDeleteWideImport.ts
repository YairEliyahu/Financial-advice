import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLocalDatabase } from '../../shared/refuseNeon.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const SYNTHETIC_PREFIX = 'סינתטי ';
const CREATED_INSTITUTION = 'איילון';
const ADDED_PRODUCT = 'מוצר מנוהל';

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) throw new Error('E2E_DATABASE_URL is required');
  assertLocalDatabase(connectionString, 'E2E_DATABASE_URL');
  const databaseName = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (!/e2e|test/i.test(databaseName)) {
    throw new Error('Refusing to delete from a database whose name does not include e2e or test');
  }
  process.env.DATABASE_URL = connectionString;
  const seed = JSON.parse(readFileSync(path.resolve(here, '../../frontend/e2e/.auth/seed.json'), 'utf8')) as {
    tenantId: string;
  };
  const { closePool } = await import('../src/db/pool.js');
  const { withTenantTransaction } = await import('../src/db/transaction.js');
  await withTenantTransaction(seed.tenantId, async (db) => {
    const clients = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name LIKE $1`, [`${SYNTHETIC_PREFIX}%`]);
    const ids = clients.rows.map((row) => row.id);
    if (ids.length > 0) {
      await db.query(`DELETE FROM client_activity WHERE client_id = ANY($1::uuid[])`, [ids]);
      await db.query(
        `DELETE FROM client_asset_balances WHERE asset_id IN (SELECT id FROM client_assets WHERE client_id = ANY($1::uuid[]))`,
        [ids],
      );
      await db.query(`DELETE FROM commission_lines WHERE deal_id IN (SELECT id FROM deals WHERE client_id = ANY($1::uuid[]))`, [ids]);
      await db.query(`DELETE FROM deals WHERE client_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM client_assets WHERE client_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM clients WHERE id = ANY($1::uuid[])`, [ids]);
    }
    await db.query(`DELETE FROM manufacturers WHERE name_he = $1`, [CREATED_INSTITUTION]);
    await db.query(`DELETE FROM products WHERE name_he = $1`, [ADDED_PRODUCT]);
  });
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
