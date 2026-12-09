import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { assertNotNeonHost } from '../../../../shared/refuseNeon.js';
import { assertClientResetTarget, confirmTenantFromArgv, resetTenantClients } from '../../../db/resetTenantClients.js';
import { clientDataTables } from './resetTenantClients.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, queryRows, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
if (databaseUrl) assertNotNeonHost(databaseUrl, 'TEST_DATABASE_URL');
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, '')) : '';
const localShadow = databaseName === 'shadow_test';

describe('client reset refuses a non-local database without the production opt-in', () => {
  it('requires the tenant uuid, and SEED_TARGET=production off shadow_test', () => {
    expect(() =>
      assertClientResetTarget({ databaseName: 'neondb', host: 'ep-example.neon.tech', seedTarget: undefined, confirmTenant: undefined }),
    ).toThrow(/--confirm-tenant=<uuid> is required/);
    const tenant = '11111111-1111-4111-8111-111111111111';
    expect(() =>
      assertClientResetTarget({ databaseName: 'neondb', host: 'ep-example.neon.tech', seedTarget: undefined, confirmTenant: tenant }),
    ).toThrow(/SEED_TARGET=production/);
    expect(
      assertClientResetTarget({ databaseName: 'neondb', host: 'ep-example.neon.tech', seedTarget: 'production', confirmTenant: tenant }),
    ).toBe(tenant);
    expect(assertClientResetTarget({ databaseName: 'shadow_test', host: '127.0.0.1', seedTarget: undefined, confirmTenant: tenant })).toBe(tenant);
    expect(() => confirmTenantFromArgv(['node', `--confirm-tenant=${tenant}`, `--confirm-tenant=${tenant}`])).toThrow(/once/);
  });

  it('orders client tables children first and leaves the catalog out', () => {
    const order = clientDataTables([
      { child: 'deals', parent: 'clients' },
      { child: 'commission_lines', parent: 'deals' },
      { child: 'client_asset_balances', parent: 'client_assets' },
      { child: 'client_assets', parent: 'clients' },
      { child: 'deals', parent: 'agreement_versions' },
      { child: 'rate_rules', parent: 'agreement_versions' },
      { child: 'products', parent: 'tenants' },
    ]);
    expect(order.indexOf('commission_lines')).toBeLessThan(order.indexOf('deals'));
    expect(order.indexOf('client_asset_balances')).toBeLessThan(order.indexOf('client_assets'));
    expect(order.indexOf('deals')).toBeLessThan(order.indexOf('clients'));
    expect(order).not.toContain('rate_rules');
    expect(order).not.toContain('products');
    expect(order).not.toContain('agreement_versions');
  });
});

describe.skipIf(!databaseUrl || !localShadow)('client reset on shadow_test', () => {
  const target = randomUUID();
  const other = randomUUID();
  const bare = randomUUID();

  afterAll(async () => {
    if (!databaseUrl || !localShadow) return;
    for (const tenant of [target, other, bare]) await purgeTenant(tenant).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  async function seed(tenantId: string, withAgreement: boolean): Promise<void> {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'איפוס בדיקה')`, [tenantId]);
      const maker = randomUUID();
      const product = randomUUID();
      const clientId = randomUUID();
      const assetId = randomUUID();
      const dealId = randomUUID();
      const scopeId = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [maker, tenantId],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון')`, [product, tenantId]);
      if (withAgreement) {
        await db.query(
          `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
           VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
          [randomUUID(), tenantId],
        );
      }
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח איפוס', 'לקוח איפוס', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, policy_number, managed_by_me, status, opened_on
         ) VALUES ($1, $2, $3, $4, $5, 'POL-1', true, 'active', '2026-01-01')`,
        [assetId, tenantId, clientId, product, maker],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
         VALUES ($1, $2, '2026-10-15', 1000000, 'reading')`,
        [tenantId, assetId],
      );
      await db.query(
        `INSERT INTO deals (id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount, deal_status, reconciliation_status)
         VALUES ($1, $2, $3, $4, 'SAVINGS', '2026-06-01', 1000, 'SUBMITTED', 'PENDING_INTAKE')`,
        [dealId, tenantId, clientId, maker],
      );
      await db.query(
        `INSERT INTO commission_lines (id, tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, $3, 'scope', 1000, 800)`,
        [scopeId, tenantId, dealId],
      );
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot, source_line_id, clawback_snapshot)
         VALUES ($1, $2, 'clawback', -100, -80, $3, '{"kept":false}'::jsonb)`,
        [tenantId, dealId, scopeId],
      );
      await db.query(
        `INSERT INTO expected_deals (tenant_id, client_id, company_id, product_type, deposit_kind, expected_amount_agorot, expected_date)
         VALUES ($1, $2, $3, 'SAVINGS', 'one_time', 5000, '2026-12-01')`,
        [tenantId, clientId, maker],
      );
      await db.query(
        `INSERT INTO sales_follow_ups (tenant_id, client_id, meeting_on, potential_agorot) VALUES ($1, $2, '2026-12-01', 1000)`,
        [tenantId, clientId],
      );
      await db.query(
        `INSERT INTO client_activity (tenant_id, client_id, kind, label_he) VALUES ($1, $2, 'archived', 'ארכיון')`,
        [tenantId, clientId],
      );
      const kind = randomUUID();
      await db.query(
        `INSERT INTO task_kinds (id, tenant_id, name_he, key, sort, active) VALUES ($1, $2, 'עדכון תיקים', 'portfolio', 5, true)`,
        [kind, tenantId],
      );
      await db.query(
        `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on) VALUES ($1, $2, $3, 'שיחה', '2026-12-01')`,
        [tenantId, clientId, kind],
      );
      await db.query(
        `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on, portfolio_quarter, done_at)
         VALUES ($1, NULL, $2, 'עדכון תיקים – רבעון 4/2026', '2026-10-01', '2026-Q4', now())`,
        [tenantId, kind],
      );
    });
  }

  async function counts(tenantId: string): Promise<{ clients: number; products: number; versions: number; portfolio: number; openQuarter: number }> {
    return withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ clients: number; products: number; versions: number; portfolio: number; open_quarter: number }>(
        db,
        `SELECT
           (SELECT count(*)::int FROM clients) AS clients,
           (SELECT count(*)::int FROM products) AS products,
           (SELECT count(*)::int FROM agreement_versions) AS versions,
           (SELECT count(*)::int FROM tasks WHERE portfolio_quarter IS NOT NULL) AS portfolio,
           (SELECT count(*)::int FROM tasks WHERE portfolio_quarter IS NOT NULL AND done_at IS NULL) AS open_quarter`,
      );
      const row = rows[0];
      return {
        clients: row?.clients ?? 0,
        products: row?.products ?? 0,
        versions: row?.versions ?? 0,
        portfolio: row?.portfolio ?? 0,
        openQuarter: row?.open_quarter ?? 0,
      };
    });
  }

  it('dry-run changes nothing, apply resets one tenant, and a second apply deletes nothing', async () => {
    await seed(target, true);
    await seed(other, true);
    await seed(bare, false);
    const argv = ['node', 'resetTenantClients.ts', `--confirm-tenant=${target}`];

    await expect(
      resetTenantClients({ argv: ['node', 'resetTenantClients.ts', `--confirm-tenant=${bare}`], connectionString: databaseUrl }),
    ).rejects.toThrow(/no agreement version/);
    expect((await counts(bare)).clients).toBe(1);

    const before = await counts(target);
    const otherBefore = await counts(other);
    const preview = await resetTenantClients({ argv, connectionString: databaseUrl });
    expect(preview.mode).toBe('dry-run');
    expect(preview.tables.find((row) => row.table === 'clients')?.rows).toBe(1);
    expect(preview.tables.find((row) => row.table === 'commission_lines')?.rows).toBe(2);
    expect(preview.tables.map((row) => row.table)).toEqual(
      expect.arrayContaining(['commission_lines', 'deals', 'client_asset_balances', 'client_assets', 'clients', 'tasks', 'expected_deals', 'sales_follow_ups', 'client_activity']),
    );
    const names = preview.tables.map((row) => row.table);
    expect(names.indexOf('commission_lines')).toBeLessThan(names.indexOf('deals'));
    expect(names.indexOf('deals')).toBeLessThan(names.indexOf('clients'));
    expect(names.indexOf('client_asset_balances')).toBeLessThan(names.indexOf('client_assets'));
    expect(preview.tables.find((row) => row.table === 'tasks')?.rows).toBe(1);
    expect(await counts(target)).toEqual(before);
    expect(await counts(other)).toEqual(otherBefore);

    const applied = await resetTenantClients({ argv, apply: true, connectionString: databaseUrl });
    expect(applied.tables.find((row) => row.table === 'clients')?.rows).toBe(1);
    const after = await counts(target);
    expect(after.clients).toBe(0);
    expect(after.products).toBe(before.products);
    expect(after.versions).toBe(1);
    expect(after.portfolio).toBeGreaterThan(0);
    expect(after.openQuarter).toBe(after.portfolio);
    expect(await counts(other)).toEqual(otherBefore);

    const again = await resetTenantClients({ argv, apply: true, connectionString: databaseUrl });
    expect(again.tables.every((row) => row.rows === 0)).toBe(true);
    expect(await counts(target)).toEqual(after);
    expect(await counts(other)).toEqual(otherBefore);
  });
});
