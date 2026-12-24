import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { jerusalemToday, jerusalemYearMonth } from '../dashboard/dates.js';
import { loadAnnualForecast } from '../forecast/forecast.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';
import { absorbDeal, createDeal, createDealsBatch, listDeals, type QuoteRequest } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('pending and immediate absorption on shadow_test', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();
  let savingsId = '';
  let gemelId = '';
  let houseId = '';

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  beforeAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    const seeded = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'ממתין לביצוע')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      const manufacturerId = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מור', 'INVESTMENT_HOUSE')`,
        [manufacturerId, tenantId],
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
      return { ...row, manufacturerId };
    });
    savingsId = seeded.savings_id;
    gemelId = seeded.gemel_id;
    houseId = seeded.manufacturerId;
  });

  function quote(productId: string, amount: string, note: string): QuoteRequest & { clientId: string; note: string } {
    return {
      clientId,
      productId,
      manufacturerId: houseId,
      dealDate: jerusalemToday(),
      depositType: 'one_time',
      oneTimeAmount: amount,
      aumAmount: amount,
      note,
    };
  }

  async function book() {
    const { year, month } = jerusalemYearMonth();
    const view = await dashboard(tenantId, year, month, 'month');
    const listed = await listDeals(tenantId);
    const forecast = await withTenantTransaction(tenantId, (db) => loadAnnualForecast(db, year));
    const assets = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets WHERE client_id = $1`, [clientId]),
    );
    const kpi = (id: string) => view.board.kpis.find((card) => card.id === id);
    return {
      aum: view.cards.find((card) => card.id === 'aum')?.value ?? 0,
      scope: kpi('scope')?.value ?? 0,
      trailing: kpi('newDealsTrailing')?.value ?? 0,
      expectedTrailing: kpi('newDealsTrailing')?.expected?.value ?? 0,
      pipelineLabel: view.board.pipeline.statuses.find((status) => status.key === 'SUBMITTED')?.label ?? '',
      pipelineCount: view.board.pipeline.statuses.find((status) => status.key === 'SUBMITTED')?.count ?? 0,
      intake: listed.intake,
      forecastScope: Number(forecast.totals.scopeNetAgorot) / 100,
      assets: Number(assets[0]?.count ?? 0),
    };
  }

  it('keeps a submitted single deal and batch out of AUM and recognized scope, and shows them as צפוי', async () => {
    const before = await book();
    const single = await createDeal(tenantId, quote(savingsId, '100000', 'ממתין יחיד'));
    const batch = await createDealsBatch(tenantId, {
      clientId,
      deals: [quote(gemelId, '80000', 'ממתין גמל'), quote(savingsId, '50000', 'ממתין חיסכון')],
    });
    const created = [single, ...batch];
    expect(created.every((deal) => deal.dealStatus === 'SUBMITTED' && deal.dealStatusLabel === 'ממתין לביצוע')).toBe(true);
    expect(created.every((deal) => deal.recognizedNetScope == null && deal.absorbedOn == null)).toBe(true);
    expect(created.every((deal) => (deal.expectedNetScope ?? 0) > 0 || (deal.expectedNetMonthlyOngoing ?? 0) > 0)).toBe(true);

    const after = await book();
    const scope = created.reduce((sum, deal) => sum + (deal.expectedNetScope ?? 0), 0);
    const trailing = created.reduce((sum, deal) => sum + (deal.expectedNetMonthlyOngoing ?? 0), 0);
    expect(scope).toBeGreaterThan(0);
    expect(after.aum).toBe(before.aum);
    expect(after.scope).toBeCloseTo(before.scope, 2);
    expect(after.trailing).toBeCloseTo(before.trailing, 2);
    expect(after.forecastScope).toBeCloseTo(before.forecastScope, 2);
    expect(after.assets).toBe(before.assets);
    expect(after.intake.submitted).toBe(before.intake.submitted + 3);
    expect(after.intake.pendingNetScope).toBeCloseTo(before.intake.pendingNetScope + scope, 2);
    expect(after.intake.pendingNetMonthly).toBeCloseTo(before.intake.pendingNetMonthly + trailing, 2);
    expect(after.expectedTrailing).toBeCloseTo(before.expectedTrailing + trailing, 2);
    expect(after.pipelineLabel).toBe('ממתין לביצוע');
    expect(after.pipelineCount).toBe(before.pipelineCount + 3);
    expect(trailing).toBeGreaterThan(0);
  });

  it('absorbs a single deal and a batch in the same save when the money is already in', async () => {
    const before = await book();
    const single = await createDeal(tenantId, quote(savingsId, '120000', 'נקלט יחיד'), undefined, { absorbImmediately: true });
    const batch = await createDealsBatch(tenantId, {
      clientId,
      absorbImmediately: true,
      deals: [quote(gemelId, '90000', 'נקלט גמל'), quote(savingsId, '70000', 'נקלט חיסכון')],
    });
    const created = [single, ...batch];
    const today = jerusalemToday();
    expect(created.every((deal) => deal.dealStatus === 'ABSORBED' && deal.dealStatusLabel === 'נקלט' && deal.absorbedOn === today)).toBe(true);
    expect(created.every((deal) => deal.assetId != null)).toBe(true);
    expect(created.reduce((sum, deal) => sum + (deal.recognizedNetScope ?? 0), 0)).toBeGreaterThan(0);

    const after = await book();
    const scope = created.reduce((sum, deal) => sum + (deal.recognizedNetScope ?? 0), 0);
    const trailing = created.reduce((sum, deal) => sum + (deal.recognizedNetMonthlyOngoing ?? 0), 0);
    expect(after.aum).toBeCloseTo(before.aum + created.reduce((sum, deal) => sum + deal.actualAmount!, 0), 2);
    expect(after.scope).toBeCloseTo(before.scope + scope, 2);
    expect(after.trailing).toBeCloseTo(before.trailing + trailing, 2);
    expect(after.expectedTrailing).toBeCloseTo(before.expectedTrailing, 2);
    expect(after.forecastScope).toBeCloseTo(before.forecastScope + scope, 2);
    expect(after.assets).toBe(before.assets + 3);
    expect(after.intake.submitted).toBe(before.intake.submitted);
    expect(after.intake.absorbed).toBe(before.intake.absorbed + 3);
  });

  it('moves a pending deal into the book on absorb, and a second absorb changes nothing', async () => {
    const before = await book();
    const pending = await createDeal(tenantId, quote(gemelId, '60000', 'לקליטה'));
    expect(pending.dealStatus).toBe('SUBMITTED');
    const waiting = await book();
    expect(waiting.aum).toBe(before.aum);
    expect(waiting.expectedTrailing).toBeCloseTo(before.expectedTrailing + (pending.expectedNetMonthlyOngoing ?? 0), 2);
    expect(waiting.intake.pendingNetScope).toBeCloseTo(before.intake.pendingNetScope + (pending.expectedNetScope ?? 0), 2);

    const absorbed = await absorbDeal(tenantId, pending.id, {});
    const again = await absorbDeal(tenantId, pending.id, {});
    const lines = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ lines: number; balances: number }>(
        db,
        `SELECT (SELECT count(*)::int FROM commission_lines WHERE deal_id = $1) AS lines,
                (SELECT count(*)::int FROM client_asset_balances b WHERE b.asset_id = $2) AS balances`,
        [pending.id, absorbed.assetId],
      ),
    );
    const after = await book();

    expect(absorbed.dealStatus).toBe('ABSORBED');
    expect(absorbed.dealStatusLabel).toBe('נקלט');
    expect(absorbed.recognizedNetScope ?? 0).toBeGreaterThan(0);
    expect(absorbed.absorbedOn).toBe(jerusalemToday());
    expect(absorbed.assetId).toBeTruthy();
    expect(again.id).toBe(absorbed.id);
    expect(again.dealStatus).toBe('ABSORBED');
    expect(again.recognizedNetScope).toBe(absorbed.recognizedNetScope);
    expect(again.assetId).toBe(absorbed.assetId);
    expect(lines[0]?.lines).toBeGreaterThan(0);
    expect(lines[0]?.balances).toBe(1);
    expect(after.aum).toBeCloseTo(before.aum + (absorbed.actualAmount ?? 0), 2);
    expect(after.scope).toBeCloseTo(before.scope + (absorbed.recognizedNetScope ?? 0), 2);
    expect(after.trailing).toBeCloseTo(before.trailing + (absorbed.recognizedNetMonthlyOngoing ?? 0), 2);
    expect(after.expectedTrailing).toBeCloseTo(before.expectedTrailing, 2);
    expect(after.forecastScope).toBeCloseTo(before.forecastScope + (absorbed.recognizedNetScope ?? 0), 2);
    expect(after.intake.submitted).toBe(before.intake.submitted);
    expect(after.assets).toBe(before.assets + 1);
  });
});
