import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { gatheringCounts } from '../clawback/clawback.rules.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';
import { absorbDeal, clientLeft, createDeal } from './deals.service.js';
import { priceDeal } from './deals.pricing.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const migrationPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../db/migrations/041_niyud_as_raise.sql',
);

async function migrationSql(): Promise<string> {
  return readFile(migrationPath, 'utf8');
}

async function runConvertTwice(tenantId: string): Promise<void> {
  await withOwnerTenantTransaction(tenantId, async (db) => {
    await db.query(`SELECT convert_niyud_kind_for_current_tenant()`);
    await db.query(`SELECT convert_niyud_kind_for_current_tenant()`);
  });
}

describe.skipIf(!databaseUrl)('ניוד counts as a raise', () => {
  const tenantId = randomUUID();
  const mergeTenantId = randomUUID();

  beforeAll(async () => {
    if (!databaseUrl) return;
    await seedAdvisor(tenantId, 'בדיקת ניוד');
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await purgeTenant(tenantId).catch(() => undefined);
    await purgeTenant(mergeTenantId).catch(() => undefined);
    await closePool();
  });

  async function seedAdvisor(id: string, name: string): Promise<{
    clientId: string;
    savingsId: string;
    phoenixId: string;
    cashKindId: string;
    niyudKindId: string;
  }> {
    const clientId = randomUUID();
    await withOwnerTenantTransaction(id, async (db) => {
      await db.query(`INSERT INTO tenants (id, name, clawback_enabled) VALUES ($1, $2, true)`, [id, name]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), id],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [randomUUID(), id],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      await db.query(
        `DELETE FROM clawback_rules
         WHERE tenant_id = $1
           AND product_scope IS NULL`,
        [id],
      );
      await db.query(
        `INSERT INTO clawback_rules (tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope)
         SELECT $1, version.id, seed.to_month, seed.percent, seed.from_month, seed.to_month, seed.product_scope
         FROM agreement_versions version
         CROSS JOIN (VALUES
           ('pension', 0, 12, 1::numeric),
           ('pension', 12, 24, 0.5),
           ('provident', 0, 12, 1),
           ('provident', 12, 24, 0.5),
           ('study_fund', 0, 12, 1),
           ('study_fund', 12, 24, 0.5),
           ('investment_provident', 0, 12, 1),
           ('investment_provident', 12, 24, 0.5),
           ('savings', 0, 12, 1),
           ('savings', 12, 24, 0.5)
         ) AS seed(product_scope, from_month, to_month, percent)
         WHERE version.tenant_id = $1
           AND NOT EXISTS (
             SELECT 1 FROM clawback_rules existing
             WHERE existing.agreement_version_id = version.id
               AND existing.product_scope = seed.product_scope
               AND existing.from_month = seed.from_month
               AND existing.institution_id IS NULL
           )`,
        [id],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח סינתטי', 'לקוח סינתטי', 'ACTIVE')`,
        [clientId, id],
      );
    });
    return withTenantTransaction(id, async (db) => {
      const savings = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [id]);
      const phoenix = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [id]);
      const cash = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש'`, [id]);
      const niyud = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'ניוד' AND active`,
        [id],
      );
      const leftover = await queryRows<{ n: number }>(
        db,
        `SELECT count(*)::int AS n FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'ניוד פנימי' AND active`,
        [id],
      );
      if (!savings[0] || !phoenix[0] || !cash[0] || !niyud[0]) throw new Error('catalog missing');
      expect(leftover[0]?.n ?? 0).toBe(0);
      return {
        clientId,
        savingsId: savings[0].id,
        phoenixId: phoenix[0].id,
        cashKindId: cash[0].id,
        niyudKindId: niyud[0].id,
      };
    });
  }

  it('quotes scope and trailing for ניוד exactly as for כסף חדש', async () => {
    const catalog = await withTenantTransaction(tenantId, async (db) => {
      const savings = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [tenantId]);
      const phoenix = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      const cash = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש'`, [tenantId]);
      const niyud = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'ניוד' AND active`, [tenantId]);
      if (!savings[0] || !phoenix[0] || !cash[0] || !niyud[0]) throw new Error('catalog missing');
      return { savingsId: savings[0].id, phoenixId: phoenix[0].id, cashKindId: cash[0].id, niyudKindId: niyud[0].id };
    });
    const priced = await withTenantTransaction(tenantId, async (db) => {
      const cash = await priceDeal(db, {
        productId: catalog.savingsId,
        dealKindId: catalog.cashKindId,
        manufacturerId: catalog.phoenixId,
        dealDate: '2026-12-09',
        aumAmount: '1000000',
        depositType: 'one_time',
        oneTimeAmount: '1000000',
      });
      const niyud = await priceDeal(db, {
        productId: catalog.savingsId,
        dealKindId: catalog.niyudKindId,
        manufacturerId: catalog.phoenixId,
        dealDate: '2026-12-09',
        aumAmount: '1000000',
        depositType: 'one_time',
        oneTimeAmount: '1000000',
      });
      return { cash, niyud };
    });
    expect(priced.niyud.quote.countsAsRaise).toBe(true);
    expect(priced.niyud.quote.clawbackApplies).toBe(true);
    expect(priced.niyud.quote.legacy.netScope).toBe(priced.cash.quote.legacy.netScope);
    expect(priced.niyud.quote.legacy.grossScope).toBe(priced.cash.quote.legacy.grossScope);
    expect(priced.niyud.quote.figures.trailingMonthlyNetAgorot).toBe(priced.cash.quote.figures.trailingMonthlyNetAgorot);
    expect(priced.niyud.quote.figures.trailingAnnualNetAgorot).toBe(priced.cash.quote.figures.trailingAnnualNetAgorot);
    expect(priced.niyud.quote.legacy.netScope).toBe('3813.56');
    expect(Number(priced.niyud.quote.figures.trailingMonthlyNetAgorot)).toBeGreaterThan(0);
  });

  it('includes a ניוד deal once in dashboard net raise', async () => {
    const catalog = await withTenantTransaction(tenantId, async (db) => {
      const savings = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [tenantId]);
      const phoenix = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      const niyud = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'ניוד' AND active`, [tenantId]);
      const client = await queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE tenant_id = $1 LIMIT 1`, [tenantId]);
      if (!savings[0] || !phoenix[0] || !niyud[0] || !client[0]) throw new Error('catalog missing');
      return { savingsId: savings[0].id, phoenixId: phoenix[0].id, niyudKindId: niyud[0].id, clientId: client[0].id };
    });
    const before = await dashboard(tenantId, 2026, 12, 'month');
    const beforeNet = before.board.kpis.find((item) => item.id === 'netRaise')?.value ?? 0;
    await createDeal(tenantId, {
      clientId: catalog.clientId,
      productId: catalog.savingsId,
      manufacturerId: catalog.phoenixId,
      dealKindId: catalog.niyudKindId,
      dealDate: '2026-12-09',
      aumAmount: '250000',
      depositType: 'one_time',
      oneTimeAmount: '250000',
    });
    const after = await dashboard(tenantId, 2026, 12, 'month');
    const afterNet = after.board.kpis.find((item) => item.id === 'netRaise')?.value ?? 0;
    expect(afterNet).toBe(beforeNet + 250000);
    const raises = after.board.kpis.find((item) => item.id === 'raises');
    expect(raises?.value).toBe((before.board.kpis.find((item) => item.id === 'raises')?.value ?? 0) + 250000);
  });

  it('applies the same clawback tiers to ניוד as to כסף חדש', async () => {
    expect(gatheringCounts('ניוד')).toBe(true);
    const catalog = await withTenantTransaction(tenantId, async (db) => {
      const savings = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [tenantId]);
      const phoenix = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      const cash = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש'`, [tenantId]);
      const niyud = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'ניוד' AND active`, [tenantId]);
      const client = await queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE tenant_id = $1 LIMIT 1`, [tenantId]);
      if (!savings[0] || !phoenix[0] || !cash[0] || !niyud[0] || !client[0]) throw new Error('catalog missing');
      return {
        savingsId: savings[0].id,
        phoenixId: phoenix[0].id,
        cashKindId: cash[0].id,
        niyudKindId: niyud[0].id,
        clientId: client[0].id,
      };
    });

    async function claw(kindId: string, dealDate: string, leftOn: string) {
      const created = await createDeal(tenantId, {
        clientId: catalog.clientId,
        productId: catalog.savingsId,
        manufacturerId: catalog.phoenixId,
        dealKindId: kindId,
        dealDate,
        aumAmount: '1000000',
        depositType: 'one_time',
        oneTimeAmount: '1000000',
      });
      await absorbDeal(tenantId, created.id, { actualAmount: '1000000' }, { absorbedOn: dealDate });
      return clientLeft(tenantId, created.id, leftOn);
    }

    const niyudEarly = await claw(catalog.niyudKindId, '2024-01-15', '2024-06-15');
    const cashEarly = await claw(catalog.cashKindId, '2024-01-15', '2024-06-15');
    expect(niyudEarly.applied).toBe(true);
    expect(cashEarly.applied).toBe(true);
    expect(niyudEarly.line?.amountAgorot).toBe(cashEarly.line?.amountAgorot);
    expect(niyudEarly.line?.netAgorot).toBe(cashEarly.line?.netAgorot);

    const niyudHalf = await claw(catalog.niyudKindId, '2024-01-15', '2025-02-15');
    const cashHalf = await claw(catalog.cashKindId, '2024-01-15', '2025-02-15');
    expect(niyudHalf.applied).toBe(true);
    expect(cashHalf.applied).toBe(true);
    expect(niyudHalf.line?.amountAgorot).toBe(cashHalf.line?.amountAgorot);
    expect(niyudHalf.line?.netAgorot).toBe(cashHalf.line?.netAgorot);

    const niyudLate = await claw(catalog.niyudKindId, '2024-01-15', '2026-02-15');
    expect(niyudLate.applied).toBe(false);
  });

  it('migration 041 is idempotent and converts an existing snapshot flag', async () => {
    const sql = await migrationSql();
    expect(sql).toContain('convert_niyud_kind_for_current_tenant');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    const dealId = randomUUID();
    const amounts = {
      expectedGross: '1882.97',
      expectedNet: '718.12',
    };
    await withOwnerTenantTransaction(tenantId, async (db) => {
      const current = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'ניוד'`,
        [tenantId],
      );
      const kindId = current[0]?.id;
      if (!kindId) throw new Error('ניוד missing');
      await db.query(
        `UPDATE deal_kinds
         SET name_he = 'ניוד פנימי', counts_as_raise = false, pays_scope = true, clawback_applies = true
         WHERE id = $1`,
        [kindId],
      );
      const client = await queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE tenant_id = $1 LIMIT 1`, [tenantId]);
      const maker = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_kind_id, deal_date,
           expected_amount, expected_gross_scope, expected_net_scope, deal_status, reconciliation_status,
           calculation_snapshot, rule_snapshot
         ) VALUES (
           $1, $2, $3, $4, 'SAVINGS', $5, '2026-12-09',
           100000, $6, $7, 'ABSORBED', 'MATCHED',
           $8::jsonb, $8::jsonb
         )`,
        [
          dealId,
          tenantId,
          client[0]?.id,
          maker[0]?.id,
          kindId,
          amounts.expectedGross,
          amounts.expectedNet,
          JSON.stringify({
            countsAsRaise: false,
            dealKindName: 'ניוד פנימי',
            amounts: { scopeGrossAgorot: '188297', scopeNetAgorot: '71812' },
          }),
        ],
      );
    });

    await runConvertTwice(tenantId);

    const stored = await withTenantTransaction(tenantId, async (db) => {
      const kinds = await queryRows<{ name_he: string; counts_as_raise: boolean; pays_scope: boolean; trailing_policy: string; clawback_applies: boolean; active: boolean }>(
        db,
        `SELECT name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies, active
         FROM deal_kinds WHERE tenant_id = $1 AND name_he IN ('ניוד', 'ניוד פנימי', 'כסף חדש')
         ORDER BY name_he`,
        [tenantId],
      );
      const deal = await queryRows<{
        expected_gross_scope: string;
        expected_net_scope: string;
        snap_raise: string;
        snap_name: string | null;
        rule_raise: string;
        kind_name: string;
      }>(
        db,
        `SELECT d.expected_gross_scope::text, d.expected_net_scope::text,
                d.calculation_snapshot->>'countsAsRaise' AS snap_raise,
                d.calculation_snapshot->>'dealKindName' AS snap_name,
                d.rule_snapshot->>'countsAsRaise' AS rule_raise,
                dk.name_he AS kind_name
         FROM deals d
         JOIN deal_kinds dk ON dk.id = d.deal_kind_id
         WHERE d.id = $1`,
        [dealId],
      );
      const locked = await queryRows<{ relname: string; rls: boolean; forced: boolean }>(
        db,
        `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS forced
         FROM pg_class
         WHERE relname IN ('deal_kinds', 'deals', 'client_assets', 'expected_deals')`,
      );
      return { kinds, deal: deal[0], locked };
    });

    const cash = stored.kinds.find((kind) => kind.name_he === 'כסף חדש');
    const niyud = stored.kinds.find((kind) => kind.name_he === 'ניוד');
    expect(stored.kinds.some((kind) => kind.name_he === 'ניוד פנימי' && kind.active)).toBe(false);
    expect(niyud).toMatchObject({
      counts_as_raise: true,
      pays_scope: true,
      clawback_applies: true,
      trailing_policy: cash?.trailing_policy,
      active: true,
    });
    expect(stored.deal).toMatchObject({
      expected_gross_scope: amounts.expectedGross,
      expected_net_scope: amounts.expectedNet,
      snap_raise: 'true',
      snap_name: 'ניוד',
      rule_raise: 'true',
      kind_name: 'ניוד',
    });
    for (const table of ['deal_kinds', 'deals', 'client_assets', 'expected_deals']) {
      expect(stored.locked.find((row) => row.relname === table)).toMatchObject({ rls: true, forced: true });
    }
  });

  it('repoints deals when a ניוד row already exists and deactivates the old kind', async () => {
    const sql = await migrationSql();
    expect(sql).toContain('ניוד פנימי');
    const dealId = randomUUID();
    const clientId = randomUUID();
    await withOwnerTenantTransaction(mergeTenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'מיזוג ניוד')`, [mergeTenantId]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'חברה', 'INSURANCE')`,
        [randomUUID(), mergeTenantId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח', 'לקוח', 'ACTIVE')`,
        [clientId, mergeTenantId],
      );
      await db.query(
        `INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies, active)
         VALUES
           ($1, 'כסף חדש', true, true, 'standard', true, true),
           ($1, 'ניוד פנימי', false, true, 'standard', true, true),
           ($1, 'ניוד', true, true, 'standard', true, true)`,
        [mergeTenantId],
      );
      const oldKind = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'ניוד פנימי'`,
        [mergeTenantId],
      );
      const maker = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1`, [mergeTenantId]);
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_kind_id, deal_date,
           expected_amount, expected_gross_scope, expected_net_scope, deal_status, reconciliation_status,
           calculation_snapshot
         ) VALUES (
           $1, $2, $3, $4, 'SAVINGS', $5, '2026-11-01',
           50000, 10, 4, 'ABSORBED', 'MATCHED', '{"countsAsRaise":false}'::jsonb
         )`,
        [dealId, mergeTenantId, clientId, maker[0]?.id, oldKind[0]?.id],
      );
    });
    await runConvertTwice(mergeTenantId);

    const result = await withTenantTransaction(mergeTenantId, async (db) => {
      const kinds = await queryRows<{ name_he: string; active: boolean }>(
        db,
        `SELECT name_he, active FROM deal_kinds WHERE tenant_id = $1 AND name_he IN ('ניוד', 'ניוד פנימי') ORDER BY name_he`,
        [mergeTenantId],
      );
      const deal = await queryRows<{ kind_name: string; snap_raise: string; expected_gross_scope: string }>(
        db,
        `SELECT dk.name_he AS kind_name, d.calculation_snapshot->>'countsAsRaise' AS snap_raise,
                d.expected_gross_scope::text
         FROM deals d JOIN deal_kinds dk ON dk.id = d.deal_kind_id
         WHERE d.id = $1`,
        [dealId],
      );
      return { kinds, deal: deal[0] };
    });
    expect(result.kinds.find((kind) => kind.name_he === 'ניוד')?.active).toBe(true);
    expect(result.kinds.find((kind) => kind.name_he === 'ניוד פנימי')?.active).toBe(false);
    expect(result.deal).toMatchObject({ kind_name: 'ניוד', snap_raise: 'true', expected_gross_scope: '10.00' });
  });
});
