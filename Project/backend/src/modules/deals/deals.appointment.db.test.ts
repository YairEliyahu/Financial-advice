import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { INHERITANCE_APPOINTMENT, INHERITANCE_REQUIRED, INHERITANCE_TRANSFER } from '../../../../shared/appointment.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { loadTrailingBook, loadTrailingInstitutions } from '../dashboard/trailingBook.js';
import { priceDeal } from './deals.pricing.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('agent appointment catalog', () => {
  const tenantId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM investment_tracks WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('seeds one מינוי סוכן, requires the four-seasons choice, and prices all six modes', async () => {
    const houseId = randomUUID();
    const insurerId = randomUUID();
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת מינוי')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'בית בדיקה', 'INVESTMENT_HOUSE')`, [
        houseId,
        tenantId,
      ]);
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'חברת בדיקה', 'INSURANCE')`, [
        insurerId,
        tenantId,
      ]);
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await db.query(`SELECT seed_advisor_catalog_for_current_tenant()`);
    });

    const catalog = await withTenantTransaction(tenantId, async (db) => {
      const kinds = await queryRows<{
        name_he: string;
        counts_as_raise: boolean;
        pays_scope: boolean;
        trailing_policy: string;
        clawback_applies: boolean;
      }>(
        db,
        `SELECT name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies
         FROM deal_kinds WHERE tenant_id = $1 ORDER BY name_he`,
        [tenantId],
      );
      const locked = await queryRows<{ relname: string; rls: boolean; forced: boolean }>(
        db,
        `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS forced
         FROM pg_class
         WHERE relname IN ('deal_kinds', 'deals', 'client_assets', 'expected_deals')`,
      );
      return { kinds, locked };
    });

    expect(catalog.kinds.filter((kind) => kind.name_he === 'מינוי סוכן')).toHaveLength(1);
    expect(catalog.kinds.some((kind) => kind.name_he === 'מינוי סוכן ללא העברה')).toBe(false);
    expect(catalog.kinds.find((kind) => kind.name_he === 'מינוי סוכן')).toMatchObject({
      counts_as_raise: false,
      pays_scope: false,
      trailing_policy: 'insurer_only',
      clawback_applies: false,
    });
    expect(catalog.kinds.find((kind) => kind.name_he === 'מינוי סוכן (ארבע עונות)')).toMatchObject({
      counts_as_raise: false,
      pays_scope: false,
      clawback_applies: false,
    });
    for (const table of ['deal_kinds', 'deals', 'client_assets', 'expected_deals']) {
      expect(catalog.locked.find((row) => row.relname === table)).toMatchObject({ rls: true, forced: true });
    }

    const priced = await withTenantTransaction(tenantId, async (db) => {
      const products = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [tenantId]);
      const kinds = await queryRows<{ id: string; name_he: string }>(db, `SELECT id, name_he FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      const productId = products[0]?.id;
      const appointmentId = kinds.find((kind) => kind.name_he === 'מינוי סוכן')?.id;
      const fourId = kinds.find((kind) => kind.name_he === 'מינוי סוכן (ארבע עונות)')?.id;
      if (!productId || !appointmentId || !fourId) throw new Error('catalog missing');

      await expect(
        priceDeal(db, {
          productId,
          dealKindId: fourId,
          manufacturerId: houseId,
          dealDate: '2024-06-01',
          aumAmount: '1000000',
        }),
      ).rejects.toThrow(INHERITANCE_REQUIRED);

      const cases = [
        { dealKindId: appointmentId, origin: null, manufacturerId: houseId, trailing: false },
        { dealKindId: appointmentId, origin: null, manufacturerId: insurerId, trailing: true },
        { dealKindId: fourId, origin: INHERITANCE_TRANSFER, manufacturerId: houseId, trailing: true },
        { dealKindId: fourId, origin: INHERITANCE_TRANSFER, manufacturerId: insurerId, trailing: true },
        { dealKindId: fourId, origin: INHERITANCE_APPOINTMENT, manufacturerId: houseId, trailing: false },
        { dealKindId: fourId, origin: INHERITANCE_APPOINTMENT, manufacturerId: insurerId, trailing: true },
      ] as const;

      const results = [];
      for (const item of cases) {
        const deal = await priceDeal(db, {
          productId,
          dealKindId: item.dealKindId,
          manufacturerId: item.manufacturerId,
          dealDate: '2024-06-01',
          aumAmount: '1000000',
          depositType: 'one_time',
          oneTimeAmount: '1000000',
          ...(item.origin ? { inheritanceOrigin: item.origin } : {}),
        });
        results.push({ trailing: item.trailing, deal });
      }
      return results;
    });

    expect(priced).toHaveLength(6);
    for (const item of priced) {
      expect(item.deal.quote.countsAsRaise).toBe(false);
      expect(item.deal.quote.clawbackApplies).toBe(false);
      expect(item.deal.quote.legacy.grossScope).toBe('0.00');
      expect(item.deal.quote.legacy.netScope).toBe('0.00');
      expect(item.deal.snapshot.appointmentRule ?? '').toContain('אין עמלת היקף');
      expect(item.deal.snapshot.clawbackApplies).toBe(false);
      const trailing = item.deal.quote.figures.trailingMonthlyNetAgorot;
      if (item.trailing) expect(Number(trailing)).toBeGreaterThan(0);
      else expect(trailing === '0' || trailing == null).toBe(true);
    }
  });

  it('pays book trailing only where the appointment rule allows it', async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_app`);
      const product = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE name_he = 'חיסכון'`, []);
      const house = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE manufacturer_type = 'INVESTMENT_HOUSE'`, []);
      const insurer = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE manufacturer_type = 'INSURANCE'`, []);
      const appointment = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE name_he = 'מינוי סוכן'`, []);
      const four = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE name_he = 'מינוי סוכן (ארבע עונות)'`, []);
      const clientId = randomUUID();
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח בדיקה', 'לקוח בדיקה', 'ACTIVE')`,
        [clientId, tenantId],
      );
      const productId = product[0]?.id;
      const houseId = house[0]?.id;
      const insurerId = insurer[0]?.id;
      const appointmentId = appointment[0]?.id;
      const fourId = four[0]?.id;
      if (!productId || !houseId || !insurerId || !appointmentId || !fourId) throw new Error('catalog missing');

      async function holding(kindId: string, institutionId: string, origin: string | null): Promise<void> {
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
        const assetId = randomUUID();
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on, deal_kind_id, inheritance_origin
           ) VALUES ($1, $2, $3, $4, $5, true, 'active', '2024-01-01', $6, $7)`,
          [assetId, tenantId, clientId, productId, institutionId, kindId, origin],
        );
        await db.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES ($1, $2, '2024-06-01', 100000000)`,
          [tenantId, assetId],
        );
      }

      const cases = [
        { kindId: appointmentId, institutionId: houseId, origin: null, trailing: false },
        { kindId: appointmentId, institutionId: insurerId, origin: null, trailing: true },
        { kindId: fourId, institutionId: houseId, origin: INHERITANCE_TRANSFER, trailing: true },
        { kindId: fourId, institutionId: insurerId, origin: INHERITANCE_TRANSFER, trailing: true },
        { kindId: fourId, institutionId: houseId, origin: INHERITANCE_APPOINTMENT, trailing: false },
        { kindId: fourId, institutionId: insurerId, origin: INHERITANCE_APPOINTMENT, trailing: true },
      ];
      for (const item of cases) {
        await holding(item.kindId, item.institutionId, item.origin);
        const book = await loadTrailingBook(db, '2024-07-01', '2024-08-01');
        const institutions = await loadTrailingInstitutions(db, '2024-07-01', '2024-08-01');
        const net = institutions.reduce((sum, row) => sum + row.monthlyNetAgorot, 0n);
        if (item.trailing) {
          expect(book.monthlyNetAgorot).toBeGreaterThan(0);
          expect(net > 0n).toBe(true);
        } else {
          expect(book.monthlyNetAgorot).toBe(0);
          expect(net).toBe(0n);
        }
      }
    });
  });

  it('treats a pension appointment holding as a known zero with no missing trailing rule', async () => {
    const pensionTenant = randomUUID();
    await withOwnerTenantTransaction(pensionTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת פנסיה נפרעים')`, [pensionTenant]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), pensionTenant],
      );
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'בית בדיקה', 'INVESTMENT_HOUSE')`, [
        randomUUID(),
        pensionTenant,
      ]);
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'חברת בדיקה', 'INSURANCE')`, [
        randomUUID(),
        pensionTenant,
      ]);
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await db.query(`SELECT seed_advisor_catalog_for_current_tenant()`);
    });
    try {
    await withTenantTransaction(pensionTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_app`);
      const product = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE name_he = 'פנסיה'`, []);
      const house = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE manufacturer_type = 'INVESTMENT_HOUSE'`, []);
      const insurer = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE manufacturer_type = 'INSURANCE'`, []);
      const appointment = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE name_he = 'מינוי סוכן'`, []);
      const four = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE name_he = 'מינוי סוכן (ארבע עונות)'`, []);
      const clientId = randomUUID();
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח פנסיה', 'לקוח פנסיה', 'ACTIVE')`,
        [clientId, pensionTenant],
      );
      const productId = product[0]?.id;
      const houseId = house[0]?.id;
      const insurerId = insurer[0]?.id;
      const appointmentId = appointment[0]?.id;
      const fourId = four[0]?.id;
      if (!productId || !houseId || !insurerId || !appointmentId || !fourId) throw new Error('catalog missing');

      async function holding(kindId: string, institutionId: string, origin: string | null): Promise<void> {
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [pensionTenant]);
        const assetId = randomUUID();
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on, deal_kind_id, inheritance_origin
           ) VALUES ($1, $2, $3, $4, $5, true, 'active', '2024-01-01', $6, $7)`,
          [assetId, pensionTenant, clientId, productId, institutionId, kindId, origin],
        );
        await db.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES ($1, $2, '2024-06-01', 100000000)`,
          [pensionTenant, assetId],
        );
      }

      const cases = [
        { kindId: appointmentId, institutionId: houseId, origin: null },
        { kindId: appointmentId, institutionId: insurerId, origin: null },
        { kindId: fourId, institutionId: houseId, origin: INHERITANCE_TRANSFER },
        { kindId: fourId, institutionId: insurerId, origin: INHERITANCE_TRANSFER },
        { kindId: fourId, institutionId: houseId, origin: INHERITANCE_APPOINTMENT },
        { kindId: fourId, institutionId: insurerId, origin: INHERITANCE_APPOINTMENT },
      ];
      for (const item of cases) {
        await holding(item.kindId, item.institutionId, item.origin);
        const book = await loadTrailingBook(db, '2024-07-01', '2024-08-01');
        expect(book.monthlyNetAgorot).toBe(0);
        expect(book.monthlyGrossAgorot).toBe(0);
        expect(book.missingRuleCount).toBe(0);
      }

      const paying = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE name_he = 'כסף חדש'`, []);
      await holding(paying[0]?.id ?? '', insurerId, null);
      expect((await loadTrailingBook(db, '2024-07-01', '2024-08-01')).missingRuleCount).toBe(1);
    });

    await withOwnerTenantTransaction(pensionTenant, async (db) => {
      await db.query(
        `UPDATE rate_rules SET active = false
         WHERE tenant_id = $1 AND kind = 'trailing'
           AND product_id = (SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון')`,
        [pensionTenant],
      );
      await db.query(
        `UPDATE client_assets
         SET product_id = (SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'),
             deal_kind_id = (SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'מינוי סוכן')
         WHERE tenant_id = $1`,
        [pensionTenant],
      );
    });
    const missing = await withTenantTransaction(pensionTenant, (db) => loadTrailingBook(db, '2024-07-01', '2024-08-01'));
    expect(missing.missingRuleCount).toBe(1);
    } finally {
      await withOwnerTenantTransaction(pensionTenant, async (db) => {
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM investment_tracks WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM products WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [pensionTenant]);
        await db.query(`DELETE FROM tenants WHERE id = $1`, [pensionTenant]);
      }).catch(() => undefined);
    }
  });
});
