import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { closeClientAsset } from '../assets/assets.service.js';
import { createClient, updateClient } from './clients.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('client form products', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const versionId = randomUUID();
  let savingsId = '';
  let phoenixId = '';
  let existingAssetId = '';

  beforeAll(async () => {
    if (!databaseUrl) return;
    await ensureRlsTester(getPool());
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'טננט מוצרים')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      for (const maker of [
        ['הפניקס', 'INSURANCE'],
        ['כלל', 'INSURANCE'],
      ] as const) {
        await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`, [
          randomUUID(),
          tenantId,
          maker[0],
          maker[1],
        ]);
      }
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2090-01-01', 0.17, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      const products = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [tenantId]);
      const makers = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      savingsId = products[0]?.id ?? '';
      phoenixId = makers[0]?.id ?? '';
    });
  }, 30000);

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM expected_deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tasks WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_activity WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('saves an existing product with no scope commission', async () => {
    const client = await createClient(tenantId, {
      fullName: 'לקוח מוצר קיים',
      idNumber: '900100001',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'E-1',
          balanceAgorot: 10_000_000,
          joinedOn: '2024-01-15',
          newGathering: false,
        },
      ],
    });
    const rows = await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string; opened_on: string }>(
        db,
        `SELECT id, opened_on::text FROM client_assets WHERE client_id = $1`,
        [client.id],
      );
      const deals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals WHERE client_id = $1`, [client.id]);
      const scope = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM commission_lines WHERE kind = 'scope' AND deal_id IN (SELECT id FROM deals WHERE client_id = $1)`,
        [client.id],
      );
      return { assets, deals: deals[0]?.count ?? 0, scope: scope[0]?.count ?? 0 };
    });
    existingAssetId = rows.assets[0]?.id ?? '';
    expect(rows.assets).toHaveLength(1);
    expect(rows.assets[0]?.opened_on.slice(0, 10)).toBe('2024-01-15');
    expect(rows.deals).toBe(0);
    expect(rows.scope).toBe(0);
  }, 30000);

  it('creates scope commission for a new gathering on the agreement that covers the deal date', async () => {
    const client = await createClient(tenantId, {
      fullName: 'לקוח גיוס חדש',
      idNumber: '900100002',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'N-1',
          balanceAgorot: 100_000_000,
          oneTimeDepositAgorot: 100_000_000,
          joinedOn: '2024-06-01',
          newGathering: true,
        },
      ],
    });
    const deal = await withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ deal_date: string; agreement_version_id: string; net_agorot: string; clawbacks: number }>(
        db,
        `SELECT d.deal_date::text, d.agreement_version_id, cl.net_agorot::text,
                (SELECT count(*)::int FROM commission_lines cb WHERE cb.deal_id = d.id AND cb.kind = 'clawback') AS clawbacks
         FROM deals d
         JOIN commission_lines cl ON cl.deal_id = d.id AND cl.kind = 'scope'
         WHERE d.client_id = $1`,
        [client.id],
      );
      return rows[0] ?? null;
    });
    expect(deal).not.toBeNull();
    expect(deal?.deal_date.slice(0, 10)).toBe('2024-06-01');
    expect(deal?.agreement_version_id).toBe(versionId);
    expect(deal?.net_agorot).toBe('381356');
    expect(deal?.clawbacks).toBe(0);
  }, 30000);

  it('updates a balance without creating a deal', async () => {
    const before = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals WHERE tenant_id = $1`, [tenantId]),
    );
    const client = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE tenant_id = $1 AND full_name = 'לקוח מוצר קיים'`, [tenantId]),
    );
    await updateClient(tenantId, client[0]!.id, {
      products: [
        {
          assetId: existingAssetId,
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'E-1',
          balanceAgorot: 20_000_000,
          joinedOn: '2024-01-15',
          newGathering: true,
        },
      ],
    });
    const after = await withTenantTransaction(tenantId, async (db) => {
      const deals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals WHERE tenant_id = $1`, [tenantId]);
      const readings = await queryRows<{ as_of: string; balance_agorot: string }>(
        db,
        `SELECT as_of::text, balance_agorot::text FROM client_asset_balances WHERE asset_id = $1 ORDER BY as_of`,
        [existingAssetId],
      );
      return { deals: deals[0]?.count ?? 0, readings };
    });
    expect(after.deals).toBe(before[0]?.count ?? 0);
    expect(after.readings.map((row) => row.balance_agorot)).toEqual(['10000000', '20000000']);
  }, 30000);

  it('rolls the whole client back when one product row is invalid', async () => {
    await expect(
      createClient(tenantId, {
        fullName: 'לקוח שנכשל',
        idNumber: '900100003',
        products: [
          {
            institutionId: phoenixId,
            productId: savingsId,
            policyNumber: 'OK-1',
            balanceAgorot: 1_000,
            newGathering: false,
          },
          {
            institutionId: phoenixId,
            productId: randomUUID(),
            policyNumber: 'BAD-1',
            balanceAgorot: 1_000,
            newGathering: false,
          },
        ],
      }),
    ).rejects.toMatchObject({
      name: 'ProductRowsError',
      rows: [{ index: 1, message: 'המוצר לא נמצא בהגדרות' }],
    });
    const left = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients WHERE full_name = 'לקוח שנכשל'`),
    );
    const assets = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets WHERE policy_number = 'OK-1'`),
    );
    expect(left[0]?.count).toBe(0);
    expect(assets[0]?.count).toBe(0);
  }, 30000);

  it('hides the products from another tenant', async () => {
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const assets = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets`);
      const deals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals`);
      return { assets: assets[0]?.count ?? 0, deals: deals[0]?.count ?? 0 };
    });
    expect(hidden).toEqual({ assets: 0, deals: 0 });
  }, 30000);

  it('claws back only a new gathering, never an existing product', async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`UPDATE tenants SET clawback_enabled = true WHERE id = $1`, [tenantId]);
      await db.query(
        `INSERT INTO clawback_rules (tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope)
         SELECT $1, $2, 12, 1, 0, 12, 'savings'
         WHERE NOT EXISTS (
           SELECT 1 FROM clawback_rules
           WHERE agreement_version_id = $2 AND product_scope = 'savings' AND from_month = 0 AND institution_id IS NULL
         )`,
        [tenantId, versionId],
      );
    });

    const existing = await createClient(tenantId, {
      fullName: 'לקוח מוצר קיים בלי קלאוובק',
      idNumber: '900100004',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'KEEP-1',
          balanceAgorot: 50_000_000,
          joinedOn: '2026-08-01',
          newGathering: false,
        },
      ],
    });
    const existingAsset = await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE client_id = $1`, [existing.id]);
      const kind = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE name_he = 'כסף חדש'`, []);
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id,
           deal_date, expected_amount, expected_gross_scope, expected_net_scope,
           deal_status, reconciliation_status, agreement_version_id
         ) VALUES ($1, $2, $3, 'SAVINGS', $4, $5, '2026-08-01', 1000000, 10000, 3813.56, 'ABSORBED', 'MATCHED', $6)`,
        [tenantId, existing.id, phoenixId, savingsId, kind[0]?.id ?? null, versionId],
      );
      const deal = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deals WHERE client_id = $1 AND asset_id IS NULL`,
        [existing.id],
      );
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, 'scope', 1000000, 381356)`,
        [tenantId, deal[0]!.id],
      );
      return assets[0]!.id;
    });
    await closeClientAsset(tenantId, existingAsset, '2026-12-01');
    const existingClawbacks = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM commission_lines WHERE kind = 'clawback' AND deal_id IN (SELECT id FROM deals WHERE client_id = $1)`,
        [existing.id],
      ),
    );
    expect(existingClawbacks[0]?.count).toBe(0);

    const recruited = await createClient(tenantId, {
      fullName: 'לקוח גיוס עם קלאוובק',
      idNumber: '900100005',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'NEW-CB',
          balanceAgorot: 100_000_000,
          oneTimeDepositAgorot: 100_000_000,
          joinedOn: '2026-08-01',
          newGathering: true,
        },
      ],
    });
    const recruitedAsset = await withTenantTransaction(tenantId, async (db) => {
      await db.query(`UPDATE deals SET deal_status = 'ABSORBED' WHERE client_id = $1`, [recruited.id]);
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE client_id = $1`, [recruited.id]);
      return assets[0]!.id;
    });
    await closeClientAsset(tenantId, recruitedAsset, '2026-12-01');
    const recruitedClawbacks = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM commission_lines WHERE kind = 'clawback' AND voided_at IS NULL AND deal_id IN (SELECT id FROM deals WHERE client_id = $1)`,
        [recruited.id],
      ),
    );
    expect(recruitedClawbacks[0]?.count).toBe(1);
  }, 30000);
});
