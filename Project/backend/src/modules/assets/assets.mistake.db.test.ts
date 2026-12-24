import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DomainError } from '../../domain/errors.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { shekelsToAgorot } from '../commission/money.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { jerusalemToday, jerusalemYearMonth } from '../dashboard/dates.js';
import { createClient } from '../clients/clients.service.js';
import { closeClientAsset, createClientAsset, forgetClientAsset, listClientAssets } from './assets.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('mistaken holding delete on shadow_test', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantA).catch(() => undefined);
    await purgeTenant(tenantB).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('hard-deletes a mistaken holding without reducing net raising, while redemption still does', async () => {
    let productId = '';
    let institutionId = '';
    await withOwnerTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'מחיקת טעות')`, [tenantA]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantA],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [randomUUID(), tenantA],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const ids = await queryRows<{ product_id: string; institution_id: string }>(
        db,
        `SELECT p.id AS product_id, m.id AS institution_id
         FROM products p, manufacturers m
         WHERE p.tenant_id = $1 AND p.name_he = 'חיסכון'
           AND m.tenant_id = $1 AND m.name_he = 'הפניקס'`,
        [tenantA],
      );
      productId = ids[0]?.product_id ?? '';
      institutionId = ids[0]?.institution_id ?? '';
    });
    expect(productId).not.toBe('');

    const client = await createClient(tenantA, {
      fullName: 'לקוח מחיקה',
      idNumber: `${Math.floor(100000000 + Math.random() * 899999999)}`,
    });
    const mistaken = await createClientAsset(tenantA, client.id, {
      productId,
      institutionId,
      variantId: null,
      trackName: null,
      managedByMe: true,
      openedOn: '2024-01-15',
      opening: { asOf: '2024-01-15', balanceAgorot: Number(shekelsToAgorot('280000')) },
    });
    const kept = await createClientAsset(tenantA, client.id, {
      productId,
      institutionId,
      variantId: null,
      trackName: null,
      managedByMe: true,
      openedOn: '2024-02-01',
      opening: { asOf: '2024-02-01', balanceAgorot: Number(shekelsToAgorot('100000')) },
    });

    const { year, month } = jerusalemYearMonth();
    const before = await dashboard(tenantA, year, month, 'month');
    const netBefore = before.board.kpis.find((item) => item.id === 'netRaise')?.value ?? 0;

    await forgetClientAsset(tenantA, mistaken.id);
    const afterDelete = await listClientAssets(tenantA, client.id);
    expect(afterDelete.assets.map((asset) => asset.id)).toEqual([kept.id]);
    expect(afterDelete.assets.some((asset) => asset.status === 'closed')).toBe(false);

    const remaining = await withTenantTransaction(tenantA, (db) =>
      queryRows<{ assets: number; balances: number }>(
        db,
        `SELECT
           (SELECT count(*)::int FROM client_assets WHERE id = $1) AS assets,
           (SELECT count(*)::int FROM client_asset_balances WHERE asset_id = $1) AS balances`,
        [mistaken.id],
      ),
    );
    expect(remaining[0]).toEqual({ assets: 0, balances: 0 });

    const afterMistake = await dashboard(tenantA, year, month, 'month');
    expect(afterMistake.board.kpis.find((item) => item.id === 'netRaise')?.value ?? 0).toBe(netBefore);

    await closeClientAsset(tenantA, kept.id, jerusalemToday());
    const closed = await listClientAssets(tenantA, client.id);
    expect(closed.assets.find((asset) => asset.id === kept.id)?.status).toBe('closed');
    const afterRedeem = await dashboard(tenantA, year, month, 'month');
    expect(afterRedeem.board.kpis.find((item) => item.id === 'netRaise')?.value ?? 0).toBe(netBefore - 100000);

    await withTenantTransaction(tenantB, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'טננט אחר')`, [tenantB]);
    });
    await expect(forgetClientAsset(tenantB, kept.id)).rejects.toBeInstanceOf(DomainError);
    const stillThere = await listClientAssets(tenantA, client.id);
    expect(stillThere.assets.find((asset) => asset.id === kept.id)?.status).toBe('closed');
  }, 30000);
});
