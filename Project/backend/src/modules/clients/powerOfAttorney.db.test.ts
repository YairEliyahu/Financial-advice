import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { createClientAsset, listClientAssets, updateClientAsset } from '../assets/assets.service.js';
import { parseDecimal, trailingPocketAgorot } from '../commission/money.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { loadTrailingBook, monthlyTrailingGrossAgorot, quoteTrailingNetAgorot } from '../dashboard/trailingBook.js';
import { createClient, updateClient } from './clients.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('power of attorney holdings on shadow_test', () => {
  const tenantId = randomUUID();
  const bookTenant = randomUUID();

  beforeAll(async () => {
    const sql = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/032_power_of_attorney.sql'),
      'utf8',
    );
    const pool = new pg.Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock(842010)');
      await client.query(sql);
      await client.query(sql);
      const flags = await client.query<{ rls: boolean; forced: boolean }>(
        `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'client_assets'`,
      );
      expect(flags.rows[0]).toMatchObject({ rls: true, forced: true });
    } finally {
      await client.query('SELECT pg_advisory_unlock(842010)').catch(() => undefined);
      client.release();
      await pool.end();
    }
  });

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await purgeTenant(bookTenant).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('stores ייפוי כוח on create and update, with no scope and no clawback', async () => {
    let insurerId = '';
    let houseId = '';
    let savingsId = '';
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'טננט ייפוי')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`, [
        randomUUID(),
        tenantId,
      ]);
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'אנליסט', 'INVESTMENT_HOUSE')`, [
        randomUUID(),
        tenantId,
      ]);
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const products = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [tenantId]);
      const insurer = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      const house = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'אנליסט'`, [tenantId]);
      savingsId = products[0]?.id ?? '';
      insurerId = insurer[0]?.id ?? '';
      houseId = house[0]?.id ?? '';
    });
    expect(savingsId).not.toBe('');

    const client = await createClient(tenantId, {
      fullName: 'בדיקת ייפוי',
      idNumber: `${Math.floor(100000000 + Math.random() * 899999999)}`,
      products: [
        {
          institutionId: insurerId,
          productId: savingsId,
          policyNumber: 'POA-INS',
          balanceAgorot: 10_000_000,
          oneTimeDepositAgorot: 10_000_000,
          joinedOn: '2024-01-15',
          newGathering: true,
          powerOfAttorney: true,
        },
      ],
    });

    const listed = await listClientAssets(tenantId, client.id);
    const saved = listed.assets.find((asset) => asset.policyNumber === 'POA-INS');
    expect(saved?.powerOfAttorney).toBe(true);

    const counts = await withTenantTransaction(tenantId, async (db) => {
      const deals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals WHERE client_id = $1`, [client.id]);
      const scope = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM commission_lines WHERE kind = 'scope' AND deal_id IN (SELECT id FROM deals WHERE client_id = $1)`,
        [client.id],
      );
      const clawback = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM commission_lines WHERE kind = 'clawback' AND deal_id IN (SELECT id FROM deals WHERE client_id = $1)`,
        [client.id],
      );
      return { deals: deals[0]?.count ?? 0, scope: scope[0]?.count ?? 0, clawback: clawback[0]?.count ?? 0 };
    });
    expect(counts).toEqual({ deals: 0, scope: 0, clawback: 0 });

    await updateClient(tenantId, client.id, {
      products: [
        {
          assetId: saved?.id ?? '',
          institutionId: insurerId,
          productId: savingsId,
          policyNumber: 'POA-INS',
          balanceAgorot: 10_000_000,
          joinedOn: '2024-01-15',
          powerOfAttorney: false,
        },
      ],
    });
    const cleared = await listClientAssets(tenantId, client.id);
    expect(cleared.assets.find((asset) => asset.id === saved?.id)?.powerOfAttorney).toBe(false);

    const created = await createClientAsset(tenantId, client.id, {
      productId: savingsId,
      institutionId: houseId,
      variantId: null,
      trackName: null,
      powerOfAttorney: true,
      managedByMe: true,
      openedOn: '2024-02-01',
      opening: { asOf: '2024-02-01', balanceAgorot: 5_000_000 },
    });
    expect(created.powerOfAttorney).toBe(true);
    const edited = await updateClientAsset(tenantId, created.id, { powerOfAttorney: false });
    expect(edited.powerOfAttorney).toBe(false);
    const restored = await updateClientAsset(tenantId, created.id, { powerOfAttorney: true });
    expect(restored.powerOfAttorney).toBe(true);

    const insurerPlain = await withTenantTransaction(tenantId, (db) =>
      quoteTrailingNetAgorot(db, { productId: savingsId, institutionId: insurerId, balanceAgorot: 10_000_000n }),
    );
    const insurerPoa = await withTenantTransaction(tenantId, (db) =>
      quoteTrailingNetAgorot(db, {
        productId: savingsId,
        institutionId: insurerId,
        balanceAgorot: 10_000_000n,
        powerOfAttorney: true,
      }),
    );
    const housePoa = await withTenantTransaction(tenantId, (db) =>
      quoteTrailingNetAgorot(db, {
        productId: savingsId,
        institutionId: houseId,
        balanceAgorot: 10_000_000n,
        powerOfAttorney: true,
      }),
    );
    expect(insurerPlain).not.toBeNull();
    expect(insurerPoa).toBe(insurerPlain);
    expect(insurerPoa).toBeGreaterThan(0);
    expect(housePoa).toBe(0);
  }, 30000);

  it('counts trailing for ייפוי כוח only at an insurer', async () => {
    const product = randomUUID();
    const insurer = randomUUID();
    const house = randomUUID();
    const version = randomUUID();
    const client = randomUUID();
    const plainAsset = randomUUID();
    const insurerAsset = randomUUID();
    const houseAsset = randomUUID();
    await withTenantTransaction(bookTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'טננט נפרעים ייפוי')`, [bookTenant]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES
         ($1, $3, 'חברת ביטוח בדיקה', 'INSURANCE'),
         ($2, $3, 'בית השקעות בדיקה', 'INVESTMENT_HOUSE')`,
        [insurer, house, bookTenant],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון')`, [product, bookTenant]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [version, bookTenant],
      );
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency
         ) VALUES ($1, $2, $3, 'trailing', 'percent', 0.004, 'aum', 'monthly')`,
        [bookTenant, version, product],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'בדיקת נפרעים', 'בדיקת נפרעים', 'ACTIVE')`,
        [client, bookTenant],
      );
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on, is_power_of_attorney
         ) VALUES
         ($1, $4, $5, $6, $7, true, 'active', '2026-01-01', false),
         ($2, $4, $5, $6, $7, true, 'active', '2026-01-01', true),
         ($3, $4, $5, $6, $8, true, 'active', '2026-01-01', true)`,
        [plainAsset, insurerAsset, houseAsset, bookTenant, client, product, insurer, house],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES
         ($1, $2, '2026-11-01', 10000000),
         ($1, $3, '2026-11-01', 10000000),
         ($1, $4, '2026-11-01', 10000000)`,
        [bookTenant, plainAsset, insurerAsset, houseAsset],
      );
    });

    const one = Number(
      trailingPocketAgorot(monthlyTrailingGrossAgorot(10_000_000n, '0.004'), parseDecimal('0.18'), parseDecimal('0.10')),
    );
    const book = await withTenantTransaction(bookTenant, (db) => loadTrailingBook(db, '2026-12-01', '2027-01-01'));
    expect(book.monthlyNetAgorot).toBe(one * 2);
    expect(book.missingRuleCount).toBe(0);

    const houseQuote = await withTenantTransaction(bookTenant, (db) =>
      quoteTrailingNetAgorot(db, { productId: product, institutionId: house, balanceAgorot: 10_000_000n, powerOfAttorney: true }),
    );
    const insurerQuote = await withTenantTransaction(bookTenant, (db) =>
      quoteTrailingNetAgorot(db, { productId: product, institutionId: insurer, balanceAgorot: 10_000_000n, powerOfAttorney: true }),
    );
    expect(houseQuote).toBe(0);
    expect(insurerQuote).toBe(one);

    const view = await dashboard(bookTenant, 2026, 12, 'month');
    expect(view.cards.find((card) => card.id === 'baseSalary')?.value).toBe((one * 2) / 100);
  }, 30000);

  it('counts insurer ייפוי כוח trailing from the institution type when manufacturer_type is empty', async () => {
    const tenantId = randomUUID();
    const product = randomUUID();
    const insurer = randomUUID();
    const typeId = randomUUID();
    const version = randomUUID();
    const client = randomUUID();
    const asset = randomUUID();
    try {
      await withTenantTransaction(tenantId, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'טננט סוג מוסד')`, [tenantId]);
        await db.query(
          `INSERT INTO institution_types (id, tenant_id, name_he) VALUES ($1, $2, 'חברות ביטוח')`,
          [typeId, tenantId],
        );
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type, institution_type_id)
           VALUES ($1, $2, 'מבטח בלי סוג', NULL, $3)`,
          [insurer, tenantId, typeId],
        );
        await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון')`, [product, tenantId]);
        await db.query(
          `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
           VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
          [version, tenantId],
        );
        await db.query(
          `INSERT INTO rate_rules (
             tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency
           ) VALUES ($1, $2, $3, 'trailing', 'percent', 0.004, 'aum', 'monthly')`,
          [tenantId, version, product],
        );
        await db.query(
          `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'בדיקת סוג', 'בדיקת סוג', 'ACTIVE')`,
          [client, tenantId],
        );
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on, is_power_of_attorney
           ) VALUES ($1, $2, $3, $4, $5, false, 'active', '2026-01-01', true)`,
          [asset, tenantId, client, product, insurer],
        );
        await db.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES ($1, $2, '2026-11-01', 10000000)`,
          [tenantId, asset],
        );
      });
      const one = Number(
        trailingPocketAgorot(monthlyTrailingGrossAgorot(10_000_000n, '0.004'), parseDecimal('0.18'), parseDecimal('0.10')),
      );
      const book = await withTenantTransaction(tenantId, (db) => loadTrailingBook(db, '2026-12-01', '2027-01-01'));
      expect(book.monthlyNetAgorot).toBe(one);
    } finally {
      await purgeTenant(tenantId).catch(() => undefined);
    }
  }, 30000);
});
