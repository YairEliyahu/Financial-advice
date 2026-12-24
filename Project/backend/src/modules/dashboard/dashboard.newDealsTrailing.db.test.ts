import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { shekelsToAgorot } from '../commission/money.js';
import { dashboard } from './dashboard.service.js';
import { jerusalemToday, jerusalemYearMonth } from './dates.js';
import { quoteTrailingNetAgorot } from './trailingBook.js';
import { absorbDeal, createDeal } from '../deals/deals.service.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

function shekels(agorot: number | null): number {
  return agorot == null ? 0 : agorot / 100;
}

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('new-deal trailing on the dashboard, shadow_test', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();
  const assetId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('adds absorbed trailing to עמלת נפרעים and to the trailing book once', async () => {
    const catalog = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'נפרעים מגיוס')`, [tenantId]);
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
      await applyAdvisorRates(db);
      const ids = await queryRows<{
        savings_id: string;
        pension_id: string;
        pension_variant: string;
        institution_id: string;
      }>(
        db,
        `SELECT savings.id AS savings_id, pension.id AS pension_id, variant.id AS pension_variant, m.id AS institution_id
         FROM products savings
         JOIN products pension ON pension.tenant_id = savings.tenant_id AND pension.name_he = 'פנסיה'
         JOIN product_variants variant ON variant.product_id = pension.id AND variant.name_he = 'הפקדות שוטפות'
         JOIN manufacturers m ON m.tenant_id = savings.tenant_id AND m.name_he = 'מור'
         WHERE savings.tenant_id = $1 AND savings.name_he = 'חיסכון'`,
        [tenantId],
      );
      const row = ids[0];
      if (!row) throw new Error('CATALOG');
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח בדיקה', 'לקוח בדיקה', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, policy_number, managed_by_me, status, opened_on
         ) VALUES ($1, $2, $3, $4, $5, '100', true, 'active', '2024-01-15')`,
        [assetId, tenantId, clientId, row.savings_id, row.institution_id],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
         VALUES ($1, $2, '2024-06-01', $3, 'import')`,
        [tenantId, assetId, shekelsToAgorot('200000').toString()],
      );
      return row;
    });

    const { year, month } = jerusalemYearMonth();
    const before = await dashboard(tenantId, year, month, 'month');
    const baseline = before.board.kpis.find((kpi) => kpi.id === 'trailing')?.value ?? 0;
    const baselineQuote = await withTenantTransaction(tenantId, (db) =>
      quoteTrailingNetAgorot(db, {
        productId: catalog.savings_id,
        institutionId: catalog.institution_id,
        balanceAgorot: shekelsToAgorot('200000'),
      }),
    );

    const today = jerusalemToday();
    const opened = await createDeal(tenantId, {
      clientId,
      productId: catalog.savings_id,
      manufacturerId: catalog.institution_id,
      dealDate: today,
      depositType: 'one_time',
      oneTimeAmount: '100000',
      aumAmount: '100000',
    });
    await absorbDeal(tenantId, opened.id, { depositType: 'one_time', oneTimeAmount: '100000' });

    const topped = await createDeal(tenantId, {
      clientId,
      assetId,
      productId: catalog.savings_id,
      manufacturerId: catalog.institution_id,
      dealDate: today,
      depositType: 'one_time',
      oneTimeAmount: '50000',
      aumAmount: '50000',
      topUp: true,
    });
    await absorbDeal(tenantId, topped.id, { depositType: 'one_time', oneTimeAmount: '50000' });

    const waiting = await createDeal(tenantId, {
      clientId,
      productId: catalog.savings_id,
      manufacturerId: catalog.institution_id,
      dealDate: today,
      depositType: 'one_time',
      oneTimeAmount: '80000',
      aumAmount: '80000',
    });

    const pension = await createDeal(tenantId, {
      clientId,
      productId: catalog.pension_id,
      variantId: catalog.pension_variant,
      manufacturerId: catalog.institution_id,
      dealDate: today,
      depositType: 'monthly',
      monthlyDeposit: '1000',
      aumAmount: '0',
    });
    await absorbDeal(tenantId, pension.id, { depositType: 'monthly', monthlyDeposit: '1000' });

    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{
        id: string;
        status: string;
        scope: string | null;
        monthly: string | null;
        expected_monthly: string | null;
        asset_id: string | null;
      }>(
        db,
        `SELECT id::text, deal_status AS status,
                recognized_net_scope::text AS scope,
                recognized_net_monthly_ongoing::text AS monthly,
                expected_net_monthly_ongoing::text AS expected_monthly,
                asset_id::text
         FROM deals WHERE tenant_id = $1`,
        [tenantId],
      ),
    );
    const byId = new Map(stored.map((row) => [row.id, row]));
    const newDeal = byId.get(opened.id);
    const topUp = byId.get(topped.id);
    const submitted = byId.get(waiting.id);
    const pensionDeal = byId.get(pension.id);
    const recognizedScope = Number(newDeal?.scope ?? 0) + Number(topUp?.scope ?? 0) + Number(pensionDeal?.scope ?? 0);
    const recognizedTrailing = Number(newDeal?.monthly ?? 0) + Number(topUp?.monthly ?? 0) + Number(pensionDeal?.monthly ?? 0);

    const addedQuote = await withTenantTransaction(tenantId, (db) =>
      quoteTrailingNetAgorot(db, {
        productId: catalog.savings_id,
        institutionId: catalog.institution_id,
        balanceAgorot: shekelsToAgorot('100000'),
      }),
    );
    const topUpQuote = await withTenantTransaction(tenantId, (db) =>
      quoteTrailingNetAgorot(db, {
        productId: catalog.savings_id,
        institutionId: catalog.institution_id,
        balanceAgorot: shekelsToAgorot('50000'),
      }),
    );
    const wholeQuote = await withTenantTransaction(tenantId, (db) =>
      quoteTrailingNetAgorot(db, {
        productId: catalog.savings_id,
        institutionId: catalog.institution_id,
        balanceAgorot: shekelsToAgorot('250000'),
      }),
    );

    const after = await dashboard(tenantId, year, month, 'month');
    const kpi = (id: string) => after.board.kpis.find((card) => card.id === id);
    const holdings = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ asset_id: string; balance: string }>(
        db,
        `SELECT b.asset_id::text, b.balance_agorot::text AS balance
         FROM client_asset_balances b
         JOIN client_assets a ON a.id = b.asset_id
         WHERE a.tenant_id = $1
         ORDER BY b.as_of, b.asset_id`,
        [tenantId],
      ),
    );

    expect(before.board.kpis.some((card) => card.label === 'סך הכנסות החודש' || card.id === 'income')).toBe(false);
    expect(kpi('scope')?.value).toBeCloseTo(recognizedScope, 2);
    expect(kpi('newDealsTrailing')?.label).toBe('עמלת נפרעים');
    expect(kpi('newDealsTrailing')?.value).toBeCloseTo(recognizedTrailing, 2);
    expect(kpi('newDealsTrailing')?.value).toBeCloseTo(shekels(addedQuote) + shekels(topUpQuote), 2);
    expect(kpi('newDealsTrailing')?.expected?.value).toBeCloseTo(Number(submitted?.expected_monthly ?? NaN), 2);
    const absorbedLines = kpi('newDealsTrailing')?.breakdown?.absorbed ?? [];
    const pendingLines = kpi('newDealsTrailing')?.breakdown?.pending ?? [];
    expect(absorbedLines.map((line) => line.id).sort()).toEqual([opened.id, topped.id].sort());
    expect(absorbedLines.reduce((sum, line) => sum + line.amount, 0)).toBeCloseTo(recognizedTrailing, 2);
    expect(absorbedLines.every((line) => line.formula && line.clientName === 'לקוח בדיקה')).toBe(true);
    expect(pendingLines.map((line) => line.id)).toEqual([waiting.id]);
    expect(pendingLines[0]?.amount).toBeCloseTo(Number(submitted?.expected_monthly ?? NaN), 2);
    expect(Number(submitted?.expected_monthly ?? 0)).toBeGreaterThan(0);
    expect(submitted?.status).toBe('SUBMITTED');
    expect(submitted?.scope).toBeNull();
    expect(Number(pensionDeal?.monthly ?? NaN)).toBe(0);
    expect(kpi('trailing')?.value).toBeCloseTo(baseline + shekels(addedQuote) + (shekels(wholeQuote) - shekels(baselineQuote)), 2);
    expect(kpi('trailing')?.value).toBeCloseTo(baseline + (kpi('newDealsTrailing')?.value ?? 0), 2);
    expect(newDeal?.asset_id).toBeTruthy();
    expect(newDeal?.asset_id).not.toBe(assetId);
    expect(topUp?.asset_id).toBe(assetId);
    expect(holdings).toEqual(
      expect.arrayContaining([
        { asset_id: assetId, balance: shekelsToAgorot('200000').toString() },
        { asset_id: assetId, balance: shekelsToAgorot('250000').toString() },
        { asset_id: newDeal?.asset_id, balance: shekelsToAgorot('100000').toString() },
      ]),
    );
  });
});
