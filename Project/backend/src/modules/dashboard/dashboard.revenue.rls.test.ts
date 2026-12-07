import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('monthly revenue targets and balance history', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const clientId = randomUUID();
  const productId = randomUUID();
  const institutionId = randomUUID();
  const assetId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM monthly_revenue_targets WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]);
    }).catch(() => undefined);
    await closePool();
  });

  it('keeps a new balance date and isolates the revenue target', async () => {
    await ensureRlsTester();
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'יעד הכנסה')`, [tenantA]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'חברה', 'INSURANCE')`,
        [institutionId, tenantA],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he, active) VALUES ($1, $2, 'חיסכון', true)`, [productId, tenantA]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח', 'לקוח', 'ACTIVE')`,
        [clientId, tenantA],
      );
      await db.query(
        `INSERT INTO client_assets (id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on)
         VALUES ($1, $2, $3, $4, $5, true, 'active', '2026-01-01')`,
        [assetId, tenantA, clientId, productId, institutionId],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
         VALUES ($1, $2, '2026-01-01', 100000, 'reading'), ($1, $2, '2026-06-01', 250000, 'reading')`,
        [tenantA, assetId],
      );
      await db.query(
        `INSERT INTO monthly_revenue_targets (tenant_id, month, target_agorot) VALUES ($1, '2026-11-01', 500000)`,
        [tenantA],
      );
    });

    const history = await withTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM client_asset_balances WHERE asset_id = $1 AND as_of = '2026-06-01'`, [assetId]);
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
         VALUES ($1, $2, '2026-06-01', 240000, 'correction')`,
        [tenantA, assetId],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot)
         VALUES ($1, $2, '2026-09-01', 300000)`,
        [tenantA, assetId],
      );
      return queryRows<{ as_of: string; balance_agorot: string }>(
        db,
        `SELECT as_of::text, balance_agorot::text FROM client_asset_balances WHERE asset_id = $1 ORDER BY as_of`,
        [assetId],
      );
    });
    expect(history).toEqual([
      { as_of: '2026-01-01', balance_agorot: '100000' },
      { as_of: '2026-06-01', balance_agorot: '240000' },
      { as_of: '2026-09-01', balance_agorot: '300000' },
    ]);

    await expect(
      withTenantTransaction(tenantA, async (db) => {
        await db.query(`UPDATE client_asset_balances SET balance_agorot = 1 WHERE asset_id = $1 AND as_of = '2026-01-01'`, [assetId]);
      }),
    ).rejects.toThrow(/insert-only/);

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM monthly_revenue_targets`);
      return rows[0]?.count ?? 0;
    });
    expect(hidden).toBe(0);

    const role = await withTenantTransaction(tenantA, async (db) => {
      const rows = await queryRows<{ role: string }>(db, `SELECT current_user AS role`);
      return rows[0]?.role ?? '';
    });
    expect(role).toBe('shadow_app');
  });
});
