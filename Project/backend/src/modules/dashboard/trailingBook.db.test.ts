import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { parseDecimal, trailingPocketAgorot } from '../commission/money.js';
import { loadTrailingBook, monthlyTrailingGrossAgorot } from './trailingBook.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('trailing book rows', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const product = randomUUID();
  const maker = randomUUID();
  const version = randomUUID();
  const activeClient = randomUUID();
  const archivedClient = randomUUID();
  const activeAsset = randomUUID();
  const archivedAsset = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    for (const tenant of [tenantA, tenantB]) {
      await withOwnerTenantTransaction(tenant, async (db) => {
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM tenants WHERE id = $1`, [tenant]);
      }).catch(() => undefined);
    }
    await closePool();
  });

  it('sums active holdings, drops archived clients, and hides the other tenant', async () => {
    await ensureRlsTester(getPool());
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'נפרעים א')`, [tenantA]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [maker, tenantA],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון')`, [product, tenantA]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [version, tenantA],
      );
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency
         ) VALUES ($1, $2, $3, 'trailing', 'percent', 0.004, 'aum', 'monthly')`,
        [tenantA, version, product],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES
         ($1, $3, 'פעיל', 'פעיל', 'ACTIVE'),
         ($2, $3, 'בארכיון', 'בארכיון', 'ACTIVE')`,
        [activeClient, archivedClient, tenantA],
      );
      await db.query(`UPDATE clients SET archived_at = now() WHERE id = $1`, [archivedClient]);
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
         ) VALUES
         ($1, $3, $4, $5, $6, true, 'active', '2026-01-01'),
         ($2, $3, $7, $5, $6, true, 'active', '2026-01-01')`,
        [activeAsset, archivedAsset, tenantA, activeClient, product, maker, archivedClient],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES
         ($1, $2, '2026-11-01', 10000000),
         ($1, $3, '2026-11-01', 90000000)`,
        [tenantA, activeAsset, archivedAsset],
      );
    });
    await withTenantTransaction(tenantB, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'נפרעים ב')`, [tenantB]);
    });

    const expected = Number(
      trailingPocketAgorot(
        monthlyTrailingGrossAgorot(10_000_000n, '0.004'),
        parseDecimal('0.18'),
        parseDecimal('0.10'),
      ),
    );

    const visible = await withTenantTransaction(tenantA, async (db) => {
      await db.query('SET LOCAL ROLE shadow_rls_tester');
      return loadTrailingBook(db, '2026-12-01', '2027-01-01');
    });
    expect(visible.monthlyNetAgorot).toBe(expected);
    expect(visible.missingRuleCount).toBe(0);

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query('SET LOCAL ROLE shadow_rls_tester');
      return loadTrailingBook(db, '2026-12-01', '2027-01-01');
    });
    expect(hidden.monthlyNetAgorot).toBe(0);

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE shadow_rls_tester');
      const bare = await loadTrailingBook(client, '2026-12-01', '2027-01-01');
      expect(bare.monthlyNetAgorot).toBe(0);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
