import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { assertNotNeonHost } from '../../../../shared/refuseNeon.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { loadScopeNet } from '../dashboard/dashboard.income.js';
import { applyAdvisorRates, PILOT_TENANT_ID } from '../settings/advisorRates.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import {
  IMPORT_ABSORB_FROM,
  absorbSubmittedImportDeals,
  assertImportAbsorbTarget,
  confirmTenantFromArgv,
} from '../../../db/absorbImportedGatherings.js';
import { createDeal } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
if (databaseUrl) assertNotNeonHost(databaseUrl, 'TEST_DATABASE_URL');
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, '')) : '';
const localShadow = databaseName === 'shadow_test';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';

describe('imported gathering backfill refuses Neon without both gates', () => {
  it('requires the pilot tenant, and SEED_TARGET=production off shadow_test', () => {
    expect(() =>
      assertImportAbsorbTarget({ databaseName: 'neondb', host: 'ep-example.neon.tech', seedTarget: undefined, confirmTenant: undefined }),
    ).toThrow(/pilot tenant/);
    expect(() =>
      assertImportAbsorbTarget({
        databaseName: 'neondb',
        host: 'ep-example.neon.tech',
        seedTarget: 'production',
        confirmTenant: undefined,
      }),
    ).toThrow(/pilot tenant/);
    expect(() =>
      assertImportAbsorbTarget({
        databaseName: 'neondb',
        host: 'ep-example.neon.tech',
        seedTarget: undefined,
        confirmTenant: PILOT_TENANT_ID,
      }),
    ).toThrow(/SEED_TARGET=production/);
    expect(() =>
      assertImportAbsorbTarget({
        databaseName: 'neondb',
        host: 'ep-example.neon.tech',
        seedTarget: 'production',
        confirmTenant: OTHER_TENANT,
      }),
    ).toThrow(/pilot tenant/);
    expect(() =>
      assertImportAbsorbTarget({
        databaseName: 'shadow_test',
        host: 'ep-example.neon.tech',
        seedTarget: undefined,
        confirmTenant: PILOT_TENANT_ID,
      }),
    ).toThrow(/SEED_TARGET=production/);
    expect(() =>
      assertImportAbsorbTarget({
        databaseName: 'neondb',
        host: 'ep-example.neon.tech',
        seedTarget: 'production',
        confirmTenant: PILOT_TENANT_ID,
      }),
    ).not.toThrow();
    expect(() =>
      assertImportAbsorbTarget({
        databaseName: 'shadow_test',
        host: '127.0.0.1',
        seedTarget: undefined,
        confirmTenant: PILOT_TENANT_ID,
      }),
    ).not.toThrow();
    expect(confirmTenantFromArgv(['node', 'absorbImportedGatherings.ts', `--confirm-tenant=${PILOT_TENANT_ID}`])).toBe(
      PILOT_TENANT_ID,
    );
    expect(() =>
      confirmTenantFromArgv(['node', `--confirm-tenant=${PILOT_TENANT_ID}`, `--confirm-tenant=${OTHER_TENANT}`]),
    ).toThrow(/once/);
    expect(IMPORT_ABSORB_FROM).toBe('2026-12-01');
  });
});

describe.skipIf(!databaseUrl || !localShadow)('imported gathering backfill on shadow_test', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl || !localShadow) return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('absorbs December submitted gatherings once and leaves earlier deals submitted', async () => {
    const catalog = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת קליטת ייבוא')`, [tenantId]);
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
      const ids = await queryRows<{ product_id: string; institution_id: string }>(
        db,
        `SELECT p.id AS product_id, m.id AS institution_id
         FROM products p, manufacturers m
         WHERE p.tenant_id = $1 AND p.name_he = 'ניהול תיקים'
           AND m.tenant_id = $1 AND m.name_he = 'מור'`,
        [tenantId],
      );
      const row = ids[0];
      if (!row) throw new Error('CATALOG');
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח קליטה', 'לקוח קליטה', 'ACTIVE')`,
        [clientId, tenantId],
      );
      return row;
    });

    const december = await createDeal(tenantId, {
      clientId,
      productId: catalog.product_id,
      manufacturerId: catalog.institution_id,
      dealDate: '2026-12-08',
      depositType: 'one_time',
      oneTimeAmount: '80000',
      aumAmount: '80000',
    });
    const november = await createDeal(tenantId, {
      clientId,
      productId: catalog.product_id,
      manufacturerId: catalog.institution_id,
      dealDate: '2026-11-15',
      depositType: 'one_time',
      oneTimeAmount: '10000',
      aumAmount: '10000',
    });

    const before = await withTenantTransaction(tenantId, async (db) => {
      const lines = await queryRows<{ id: string; kind: string; net_agorot: string }>(
        db,
        `SELECT id::text, kind, net_agorot::text
         FROM commission_lines
         WHERE deal_id = $1 AND voided_at IS NULL
         ORDER BY kind, id`,
        [december.id],
      );
      const scope = await loadScopeNet(db, '2026-12-01', '2027-01-01');
      return { lines, scope: scope.scopeNet };
    });
    expect(before.scope).toBe(0);
    expect(before.lines.map((line) => line.kind).sort()).toEqual(['scope', 'trailing']);

    const first = await withTenantTransaction(tenantId, (db) => absorbSubmittedImportDeals(db, tenantId));
    const second = await withTenantTransaction(tenantId, (db) => absorbSubmittedImportDeals(db, tenantId));

    const stored = await withTenantTransaction(tenantId, async (db) => {
      const deals = await queryRows<{
        id: string;
        deal_date: string;
        deal_status: string;
        absorbed_on: string | null;
        expected_net: string | null;
        recognized_net: string | null;
        expected_monthly: string | null;
        recognized_monthly: string | null;
      }>(
        db,
        `SELECT id::text, deal_date::text, deal_status, absorbed_on::text,
                expected_net_scope::text AS expected_net,
                recognized_net_scope::text AS recognized_net,
                expected_net_monthly_ongoing::text AS expected_monthly,
                recognized_net_monthly_ongoing::text AS recognized_monthly
         FROM deals WHERE tenant_id = $1 ORDER BY deal_date`,
        [tenantId],
      );
      const lines = await queryRows<{ id: string; kind: string; net_agorot: string }>(
        db,
        `SELECT id::text, kind, net_agorot::text
         FROM commission_lines
         WHERE deal_id = $1 AND voided_at IS NULL
         ORDER BY kind, id`,
        [december.id],
      );
      const scope = await loadScopeNet(db, '2026-12-01', '2027-01-01');
      return { deals, lines, scope: scope.scopeNet };
    });

    const board = await dashboard(tenantId, 2026, 12, 'month');
    const scopeKpi = board.board.kpis.find((kpi) => kpi.id === 'scope')?.value;

    expect(first.absorbed).toBe(1);
    expect(first.commissionLines.before).toEqual(first.commissionLines.after);
    expect(second).toMatchObject({ candidates: 0, absorbed: 0, skipped: 0 });
    expect(stored.lines).toEqual(before.lines);
    expect(stored.deals).toEqual([
      expect.objectContaining({
        id: november.id,
        deal_date: '2026-11-15',
        deal_status: 'SUBMITTED',
        absorbed_on: null,
        recognized_net: null,
      }),
      expect.objectContaining({
        id: december.id,
        deal_date: '2026-12-08',
        deal_status: 'ABSORBED',
        absorbed_on: '2026-12-08',
        expected_net: stored.deals[1]?.expected_net,
        recognized_net: stored.deals[1]?.expected_net,
        recognized_monthly: stored.deals[1]?.expected_monthly,
      }),
    ]);
    expect(Number(stored.deals[1]?.recognized_net)).toBeGreaterThan(0);
    expect(stored.scope).toBeCloseTo(Number(stored.deals[1]?.recognized_net), 2);
    expect(scopeKpi).toBeCloseTo(stored.scope, 2);
    expect(JSON.stringify(first)).not.toMatch(/לקוח/);
  });
});
