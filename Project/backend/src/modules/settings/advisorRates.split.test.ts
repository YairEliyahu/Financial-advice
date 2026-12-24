import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { assertNotNeonHost } from '../../../../shared/refuseNeon.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction, type Db } from '../../db/transaction.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { COMBINED_GEMEL_STUDY, SPLIT_GEMEL_STUDY, applyAdvisorRates, copySplitGemelStudy } from './advisorRates.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
if (databaseUrl) assertNotNeonHost(databaseUrl, 'TEST_DATABASE_URL');
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, '')) : '';

interface RuleShape {
  kind: string;
  rate_type: string;
  rate_value: string | null;
  calculation_base: string | null;
  payment_frequency: string;
  variant: string | null;
  institution_type_id: string | null;
  institution_id: string | null;
}

async function rulesOf(db: Db, versionId: string, productName: string): Promise<RuleShape[]> {
  return queryRows<RuleShape>(
    db,
    `SELECT r.kind, r.rate_type, r.rate_value::text AS rate_value, r.calculation_base, r.payment_frequency,
            v.name_he AS variant, r.institution_type_id::text AS institution_type_id, r.institution_id::text AS institution_id
     FROM rate_rules r
     JOIN products p ON p.id = r.product_id
     LEFT JOIN product_variants v ON v.id = r.variant_id
     WHERE r.agreement_version_id = $1 AND p.name_he = $2 AND r.active
     ORDER BY r.kind, v.name_he NULLS FIRST, r.institution_type_id NULLS FIRST, r.institution_id NULLS FIRST`,
    [versionId, productName],
  );
}

async function openVersionId(db: Db, tenantId: string): Promise<string> {
  const rows = await queryRows<{ id: string }>(
    db,
    `SELECT id::text FROM agreement_versions WHERE tenant_id = $1 AND valid_to IS NULL ORDER BY valid_from DESC LIMIT 1`,
    [tenantId],
  );
  return rows[0]!.id;
}

describe.skipIf(databaseName !== 'shadow_test')('split גמל / השתלמות rate copy on local shadow_test', () => {
  const tenantId = randomUUID();
  const today = jerusalemToday();

  afterAll(async () => {
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
  });

  it('copies every rate row, partner split, and clawback tier of גמל והשתלמות to both new types, once', async () => {
    const holding = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פיצול גמל סינתטי')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [randomUUID(), tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const versionId = await openVersionId(db, tenantId);
      const combined = await queryRows<{ id: string }>(db, `SELECT id::text FROM products WHERE tenant_id = $1 AND name_he = $2`, [tenantId, COMBINED_GEMEL_STUDY]);
      const maker = await queryRows<{ id: string }>(db, `SELECT id::text FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      await db.query(
        `INSERT INTO partner_split_rules (tenant_id, agreement_version_id, product_id, rate) VALUES ($1, $2, $3, 0.40)`,
        [tenantId, versionId, combined[0]!.id],
      );
      await db.query(
        `INSERT INTO clawback_rules (tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope)
         VALUES ($1, $2, 12, 1, 0, 12, 'provident'), ($1, $2, 24, 0.5, 12, 24, 'provident')`,
        [tenantId, versionId],
      );
      const client = await queryRows<{ id: string }>(
        db,
        `INSERT INTO clients (tenant_id, full_name, normalized_name, status) VALUES ($1, 'לקוח פיצול', 'לקוח פיצול', 'ACTIVE') RETURNING id::text`,
        [tenantId],
      );
      const asset = await queryRows<{ id: string }>(
        db,
        `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
         VALUES ($1, $2, $3, $4, true, '2024-01-01') RETURNING id::text`,
        [tenantId, client[0]!.id, combined[0]!.id, maker[0]!.id],
      );
      return { assetId: asset[0]!.id, combinedId: combined[0]!.id, oldVersionId: versionId };
    });

    const report = await withTenantTransaction(tenantId, (db) => applyAdvisorRates(db, today));
    expect(report.newVersion).toBe(true);
    expect(report.splitGemelStudy.missingProducts).toEqual([]);
    expect(report.splitGemelStudy.rateRules).toBeGreaterThanOrEqual(2);
    // Two types on the old version and on the new one the script opened.
    expect(report.splitGemelStudy.partnerSplits).toBe(4);
    expect(report.splitGemelStudy.clawbackTiers).toBe(4);
    for (const name of SPLIT_GEMEL_STUDY) {
      expect(report.rules.some((rule) => rule.rule.startsWith(`${name} · `) && rule.before === '—')).toBe(true);
    }

    await withTenantTransaction(tenantId, async (db) => {
      const versionId = await openVersionId(db, tenantId);
      expect(versionId).not.toBe(holding.oldVersionId);
      for (const version of [holding.oldVersionId, versionId]) {
        const combined = await rulesOf(db, version, COMBINED_GEMEL_STUDY);
        expect(combined.length).toBeGreaterThan(0);
        for (const name of SPLIT_GEMEL_STUDY) {
          expect(await rulesOf(db, version, name)).toEqual(combined);
        }
      }
      const splits = await queryRows<{ name_he: string; rate: string }>(
        db,
        `SELECT p.name_he, s.rate::text AS rate
         FROM partner_split_rules s JOIN products p ON p.id = s.product_id
         WHERE s.agreement_version_id = $1 ORDER BY p.name_he`,
        [versionId],
      );
      expect(new Set(splits.map((row) => row.name_he))).toEqual(new Set([COMBINED_GEMEL_STUDY, ...SPLIT_GEMEL_STUDY]));
      expect(splits.every((row) => Number(row.rate) === 0.4)).toBe(true);
      const tiers = await queryRows<{ product_scope: string; from_month: number; percent: string }>(
        db,
        `SELECT product_scope, from_month, percent::text AS percent FROM clawback_rules
         WHERE agreement_version_id = $1 AND product_scope IS NOT NULL ORDER BY product_scope, from_month`,
        [versionId],
      );
      expect(tiers).toEqual([
        { product_scope: 'provident', from_month: 0, percent: '1.0000' },
        { product_scope: 'provident', from_month: 12, percent: '0.5000' },
        { product_scope: 'study_fund', from_month: 0, percent: '1.0000' },
        { product_scope: 'study_fund', from_month: 12, percent: '0.5000' },
      ]);
      const kept = await queryRows<{ product_id: string }>(db, `SELECT product_id::text FROM client_assets WHERE id = $1`, [holding.assetId]);
      expect(kept[0]?.product_id).toBe(holding.combinedId);
    });

    const again = await withTenantTransaction(tenantId, (db) => applyAdvisorRates(db, today));
    expect(again.newVersion).toBe(false);
    expect(again.splitGemelStudy).toEqual({ missingProducts: [], rateRules: 0, partnerSplits: 0, clawbackTiers: 0 });
    expect(again.rules.every((rule) => rule.before === rule.after)).toBe(true);
  });

  it('reports the new types as missing instead of failing when the catalog does not have them yet', async () => {
    const report = await withTenantTransaction(tenantId, async (db) => {
      await db.query(`UPDATE products SET name_he = name_he || ' (ישן)' WHERE name_he = ANY($1::text[])`, [[...SPLIT_GEMEL_STUDY]]);
      try {
        return await copySplitGemelStudy(db, await openVersionId(db, tenantId));
      } finally {
        await db.query(`UPDATE products SET name_he = replace(name_he, ' (ישן)', '') WHERE name_he LIKE '% (ישן)'`);
      }
    });
    expect(report).toEqual({ missingProducts: [...SPLIT_GEMEL_STUDY], rateRules: 0, partnerSplits: 0, clawbackTiers: 0 });
  });
});
