import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('deal and commission line row level security', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const clientId = randomUUID();
  const manufacturerId = randomUUID();
  const dealId = randomUUID();
  const lineId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]);
    }).catch(() => undefined);
    await closePool();
  });

  it('hides another tenant deals and commission lines, and refuses a cross-tenant insert', async () => {
    const pool = getPool();
    await ensureRlsTester(pool);
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת עסקאות')`, [tenantA]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'יצרן בדיקה', 'INSURANCE')`,
        [manufacturerId, tenantA],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח בדיקה', 'לקוח בדיקה', 'ACTIVE')`,
        [clientId, tenantA],
      );
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
           expected_gross_scope, expected_net_scope, deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, $4, 'SAVINGS', '2024-01-01', 1000, 100, 38.14, 'SUBMITTED', 'PENDING_INTAKE')`,
        [dealId, tenantA, clientId, manufacturerId],
      );
      await db.query(
        `INSERT INTO commission_lines (id, tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, $3, 'scope', 10000, 3814)`,
        [lineId, tenantA, dealId],
      );
    });

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const deals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals`);
      const lines = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM commission_lines`);
      const updated = await db.query(`UPDATE deals SET note = 'זר'`);
      return { deals: deals[0]?.count ?? 0, lines: lines[0]?.count ?? 0, updated: updated.rowCount ?? 0 };
    });
    expect(hidden).toEqual({ deals: 0, lines: 0, updated: 0 });

    await expect(
      withTenantTransaction(tenantB, async (db) => {
        await db.query(`SET LOCAL ROLE shadow_rls_tester`);
        await db.query(
          `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
           VALUES ($1, $2, 'trailing', 1, 1)`,
          [tenantA, dealId],
        );
      }),
    ).rejects.toThrow();
  }, 30000);
});
