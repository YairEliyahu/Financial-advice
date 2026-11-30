import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { queryRows, withTenantTransaction } from '../../db/transaction.js';

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)('settings row level security', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const versionId = randomUUID();

  afterAll(async () => {
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]);
    }).catch(() => undefined);
    await closePool();
  });

  it('does not let one tenant read another tenant products, rates, or decisions', async () => {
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
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, $2)`, [tenantA, 'בדיקת בידוד']);
      await db.query(
        `INSERT INTO agreement_versions (
           id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate
         ) VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantA],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
    });

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const products = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM products`);
      const rates = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM rate_rules`);
      const decisions = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM rule_decisions`);
      return {
        products: products[0]?.count ?? 0,
        rates: rates[0]?.count ?? 0,
        decisions: decisions[0]?.count ?? 0,
      };
    });

    expect(hidden).toEqual({ products: 0, rates: 0, decisions: 0 });
  }, 30000);
});
