import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { agorotToNumeric, parseDecimal, perMillionGrossAgorot, percentGrossAgorot, scopeNetAgorot, shekelsToAgorot } from '../commission/money.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { jerusalemToday, jerusalemYearMonth } from '../dashboard/dates.js';
import { quoteTrailingNetAgorot } from '../dashboard/trailingBook.js';
import { absorbDeal, createDeal } from './deals.service.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

function netScope(baseShekels: string, perMillion: string): string {
  const gross = perMillionGrossAgorot(shekelsToAgorot(baseShekels), perMillion);
  return agorotToNumeric(scopeNetAgorot(gross, parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18')));
}

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('top-up into an existing product on shadow_test', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();
  const assetId = randomUUID();
  const perMillion = '7000';

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('adds 50,000 to the 200,000 holding once, and prices scope on 50,000 only', async () => {
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'הפקדה למוצר קיים')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מור', 'INVESTMENT_HOUSE')`,
        [randomUUID(), tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const ids = await queryRows<{ product_id: string; institution_id: string; version_id: string }>(
        db,
        `SELECT p.id AS product_id, m.id AS institution_id, v.id AS version_id
         FROM products p, manufacturers m, agreement_versions v
         WHERE p.tenant_id = $1 AND p.name_he = 'גמל להשקעה'
           AND m.tenant_id = $1 AND m.name_he = 'מור'
           AND v.tenant_id = $1 AND v.valid_to IS NULL`,
        [tenantId],
      );
      const row = ids[0];
      if (!row) throw new Error('CATALOG');
      await applyAdvisorRates(db);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח הפקדה', 'לקוח הפקדה', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, policy_number, managed_by_me, status, opened_on
         ) VALUES ($1, $2, $3, $4, $5, '44821', true, 'active', '2024-01-15')`,
        [assetId, tenantId, clientId, row.product_id, row.institution_id],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
         VALUES ($1, $2, '2024-06-01', $3, 'import')`,
        [tenantId, assetId, shekelsToAgorot('200000').toString()],
      );
    });

    const onDeposit = netScope('50000', perMillion);
    const onWhole = netScope('250000', perMillion);
    const created = await createDeal(tenantId, {
      clientId,
      assetId,
      productId: (
        await withTenantTransaction(tenantId, async (db) =>
          queryRows<{ id: string }>(db, `SELECT product_id AS id FROM client_assets WHERE id = $1`, [assetId]),
        )
      )[0]!.id,
      manufacturerId: (
        await withTenantTransaction(tenantId, async (db) =>
          queryRows<{ id: string }>(db, `SELECT institution_id AS id FROM client_assets WHERE id = $1`, [assetId]),
        )
      )[0]!.id,
      dealDate: '2026-12-01',
      depositType: 'one_time',
      oneTimeAmount: '50000',
      aumAmount: '50000',
      topUp: true,
    });
    const closed = await absorbDeal(tenantId, created.id, { depositType: 'one_time', oneTimeAmount: '50000' });
    const again = await absorbDeal(tenantId, created.id, { depositType: 'one_time', oneTimeAmount: '50000' });

    const holdings = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ asset_id: string; as_of: string; balance: string }>(
        db,
        `SELECT b.asset_id::text, b.as_of::text, b.balance_agorot::text AS balance
         FROM client_asset_balances b
         JOIN client_assets a ON a.id = b.asset_id
         WHERE a.tenant_id = $1 AND a.client_id = $2
         ORDER BY b.as_of`,
        [tenantId, clientId],
      ),
    );
    const assets = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets WHERE client_id = $1`, [clientId]),
    );
    const { year, month } = jerusalemYearMonth();
    const board = await dashboard(tenantId, year, month, 'month');
    const aum = board.cards.find((card) => card.id === 'aum')?.value;
    const salary = board.cards.find((card) => card.id === 'baseSalary')?.value;
    const salaryOnWhole = await withTenantTransaction(tenantId, async (db) => {
      const ids = await queryRows<{ product_id: string; institution_id: string }>(
        db,
        `SELECT product_id, institution_id FROM client_assets WHERE id = $1`,
        [assetId],
      );
      return quoteTrailingNetAgorot(db, {
        productId: ids[0]!.product_id,
        institutionId: ids[0]!.institution_id,
        balanceAgorot: shekelsToAgorot('250000'),
      });
    });

    expect({
      scopeNet: closed.recognizedNetScopeText,
      onDeposit,
      onWhole,
      secondClose: again.dealStatus,
      assetCount: assets[0]?.count,
      snapshots: holdings,
      linkedAsset: closed.assetId,
      aum,
      salaryShekels: salary,
      salaryOn250000: salaryOnWhole == null ? null : Number(salaryOnWhole) / 100,
      today: jerusalemToday(),
    }).toEqual({
      scopeNet: onDeposit,
      onDeposit,
      onWhole,
      secondClose: 'ABSORBED',
      assetCount: 1,
      snapshots: [
        { asset_id: assetId, as_of: '2024-06-01', balance: shekelsToAgorot('200000').toString() },
        { asset_id: assetId, as_of: jerusalemToday(), balance: shekelsToAgorot('250000').toString() },
      ],
      linkedAsset: assetId,
      aum: 250000,
      salaryShekels: salaryOnWhole == null ? null : Number(salaryOnWhole) / 100,
      salaryOn250000: salaryOnWhole == null ? null : Number(salaryOnWhole) / 100,
      today: jerusalemToday(),
    });
    expect(onDeposit).toBe('133.47');
    expect(onDeposit).not.toBe(onWhole);
    expect(percentGrossAgorot(shekelsToAgorot('250000'), '0.0030', null)).toBeGreaterThan(0n);
  });

  it('tops up a pension monthly deposit on the added amount only, and refuses a bank product', async () => {
    const pensionTenant = randomUUID();
    const pensionClient = randomUUID();
    const pensionAsset = randomUUID();
    try {
      const seeded = await withOwnerTenantTransaction(pensionTenant, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'הפקדה חודשית לפנסיה')`, [pensionTenant]);
        await db.query(
          `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
           VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
          [randomUUID(), pensionTenant],
        );
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מור', 'INVESTMENT_HOUSE')`,
          [randomUUID(), pensionTenant],
        );
        await db.query(`SELECT seed_settings_for_current_tenant()`);
        const ids = await queryRows<{ product_id: string; variant_id: string; institution_id: string; bank_id: string }>(
          db,
          `SELECT p.id AS product_id, v.id AS variant_id, m.id AS institution_id, bank.id AS bank_id
           FROM products p
           JOIN product_variants v ON v.product_id = p.id AND v.name_he = 'הפקדות שוטפות'
           JOIN manufacturers m ON m.tenant_id = p.tenant_id AND m.name_he = 'מור'
           JOIN manufacturers bank ON bank.tenant_id = p.tenant_id AND bank.outside_system
           WHERE p.tenant_id = $1 AND p.name_he = 'פנסיה'`,
          [pensionTenant],
        );
        const row = ids[0];
        if (!row) throw new Error('PENSION_CATALOG');
        await db.query(
          `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
           VALUES ($1, $2, 'לקוח פנסיה', 'לקוח פנסיה', 'ACTIVE')`,
          [pensionClient, pensionTenant],
        );
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, variant_id, institution_id, policy_number, managed_by_me, status, opened_on
           ) VALUES ($1, $2, $3, $4, $5, $6, '900', true, 'active', '2024-01-15')`,
          [pensionAsset, pensionTenant, pensionClient, row.product_id, row.variant_id, row.institution_id],
        );
        await db.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, monthly_deposit_agorot, source)
           VALUES ($1, $2, '2024-06-01', $3, $4, 'import')`,
          [pensionTenant, pensionAsset, shekelsToAgorot('100000').toString(), shekelsToAgorot('2000').toString()],
        );
        const bankAsset = randomUUID();
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
           ) VALUES ($1, $2, $3, $4, $5, false, 'active', '2024-01-15')`,
          [bankAsset, pensionTenant, pensionClient, row.product_id, row.bank_id],
        );
        return { ...row, bankAsset };
      });
      const created = await createDeal(pensionTenant, {
        clientId: pensionClient,
        assetId: pensionAsset,
        productId: seeded.product_id,
        variantId: seeded.variant_id,
        manufacturerId: seeded.institution_id,
        dealDate: '2026-12-01',
        depositType: 'monthly',
        monthlyDeposit: '1000',
        aumAmount: '0',
        topUp: true,
      });
      const closed = await absorbDeal(pensionTenant, created.id, { depositType: 'monthly', monthlyDeposit: '1000' });
      const snapshots = await withTenantTransaction(pensionTenant, (db) =>
        queryRows<{ as_of: string; balance: string; monthly: string | null }>(
          db,
          `SELECT as_of::text, balance_agorot::text AS balance, monthly_deposit_agorot::text AS monthly
           FROM client_asset_balances WHERE asset_id = $1 ORDER BY as_of`,
          [pensionAsset],
        ),
      );
      const ongoing = await withTenantTransaction(pensionTenant, (db) =>
        queryRows<{ gross: string | null }>(
          db,
          `SELECT calculation_snapshot->'amounts'->>'ongoingAnnualGrossAgorot' AS gross FROM deals WHERE id = $1`,
          [created.id],
        ),
      );
      const assets = await withTenantTransaction(pensionTenant, (db) =>
        queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets WHERE client_id = $1`, [pensionClient]),
      );
      expect(assets[0]?.count).toBe(2);
      expect(closed.recognizedNetScopeText).toBe('0.00');
      expect(ongoing[0]?.gross).toBe(percentGrossAgorot(shekelsToAgorot('12000'), '0.07', null).toString());
      expect(ongoing[0]?.gross).not.toBe(percentGrossAgorot(shekelsToAgorot('36000'), '0.07', null).toString());
      expect(snapshots).toEqual([
        { as_of: '2024-06-01', balance: shekelsToAgorot('100000').toString(), monthly: shekelsToAgorot('2000').toString() },
        {
          as_of: jerusalemToday(),
          balance: shekelsToAgorot('100000').toString(),
          monthly: shekelsToAgorot('3000').toString(),
        },
      ]);
      await expect(
        createDeal(pensionTenant, {
          clientId: pensionClient,
          assetId: seeded.bankAsset,
          productId: seeded.product_id,
          manufacturerId: seeded.bank_id,
          dealDate: '2026-12-01',
          depositType: 'monthly',
          monthlyDeposit: '1000',
          aumAmount: '0',
          topUp: true,
        }),
      ).rejects.toMatchObject({ code: 'OUTSIDE_ASSET' });
    } finally {
      await purgeTenant(pensionTenant).catch(() => undefined);
    }
  });

  it('absorbs a top-up onto the same holding and writes scope on that asset', async () => {
    const topTenant = randomUUID();
    const topClient = randomUUID();
    const topAsset = randomUUID();
    try {
      const ids = await withOwnerTenantTransaction(topTenant, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'הפקדה מיידית')`, [topTenant]);
        await db.query(
          `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
           VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
          [randomUUID(), topTenant],
        );
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מור', 'INVESTMENT_HOUSE')`,
          [randomUUID(), topTenant],
        );
        await db.query(`SELECT seed_settings_for_current_tenant()`);
        await applyAdvisorRates(db);
        const catalog = await queryRows<{ product_id: string; institution_id: string }>(
          db,
          `SELECT p.id AS product_id, m.id AS institution_id
           FROM products p, manufacturers m
           WHERE p.tenant_id = $1 AND p.name_he = 'גמל להשקעה'
             AND m.tenant_id = $1 AND m.name_he = 'מור'`,
          [topTenant],
        );
        const row = catalog[0];
        if (!row) throw new Error('CATALOG');
        await db.query(
          `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
           VALUES ($1, $2, 'לקוח הפקדה מיידית', 'לקוח הפקדה מיידית', 'ACTIVE')`,
          [topClient, topTenant],
        );
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
           ) VALUES ($1, $2, $3, $4, $5, true, 'active', '2024-01-15')`,
          [topAsset, topTenant, topClient, row.product_id, row.institution_id],
        );
        await db.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
           VALUES ($1, $2, '2024-06-01', $3, 'import')`,
          [topTenant, topAsset, shekelsToAgorot('200000').toString()],
        );
        return row;
      });

      const created = await createDeal(
        topTenant,
        {
          clientId: topClient,
          assetId: topAsset,
          productId: ids.product_id,
          manufacturerId: ids.institution_id,
          dealDate: jerusalemToday(),
          depositType: 'one_time',
          oneTimeAmount: '50000',
          aumAmount: '50000',
          topUp: true,
        },
        undefined,
        { absorbImmediately: true },
      );
      expect(created.assetId).toBe(topAsset);
      expect(created.dealStatus).toBe('ABSORBED');

      const snapshot = await withTenantTransaction(topTenant, (db) =>
        queryRows<{ balance: string; scope_asset: string | null }>(
          db,
          `SELECT b.balance_agorot::text AS balance, d.asset_id::text AS scope_asset
           FROM client_asset_balances b
           JOIN deals d ON d.asset_id = b.asset_id
           JOIN commission_lines c ON c.deal_id = d.id AND c.kind = 'scope'
           WHERE b.asset_id = $1
           ORDER BY b.as_of DESC
           LIMIT 1`,
          [topAsset],
        ),
      );
      expect(snapshot[0]?.balance).toBe(shekelsToAgorot('250000').toString());
      expect(snapshot[0]?.scope_asset).toBe(topAsset);
    } finally {
      await purgeTenant(topTenant).catch(() => undefined);
    }
  });
});
