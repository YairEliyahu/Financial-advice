import 'dotenv/config';
import pg from 'pg';
import type { Db } from '../src/db/transaction.js';
import { PILOT_TENANT_ID, applyAdvisorRates } from '../src/modules/settings/advisorRates.js';

class DryRun extends Error {}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const connectionString = process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('MIGRATION_DATABASE_URL or DATABASE_URL is required');
  }
  const pool = new pg.Pool({ connectionString });
  const client = await pool.connect();
  try {
    const database = await client.query<{ name: string }>(`SELECT current_database() AS name`);
    if (database.rows[0]?.name !== 'shadow_test') {
      throw new Error(`Refusing to seed rates on database ${database.rows[0]?.name ?? 'unknown'}. Expected shadow_test.`);
    }
    await client.query('GRANT shadow_app TO CURRENT_USER');
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [PILOT_TENANT_ID]);
    await client.query('SET LOCAL ROLE shadow_app');
    const exists = await client.query(`SELECT id FROM tenants WHERE id = $1`, [PILOT_TENANT_ID]);
    if (exists.rowCount === 0) {
      console.log(JSON.stringify({ tenantId: PILOT_TENANT_ID, found: false }, null, 2));
      await client.query('ROLLBACK');
      return;
    }
    const report = await applyAdvisorRates(client as unknown as Db);
    console.log(JSON.stringify({ tenantId: PILOT_TENANT_ID, mode: apply ? 'apply' : 'dry-run', ...report }, null, 2));
    if (!apply) throw new DryRun();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof DryRun) return;
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
