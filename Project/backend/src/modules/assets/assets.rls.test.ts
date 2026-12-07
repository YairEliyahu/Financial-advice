import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('client asset row level security', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const clientId = randomUUID();
  const productId = randomUUID();
  const institutionId = randomUUID();
  const assetId = randomUUID();
  const balanceId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]);
    }).catch(() => undefined);
    await closePool();
  });

  it('hides another tenant assets and balances, and refuses to overwrite a balance row', async () => {
    const pool = getPool();
    await ensureRlsTester(pool);

    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, $2)`, [tenantA, 'בדיקת נכסים']);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, 'INSURANCE')`,
        [institutionId, tenantA, 'חברה לבדיקה'],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he, active) VALUES ($1, $2, $3, true)`, [
        productId,
        tenantA,
        'פנסיה בדיקה',
      ]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, $3, $3, 'ACTIVE')`,
        [clientId, tenantA, 'לקוח נכסים'],
      );
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
         ) VALUES ($1, $2, $3, $4, $5, true, 'active', '2026-01-01')`,
        [assetId, tenantA, clientId, productId, institutionId],
      );
      await db.query(
        `INSERT INTO client_asset_balances (id, tenant_id, asset_id, as_of, balance_agorot, monthly_deposit_agorot)
         VALUES ($1, $2, $3, '2026-01-01', 500000, 10000)`,
        [balanceId, tenantA, assetId],
      );
    });

    await expect(
      withTenantTransaction(tenantA, async (db) => {
        await db.query(`UPDATE client_asset_balances SET balance_agorot = 1 WHERE id = $1`, [balanceId]);
      }),
    ).rejects.toThrow(/insert-only/);

    const kept = await withTenantTransaction(tenantA, async (db) => {
      const rows = await queryRows<{ balance_agorot: string }>(
        db,
        `SELECT balance_agorot::text FROM client_asset_balances WHERE id = $1`,
        [balanceId],
      );
      return rows[0]?.balance_agorot ?? null;
    });
    expect(kept).toBe('500000');

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const assets = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets`);
      const balances = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_asset_balances`);
      return { assets: assets[0]?.count ?? 0, balances: balances[0]?.count ?? 0 };
    });
    expect(hidden).toEqual({ assets: 0, balances: 0 });
  }, 30000);
});
