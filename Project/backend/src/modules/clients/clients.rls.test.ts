import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { queryRows, withTenantTransaction } from '../../db/transaction.js';

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)('clients row level security', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const clientId = randomUUID();
  const batchId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM client_import_lines WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM client_import_batches WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM review_name_patterns WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]);
    }).catch(() => undefined);
    await closePool();
  });

  it('gives another tenant an empty client list, import history, and review patterns', async () => {
    const pool = getPool();
    await pool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shadow_rls_tester') THEN
          CREATE ROLE shadow_rls_tester NOLOGIN NOBYPASSRLS;
        END IF;
      END $$
    `);
    await pool.query(`GRANT USAGE ON SCHEMA public TO shadow_rls_tester`);
    await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO shadow_rls_tester`);
    await pool.query(`GRANT shadow_rls_tester TO CURRENT_USER`);

    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, $2)`, [tenantA, 'בדיקת לקוחות']);
      await db.query(`SELECT seed_client_review_patterns_for_current_tenant()`);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, $3, $3, 'ACTIVE')`,
        [clientId, tenantA, 'לקוח בדיקה'],
      );
      await db.query(
        `INSERT INTO client_import_batches (
           id, tenant_id, content_hash, file_name, total_rows, unique_clients, merged_count,
           skipped_count, needs_review_count, created_count, reused_count
         ) VALUES ($1, $2, $3, $4, 1, 1, 0, 0, 0, 1, 0)`,
        [batchId, tenantA, randomUUID(), 'בדיקה.xlsx'],
      );
      await db.query(
        `INSERT INTO client_import_lines (tenant_id, batch_id, line_number, raw_name, normalized_name, client_id)
         VALUES ($1, $2, 2, $3, $3, $4)`,
        [tenantA, batchId, 'לקוח בדיקה', clientId],
      );
    });

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const clients = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients`);
      const batches = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_import_batches`);
      const lines = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_import_lines`);
      const patterns = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM review_name_patterns`);
      return {
        clients: clients[0]?.count ?? 0,
        batches: batches[0]?.count ?? 0,
        lines: lines[0]?.count ?? 0,
        patterns: patterns[0]?.count ?? 0,
      };
    });

    expect(hidden).toEqual({ clients: 0, batches: 0, lines: 0, patterns: 0 });
  }, 30000);
});
