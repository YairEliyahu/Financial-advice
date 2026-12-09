import { assertLocalDatabase } from '../../../shared/refuseNeon.js';
import { deletionOrder } from '../../db/deletionOrder.js';
import { queryRows, withOwnerTenantTransaction } from '../db/transaction.js';

/** Deletes every row of a synthetic test tenant, children first. */
export async function purgeTenant(tenantId: string): Promise<void> {
  assertLocalDatabase(
    process.env.MIGRATION_DATABASE_URL?.trim() || process.env.TEST_DATABASE_URL?.trim(),
    'purgeTenant owner database',
  );
  await withOwnerTenantTransaction(tenantId, async (db) => {
    const tables = await queryRows<{ table_name: string }>(
      db,
      `SELECT c.table_name
       FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'`,
    );
    const edges = await queryRows<{ child: string; parent: string }>(
      db,
      `SELECT DISTINCT tc.table_name AS child, ccu.table_name AS parent
       FROM information_schema.table_constraints tc
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
       WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`,
    );
    const order = deletionOrder(
      tables.map((row) => row.table_name),
      edges,
    );
    for (const table of order) {
      await db.query(`DELETE FROM "${table}" WHERE tenant_id = $1`, [tenantId]);
    }
    await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
  });
}
