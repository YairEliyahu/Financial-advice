import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { calculateNetCommission } from '../commission/commission.rules.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { applyLiorAnswers } from '../settings/liorAnswers.js';
import { cancelExpectedDeal, createExpectedDeal, estimateExpected, executeExpectedDeal, listExpectedDeals } from './expected.service.js';
import { copyPreviousTargets, getTargets, saveTargets } from '../targets/targets.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const rates = { vatRate: 0.18, hqOverheadRate: 0.1, partnerSplitRate: 0.5 };

describe.skipIf(!databaseUrl)('expected deals and monthly targets', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const clientId = randomUUID();
  const archivedId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM expected_deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM monthly_targets WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM task_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('estimates הכשרה one-time savings as 305085 agorot and converts once', async () => {
    const quoteDate = jerusalemToday();
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת צנרת')`, [tenantId]);
      for (const maker of [
        ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
        ['הפניקס', 'INSURANCE'],
        ['כלל', 'INSURANCE'],
        ['הכשרה', 'INSURANCE'],
      ] as const) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), tenantId, maker[0], maker[1]],
        );
      }
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyLiorAnswers(db, tenantId, quoteDate);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח צנרת', 'לקוח צנרת', 'ACTIVE'), ($3, $2, 'לקוח מחוק', 'לקוח מחוק', 'ACTIVE')`,
        [clientId, tenantId, archivedId],
      );
    });

    const catalog = await withTenantTransaction(tenantId, async (db) => {
      const makers = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM manufacturers WHERE tenant_id = $1`,
        [tenantId],
      );
      const products = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM products WHERE tenant_id = $1`,
        [tenantId],
      );
      return {
        hachshara: makers.find((item) => item.name_he === 'הכשרה')?.id ?? '',
        savings: products.find((item) => item.name_he === 'חיסכון')?.id ?? '',
      };
    });

    const estimate = await estimateExpected(tenantId, {
      companyId: catalog.hachshara,
      productId: catalog.savings,
      depositKind: 'one_time',
      amountShekels: '1000000',
      expectedDate: quoteDate,
      clientId,
    });
    expect(estimate.scopeGrossAgorot).toBe(800_000);
    expect(estimate.scopeNetAgorot).toBe(305_085);
    expect(estimate.scopeNetAgorot).toBe(calculateNetCommission(estimate.scopeGrossAgorot ?? 0, rates));
    expect(estimate.warning).toBeNull();

    const created = await createExpectedDeal(tenantId, {
      clientId,
      companyId: catalog.hachshara,
      productId: catalog.savings,
      depositKind: 'one_time',
      amountShekels: '1000000',
      expectedDate: quoteDate,
    });
    const first = await executeExpectedDeal(tenantId, created.id, '1000000');
    const second = await executeExpectedDeal(tenantId, created.id, '1000000');
    expect(second.linkedDealId).toBe(first.linkedDealId);
    expect(second.status).toBe('executed');
    expect(second.readOnly).toBe(true);

    const counts = await withTenantTransaction(tenantId, async (db) => {
      const deals = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM deals WHERE client_id = $1`,
        [clientId],
      );
      const assets = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM client_assets WHERE client_id = $1`,
        [clientId],
      );
      return { deals: deals[0]?.count ?? 0, assets: assets[0]?.count ?? 0 };
    });
    expect(counts).toEqual({ deals: 1, assets: 1 });

    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`UPDATE clients SET archived_at = now() WHERE id = $1`, [archivedId]);
      await db.query(
        `INSERT INTO expected_deals (
           tenant_id, client_id, company_id, product_type, deposit_kind, expected_amount_agorot, expected_date
         ) VALUES ($1, $2, $3, 'SAVINGS', 'one_time', 99900, $4::date)`,
        [tenantId, archivedId, catalog.hachshara, quoteDate],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_date, absorbed_on, expected_amount,
           actual_amount, deal_status, reconciliation_status, calculation_snapshot
         ) VALUES
           ($1, $2, $3, 'SAVINGS', '2024-05-02', '2024-05-02', 500, 500, 'ABSORBED', 'PENDING_REVIEW', $4::jsonb),
           ($1, $2, $3, 'SAVINGS', '2024-06-02', '2024-06-02', 800, 800, 'ABSORBED', 'PENDING_REVIEW', $5::jsonb)`,
        [
          tenantId,
          clientId,
          catalog.hachshara,
          JSON.stringify({
            deposit: { type: 'one_time', oneTimeAgorot: '50000', monthlyAgorot: null },
            amounts: { scopeNetAgorot: '111', ongoingAnnualGrossAgorot: null },
          }),
          JSON.stringify({
            deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: '8000' },
            amounts: { scopeNetAgorot: '20', ongoingAnnualGrossAgorot: '30' },
          }),
        ],
      );
    });

    const listed = await listExpectedDeals(tenantId);
    expect(listed.deals.some((deal) => deal.clientName === 'לקוח מחוק')).toBe(false);
    const expectedTotal = listed.totals.find((total) => total.status === 'expected');
    expect(expectedTotal?.amountAgorot).toBe(0);

    const may = await getTargets(tenantId, '2024-05');
    const june = await getTargets(tenantId, '2024-06');
    expect(may.rows[0]?.oneTime.actualAgorot).toBe(50_000);
    expect(may.rows[0]?.commission.actualAgorot).toBe(111);
    expect(june.rows[0]?.monthly.actualAgorot).toBe(8_000);
    expect(june.rows[0]?.commission.actualAgorot).toBe(50);
    expect(may.rows[0]?.oneTime.actualAgorot).not.toBe(june.rows[0]?.oneTime.actualAgorot);

    await saveTargets(tenantId, {
      month: '2024-05',
      productType: null,
      oneTimeShekels: '1000',
      monthlyShekels: '0',
      commissionShekels: '10',
    });
    const copied = await copyPreviousTargets(tenantId, '2024-06');
    expect(copied.copied).toBeGreaterThan(0);
    expect(copied.rows[0]?.oneTime.targetAgorot).toBe(100_000);
    expect(copied.rows[0]?.commission.targetAgorot).toBe(1_000);

    await cancelExpectedDeal(tenantId, created.id).catch(() => undefined);
  }, 60_000);

  it('cancels an open expected deal once and keeps another tenant from updating it', async () => {
    const quoteDate = jerusalemToday();
    const catalog = await withTenantTransaction(tenantId, async (db) => {
      const makers = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM manufacturers WHERE tenant_id = $1`,
        [tenantId],
      );
      const products = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM products WHERE tenant_id = $1`,
        [tenantId],
      );
      return {
        hachshara: makers.find((item) => item.name_he === 'הכשרה')?.id ?? '',
        savings: products.find((item) => item.name_he === 'חיסכון')?.id ?? '',
      };
    });
    const open = await createExpectedDeal(tenantId, {
      clientId,
      companyId: catalog.hachshara,
      productId: catalog.savings,
      depositKind: 'one_time',
      amountShekels: '1000000',
      expectedDate: quoteDate,
    });
    await ensureRlsTester();
    const blocked = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const result = await db.query(`UPDATE expected_deals SET status = 'cancelled' WHERE id = $1`, [open.id]);
      return result.rowCount ?? 0;
    });
    expect(blocked).toBe(0);
    const cancelled = await cancelExpectedDeal(tenantId, open.id);
    const again = await cancelExpectedDeal(tenantId, open.id);
    expect(cancelled.status).toBe('cancelled');
    expect(again.status).toBe('cancelled');
    const before = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ updated_at: string }>(db, `SELECT updated_at::text FROM expected_deals WHERE id = $1`, [open.id]),
    );
    await cancelExpectedDeal(tenantId, open.id);
    const after = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ updated_at: string }>(db, `SELECT updated_at::text FROM expected_deals WHERE id = $1`, [open.id]),
    );
    expect(after[0]?.updated_at).toBe(before[0]?.updated_at);
    const pending = await listExpectedDeals(tenantId, { status: 'expected' });
    expect(pending.deals.some((deal) => deal.id === open.id)).toBe(false);
    const still = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ status: string }>(db, `SELECT status FROM expected_deals WHERE id = $1`, [open.id]),
    );
    expect(still[0]?.status).toBe('cancelled');
  });

  it('hides expected deals and monthly targets from another tenant', async () => {
    const pool = getPool();
    await ensureRlsTester(pool);
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO monthly_targets (tenant_id, month, one_time_target_agorot, monthly_target_agorot, commission_target_agorot)
         VALUES ($1, '2024-07-01', 1, 2, 3)
         ON CONFLICT DO NOTHING`,
        [tenantId],
      );
    });
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const deals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM expected_deals`);
      const targets = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM monthly_targets`);
      return { deals: deals[0]?.count ?? 0, targets: targets[0]?.count ?? 0 };
    });
    expect(hidden).toEqual({ deals: 0, targets: 0 });

    await expect(
      withTenantTransaction(otherTenant, async (db) => {
        await db.query(`SET LOCAL ROLE shadow_rls_tester`);
        await db.query(
          `INSERT INTO expected_deals (
             tenant_id, client_id, company_id, product_type, deposit_kind, expected_amount_agorot, expected_date
           ) VALUES ($1, $2, $3, 'SAVINGS', 'one_time', 1, '2024-07-01')`,
          [tenantId, clientId, randomUUID()],
        );
      }),
    ).rejects.toThrow();
  }, 30_000);
});
