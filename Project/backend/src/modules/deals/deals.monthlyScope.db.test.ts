import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { jerusalemToday, jerusalemYearMonth } from '../dashboard/dates.js';
import { createExpectedDeal, executeExpectedDeal, listExpectedDeals } from '../expected/expected.service.js';
import { invoiceFromNetAgorot, loadAnnualForecast } from '../forecast/forecast.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';
import { absorbDeal, createDeal } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';

describe.skipIf(!databaseUrl)('monthly deposit scope counts once on the dashboard', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
  });

  it('stores monthly investment commission in recognized net scope only', async () => {
    const catalog = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת היקף חודשי')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      for (const [name, type] of [
        ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
        ['הפניקס', 'INSURANCE'],
        ['הכשרה', 'INSURANCE'],
      ] as const) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), tenantId, name, type],
        );
      }
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const ids = await queryRows<{
        investment_id: string;
        altshuler_id: string;
        phoenix_id: string;
      }>(
        db,
        `SELECT investment.id AS investment_id,
                altshuler.id AS altshuler_id,
                phoenix.id AS phoenix_id
         FROM products investment
         JOIN manufacturers altshuler ON altshuler.tenant_id = investment.tenant_id AND altshuler.name_he = 'אלטשולר שחם'
         JOIN manufacturers phoenix ON phoenix.tenant_id = investment.tenant_id AND phoenix.name_he = 'הפניקס'
         WHERE investment.tenant_id = $1 AND investment.name_he = 'גמל להשקעה'`,
        [tenantId],
      );
      const row = ids[0];
      if (!row) throw new Error('CATALOG');
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח סינתטי', 'לקוח סינתטי', 'ACTIVE')`,
        [clientId, tenantId],
      );
      return row;
    });

    const both = await createDeal(tenantId, {
      clientId,
      productId: catalog.investment_id,
      manufacturerId: catalog.altshuler_id,
      dealDate: jerusalemToday(),
      depositType: 'both',
      oneTimeAmount: '136000',
      monthlyDeposit: '5000',
      aumAmount: '136000',
    });
    await absorbDeal(tenantId, both.id, {
      depositType: 'both',
      oneTimeAmount: '136000',
      monthlyDeposit: '5000',
    });

    const monthlyOnly = await createDeal(tenantId, {
      clientId,
      productId: catalog.investment_id,
      manufacturerId: catalog.phoenix_id,
      dealDate: jerusalemToday(),
      depositType: 'monthly',
      monthlyDeposit: '5000',
      aumAmount: '0',
    });
    await absorbDeal(tenantId, monthlyOnly.id, {
      depositType: 'monthly',
      monthlyDeposit: '5000',
    });

    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{
        id: string;
        net: string | null;
        ongoing: string | null;
        lines: string | null;
      }>(
        db,
        `SELECT id::text,
                recognized_net_scope::text AS net,
                calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}' AS ongoing,
                calculation_snapshot #>> '{lines}' AS lines
         FROM deals WHERE tenant_id = $1`,
        [tenantId],
      ),
    );
    const bothRow = stored.find((row) => row.id === both.id);
    const monthlyRow = stored.find((row) => row.id === monthlyOnly.id);
    expect(bothRow?.net).toBe('1507.12');
    expect(bothRow?.ongoing).toBeNull();
    expect(monthlyRow?.net).toBe('1144.07');
    expect(monthlyRow?.ongoing).toBeNull();
    expect(bothRow?.lines ?? '').toContain('היקף על הפקדה חודשית');
    expect(bothRow?.lines ?? '').toContain('סה״כ היקף נטו');
    expect(bothRow?.lines ?? '').not.toContain('"text":"הפקדות שוטפות:');

    expect(Number(both.recognizedNetScope ?? both.expectedNetScope)).toBeCloseTo(1507.12, 2);
    expect(Number(monthlyOnly.recognizedNetScope ?? monthlyOnly.expectedNetScope)).toBeCloseTo(1144.07, 2);
    const recognized = stored.reduce((sum, row) => sum + Number(row.net ?? 0), 0);
    expect(recognized).toBeCloseTo(1507.12 + 1144.07, 2);

    const { year, month } = jerusalemYearMonth();
    const board = await dashboard(tenantId, year, month, 'month');
    expect(board.rewards.scopeNet).toBeCloseTo(recognized, 2);
    const scopeCard = board.cards.find((card) => card.id === 'scopeIncome');
    expect(scopeCard?.value).toBeCloseTo(recognized, 2);

    const forecast = await withTenantTransaction(tenantId, (db) => loadAnnualForecast(db, year));
    const scopeOf = (id: string) => forecast.rows.find((row) => row.institutionId === id)?.scopeNetAgorot;
    expect(scopeOf(catalog.altshuler_id)).toBe('150712');
    expect(scopeOf(catalog.phoenix_id)).toBe('114407');
    expect(forecast.totals.scopeNetAgorot).toBe('265119');
    expect(forecast.totals.scopeInvoiceAgorot).toBe(invoiceFromNetAgorot(265119n, '0.18').toString());

    const pipeline = await createExpectedDeal(tenantId, {
      clientId,
      companyId: catalog.altshuler_id,
      productId: catalog.investment_id,
      depositKind: 'monthly',
      amountShekels: '5000',
      expectedDate: jerusalemToday(),
    });
    expect(pipeline.scopeNetAgorot).toBe(114_407);
    expect(pipeline.ongoingAgorot).toBeNull();
    expect(pipeline.commissionAgorot).toBe(114_407);
    const open = await listExpectedDeals(tenantId);
    expect(open.totals.find((row) => row.status === 'expected')?.commissionAgorot).toBe(114_407);

    const executed = await executeExpectedDeal(tenantId, pipeline.id, '5000');
    expect(executed.commissionAgorot).toBe(114_407);
    const after = await withTenantTransaction(tenantId, (db) => loadAnnualForecast(db, year));
    expect(after.totals.scopeNetAgorot).toBe('379526');
    const boardAfter = await dashboard(tenantId, year, month, 'month');
    expect(boardAfter.rewards.scopeNet).toBeCloseTo(3795.26, 2);
  }, 60_000);
});
