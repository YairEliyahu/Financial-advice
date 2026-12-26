import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { BatchItemError } from '../../domain/errors.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { jerusalemToday, jerusalemYearMonth } from '../dashboard/dates.js';
import { absorbDeal, createDealsBatch } from './deals.service.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('batch deals for one client on shadow_test', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();
  const bankAssetId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  async function catalog() {
    return withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'עסקאות מרובות')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      const houseId = randomUUID();
      const bankId = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מור', 'INVESTMENT_HOUSE')`,
        [houseId, tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type, outside_system)
         VALUES ($1, $2, 'בנק בדיקה', 'INSURANCE', true)`,
        [bankId, tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const ids = await queryRows<{ savings_id: string; gemel_id: string }>(
        db,
        `SELECT savings.id AS savings_id, gemel.id AS gemel_id
         FROM products savings
         JOIN products gemel ON gemel.tenant_id = savings.tenant_id AND gemel.name_he = 'קופת גמל'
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
         ) VALUES ($1, $2, $3, $4, $5, '900', false, 'active', '2024-01-15')`,
        [bankAssetId, tenantId, clientId, row.savings_id, bankId],
      );
      return { ...row, houseId, bankId };
    });
  }

  it('creates two products atomically, then both feed scope and trailing after absorption', async () => {
    const seeded = await catalog();
    const today = jerusalemToday();
    const created = await createDealsBatch(tenantId, {
      clientId,
      deals: [
        {
          clientId,
          productId: seeded.gemel_id,
          manufacturerId: seeded.houseId,
          dealDate: today,
          depositType: 'one_time',
          oneTimeAmount: '100000',
          aumAmount: '100000',
          policyNumber: '7781',
          note: 'גמל',
        },
        {
          clientId,
          productId: seeded.savings_id,
          manufacturerId: seeded.houseId,
          dealDate: today,
          depositType: 'one_time',
          oneTimeAmount: '250000',
          aumAmount: '250000',
          note: 'חיסכון',
        },
      ],
    });
    expect(created).toHaveLength(2);
    expect(new Set(created.map((deal) => deal.productId)).size).toBe(2);
    expect(created[0]?.note).toBe('גמל');
    expect(created.map((deal) => deal.expectedAmount).sort((a, b) => a - b)).toEqual([100000, 250000]);
    expect(created.every((deal) => (deal.expectedNetScope ?? 0) > 0 || (deal.expectedNetMonthlyOngoing ?? 0) > 0)).toBe(true);

    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ id: string; lines: string; policy: string | null }>(
        db,
        `SELECT d.id,
                (SELECT count(*) FROM commission_lines c WHERE c.deal_id = d.id)::text AS lines,
                d.calculation_snapshot->>'policyNumber' AS policy
         FROM deals d
         WHERE d.tenant_id = $1
         ORDER BY d.created_at`,
        [tenantId],
      ),
    );
    expect(stored).toHaveLength(2);
    expect(stored.every((row) => Number(row.lines) > 0)).toBe(true);
    expect(stored.map((row) => row.policy)).toContain('7781');

    const snapshots = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ calculation_snapshot: unknown; rule_snapshot: unknown }>(
        db,
        `SELECT calculation_snapshot, rule_snapshot FROM deals WHERE tenant_id = $1`,
        [tenantId],
      ),
    );
    expect(snapshots.every((row) => row.calculation_snapshot != null && row.rule_snapshot != null)).toBe(true);

    for (const deal of created) {
      await absorbDeal(tenantId, deal.id, { depositType: 'one_time', oneTimeAmount: deal.expectedAmount });
    }

    const { year, month } = jerusalemYearMonth();
    const board = await dashboard(tenantId, year, month, 'month');
    const scope = board.board.kpis.find((kpi) => kpi.id === 'scope')?.value ?? 0;
    const trailingCard = board.board.kpis.find((kpi) => kpi.id === 'newDealsTrailing')?.value ?? 0;
    const book = board.board.kpis.find((kpi) => kpi.id === 'trailing')?.value ?? 0;
    const sums = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ scope: string; trailing: string }>(
        db,
        `SELECT COALESCE(SUM(recognized_net_scope), 0)::text AS scope,
                COALESCE(SUM(recognized_net_monthly_ongoing), 0)::text AS trailing
         FROM deals WHERE tenant_id = $1 AND deal_status = 'ABSORBED'`,
        [tenantId],
      ),
    );
    const expectedScope = Number(sums[0]?.scope ?? 0);
    const expectedTrailing = Number(sums[0]?.trailing ?? 0);
    expect(expectedScope).toBeGreaterThan(0);
    expect(expectedTrailing).toBeGreaterThan(0);
    expect(scope).toBeCloseTo(expectedScope, 1);
    expect(trailingCard).toBeCloseTo(expectedTrailing, 1);
    expect(book).toBeCloseTo(expectedTrailing, 1);

    const holdings = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ policy_number: string | null }>(
        db,
        `SELECT policy_number FROM client_assets WHERE tenant_id = $1 AND institution_id = $2 ORDER BY opened_on`,
        [tenantId, seeded.houseId],
      ),
    );
    expect(holdings.some((row) => row.policy_number === '7781')).toBe(true);
  });

  it('rolls back product 1 when product 2 is a bank-managed top-up', async () => {
    const seeded = await withTenantTransaction(tenantId, async (db) => {
      const ids = await queryRows<{ savings_id: string; house_id: string }>(
        db,
        `SELECT p.id AS savings_id, m.id AS house_id
         FROM products p
         JOIN manufacturers m ON m.tenant_id = p.tenant_id AND m.name_he = 'מור'
         WHERE p.tenant_id = $1 AND p.name_he = 'חיסכון'`,
        [tenantId],
      );
      return ids[0];
    });
    if (!seeded) throw new Error('CATALOG');
    const before = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: string }>(db, `SELECT count(*)::text AS count FROM deals WHERE tenant_id = $1`, [tenantId]),
    );
    const today = jerusalemToday();
    const failure = await createDealsBatch(tenantId, {
      clientId,
      deals: [
        {
          clientId,
          productId: seeded.savings_id,
          manufacturerId: seeded.house_id,
          dealDate: today,
          depositType: 'one_time',
          oneTimeAmount: '100000',
          aumAmount: '100000',
        },
        {
          clientId,
          productId: seeded.savings_id,
          manufacturerId: seeded.house_id,
          assetId: bankAssetId,
          topUp: true,
          dealDate: today,
          depositType: 'one_time',
          oneTimeAmount: '10000',
          aumAmount: '10000',
        },
      ],
    }).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(BatchItemError);
    expect((failure as BatchItemError).block).toBe(2);
    expect((failure as BatchItemError).message).toContain('מוצר 2');
    const after = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: string }>(db, `SELECT count(*)::text AS count FROM deals WHERE tenant_id = $1`, [tenantId]),
    );
    expect(after[0]?.count).toBe(before[0]?.count);
  });
});
