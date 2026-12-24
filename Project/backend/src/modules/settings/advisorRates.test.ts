import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { assertNotNeonHost } from '../../../../shared/refuseNeon.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction, withOwnerTenantTransaction, type Db } from '../../db/transaction.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { PILOT_TENANT_ID, applyAdvisorRates, humanRate } from './advisorRates.js';
import { assertRateSeedTarget, confirmTenantFromArgv, seedAdvisorRates } from '../../../db/advisorRates.js';
import { purgeTenant } from '../../test/purgeTenant.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
if (databaseUrl) assertNotNeonHost(databaseUrl, 'TEST_DATABASE_URL');
const databaseName = databaseUrl ? decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, '')) : '';
const localShadow = databaseName === 'shadow_test';

const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';

function dayBefore(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) - 1));
  return date.toISOString().slice(0, 10);
}

describe('advisor rate seed refuses without the production opt-in', () => {
  it('keeps every database other than shadow_test refused', () => {
    expect(() => assertRateSeedTarget({ databaseName: 'neondb', seedTarget: undefined, confirmTenant: undefined })).toThrow(
      /Refusing to seed rates on database neondb\. Expected shadow_test\./,
    );
    expect(() =>
      assertRateSeedTarget({ databaseName: 'neondb', seedTarget: 'production', confirmTenant: undefined }),
    ).toThrow(/Expected shadow_test/);
    expect(() =>
      assertRateSeedTarget({ databaseName: 'neondb', seedTarget: undefined, confirmTenant: PILOT_TENANT_ID }),
    ).toThrow(/Expected shadow_test/);
    expect(() =>
      assertRateSeedTarget({ databaseName: 'neondb', seedTarget: 'production', confirmTenant: OTHER_TENANT }),
    ).toThrow(/pilot tenant/);
    expect(() =>
      assertRateSeedTarget({
        databaseName: 'neondb',
        seedTarget: 'production',
        confirmTenant: PILOT_TENANT_ID,
      }),
    ).not.toThrow();
  });

  it('allows shadow_test without the opt-in and still rejects a different tenant', () => {
    expect(() => assertRateSeedTarget({ databaseName: 'shadow_test', seedTarget: undefined, confirmTenant: undefined })).not.toThrow();
    expect(() => assertRateSeedTarget({ databaseName: 'shadow_test', seedTarget: undefined, confirmTenant: OTHER_TENANT })).toThrow(
      /pilot tenant/,
    );
    expect(confirmTenantFromArgv(['node', 'advisorRates.ts', `--confirm-tenant=${PILOT_TENANT_ID}`])).toBe(PILOT_TENANT_ID);
    expect(() => confirmTenantFromArgv(['node', `--confirm-tenant=${PILOT_TENANT_ID}`, `--confirm-tenant=${OTHER_TENANT}`])).toThrow(
      /pilot tenant/,
    );
  });

  it('formats the rates the way the agreement screen says them', () => {
    expect(humanRate({ kind: 'trailing', rateType: 'percent', rateValue: '0.002832' }, '0.18', '0.10')).toMatch(/% חודשי נטו$/);
    expect(humanRate({ kind: 'scope', rateType: 'per_million', rateValue: '3000' }, '0.18', '0.10')).toBe('₪3,000 למיליון');
    expect(humanRate({ kind: 'scope', rateType: 'none', rateValue: null }, '0.18', '0.10')).toBe('ללא תעריף');
  });
});

async function stamp(db: Db, tenantId: string): Promise<string> {
  const rows = await queryRows<{ stamp: string }>(
    db,
    `SELECT md5(concat_ws('|',
        (SELECT coalesce(string_agg(
           id::text || ':' || xmin::text || ':' || valid_from::text || ':' || coalesce(valid_to::text, '') || ':' || hq_overhead_rate::text,
           ',' ORDER BY id::text), '')
         FROM agreement_versions WHERE tenant_id = $1),
        (SELECT coalesce(string_agg(
           id::text || ':' || xmin::text || ':' || agreement_version_id::text || ':' || kind || ':' || rate_type || ':' || coalesce(rate_value::text, '') || ':' || coalesce(calculation_base, '') || ':' || requires_manual_amount::text,
           ',' ORDER BY id::text), '')
         FROM rate_rules WHERE tenant_id = $1),
        (SELECT coalesce(string_agg(
           id::text || ':' || xmin::text || ':' || coalesce(agreement_version_id::text, '') || ':' || coalesce(rule_snapshot::text, '') || ':' || coalesce(expected_gross_scope::text, '') || ':' || coalesce(expected_net_scope::text, ''),
           ',' ORDER BY id::text), '')
         FROM deals WHERE tenant_id = $1),
        (SELECT coalesce(string_agg(id::text || ':' || xmin::text || ':' || decision_key || ':' || status || ':' || coalesce(value, ''), ',' ORDER BY id::text), '')
         FROM rule_decisions WHERE tenant_id = $1),
        (SELECT coalesce(string_agg(id::text || ':' || xmin::text || ':' || rate::text, ',' ORDER BY id::text), '')
         FROM partner_split_rules WHERE tenant_id = $1),
        (SELECT coalesce(string_agg(id::text || ':' || xmin::text || ':' || percent::text, ',' ORDER BY id::text), '')
         FROM clawback_rules WHERE tenant_id = $1)
      )) AS stamp`,
    [tenantId],
  );
  return rows[0]?.stamp ?? '';
}

async function wipe(tenantId: string): Promise<void> {
  await withOwnerTenantTransaction(tenantId, async (db) => {
    await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM commission_rules WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM investment_tracks WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM task_kinds WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
  });
}

describe.skipIf(!localShadow)('advisor rates on local shadow_test', () => {
  const pastTenant = randomUUID();
  const todayTenant = randomUUID();
  const futureTenant = randomUUID();
  const bystander = randomUUID();
  const today = jerusalemToday();

  afterAll(async () => {
    for (const tenantId of [pastTenant, todayTenant, futureTenant, bystander]) {
      await wipe(tenantId).catch(() => undefined);
    }
    await closePool();
  });

  it('opens a new version when the open one started earlier, and leaves snapshotted deals on the old rates', async () => {
    const versionId = randomUUID();
    const dealId = randomUUID();
    const snapshot = { frozen: true, gross: '111.11' };
    await withOwnerTenantTransaction(pastTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'גרסת עבר')`, [pastTenant]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, pastTenant],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const maker = await queryRows<{ id: string }>(db, `SELECT id::text FROM manufacturers WHERE tenant_id = $1 LIMIT 1`, [pastTenant]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח בדיקת גרסה', 'לקוח בדיקת גרסה', 'ACTIVE')`,
        [randomUUID(), pastTenant],
      );
      const client = await queryRows<{ id: string }>(db, `SELECT id::text FROM clients WHERE tenant_id = $1`, [pastTenant]);
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
           expected_gross_scope, expected_net_scope, rule_snapshot, calculation_snapshot,
           deal_status, reconciliation_status, agreement_version_id
         ) VALUES (
           $1, $2, $3, $4, 'SAVINGS', '2024-03-15', 1000,
           111.11, 42.00, $5::jsonb, '{"kept":true}'::jsonb,
           'ABSORBED', 'MATCHED', $6
         )`,
        [dealId, pastTenant, client[0]!.id, maker[0]!.id, JSON.stringify(snapshot), versionId],
      );
    });
    await withTenantTransaction(bystander, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'דייר אחר')`, [bystander]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2019-01-01', 0.17, 0.05, 0.40)`,
        [randomUUID(), bystander],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון')`, [randomUUID(), bystander]);
    });
    const bystanderBefore = await withOwnerTenantTransaction(bystander, (db) => stamp(db, bystander));
    const oldRate = await withTenantTransaction(pastTenant, (db) =>
      queryRows<{ rate_value: string }>(
        db,
        `SELECT r.rate_value::text
         FROM rate_rules r
         JOIN products p ON p.id = r.product_id
         WHERE r.agreement_version_id = $1 AND p.name_he = 'חיסכון' AND r.kind = 'trailing'
           AND r.variant_id IS NULL AND r.institution_id IS NULL`,
        [versionId],
      ),
    );

    const report = await withTenantTransaction(pastTenant, (db) => applyAdvisorRates(db, today));
    expect(report.openVersionId).toBe(versionId);
    expect(report.openVersionStart).toBe('2020-01-01');
    expect(report.newVersion).toBe(true);
    expect(report.dealsOnCurrentVersion).toBe(1);
    const savings = report.rules.find((rule) => rule.rule === 'חיסכון · שכר בסיס (נפרעים)');
    const gemel = report.rules.find((rule) => rule.rule === 'גמל והשתלמות · שכר בסיס (נפרעים)');
    const million = report.rules.find((rule) => rule.rule.includes('ניהול תיקים') && rule.rule.includes('בתי השקעות') && rule.rule.includes('עמלת היקף'));
    expect(savings?.after).toBe('0.018% חודשי נטו');
    expect(gemel?.after).toBe('0.0135% חודשי נטו');
    const investmentTrailing = report.rules.find((rule) => rule.rule === 'גמל להשקעה · שכר בסיס (נפרעים)');
    expect(investmentTrailing?.after).toBe('0.0135% חודשי נטו');
    const investmentHouse = report.rules.find((rule) => rule.rule === 'גמל להשקעה · בתי השקעות · עמלת היקף');
    const investmentInsurer = report.rules.find((rule) => rule.rule === 'גמל להשקעה · חברות ביטוח · עמלת היקף');
    expect(investmentHouse).toEqual({ rule: 'גמל להשקעה · בתי השקעות · עמלת היקף', before: '—', after: '₪7,000 למיליון' });
    expect(investmentInsurer).toEqual({ rule: 'גמל להשקעה · חברות ביטוח · עמלת היקף', before: '—', after: '₪9,000 למיליון' });
    const pensionDeposits = report.rules.find((rule) => rule.rule === 'פנסיה · הפקדות שוטפות · בתי השקעות');
    expect(pensionDeposits?.before).toBe('7% · הפקדות שנתיות');
    expect(pensionDeposits?.after).toBe('7% · הפקדה');
    const comprehensive = report.rules.find((rule) => rule.rule === 'פנסיה · קרן פנסיה מקיפה · בתי השקעות · הפקדות שוטפות');
    const supplementary = report.rules.find((rule) => rule.rule === 'פנסיה · קרן פנסיה משלימה · חברות ביטוח · הפקדות שוטפות');
    expect(comprehensive?.before).toBe('7%');
    expect(comprehensive?.after).toBe('7%');
    expect(supplementary?.before).toBe('10%');
    expect(supplementary?.after).toBe('10%');
    const pensionBase = report.rules.find((rule) => rule.rule === 'בסיס עמלת הפרשה שוטפת בפנסיה');
    expect(pensionBase?.before).toBe('הפקדה חודשית × 12');
    expect(pensionBase?.after).toBe('הפקדה חודשית × 12');
    const pensionTrailing = report.rules.find((rule) => rule.rule === 'פנסיה · הפקדות שוטפות · שכר בסיס (נפרעים)');
    expect(pensionTrailing?.before).not.toBe('0% חודשי נטו');
    expect(pensionTrailing?.after).toBe('0% חודשי נטו');
    expect(report.untypedInstitutions).toEqual([]);
    expect(report.institutionTypes).toEqual([
      { institution: 'מגדל', before: 'חברות ביטוח', after: 'חברות ביטוח' },
      { institution: 'איביאי', before: 'בתי השקעות', after: 'בתי השקעות' },
      { institution: 'מגדל שוקי הון', before: 'בתי השקעות', after: 'בתי השקעות' },
    ]);
    expect(million?.before).toBe('₪3,000 למיליון');
    expect(million?.after).toBe('₪3,000 למיליון');
    expect(JSON.stringify(report)).not.toContain('לקוח בדיקת גרסה');

    const versions = await withTenantTransaction(pastTenant, (db) =>
      queryRows<{ id: string; valid_from: string; valid_to: string | null }>(
        db,
        `SELECT id::text, valid_from::text, valid_to::text
         FROM agreement_versions WHERE tenant_id = $1 ORDER BY valid_from`,
        [pastTenant],
      ),
    );
    expect(versions).toHaveLength(2);
    expect(versions[0]?.id).toBe(versionId);
    expect(versions[0]?.valid_to?.slice(0, 10)).toBe(dayBefore(today));
    expect(versions[1]?.valid_from.slice(0, 10)).toBe(today);
    expect(versions[1]?.valid_to).toBeNull();
    const investmentScope = await withTenantTransaction(pastTenant, (db) =>
      queryRows<{ versions: number; rate_value: string }>(
        db,
        `SELECT count(DISTINCT r.agreement_version_id)::int AS versions, r.rate_value::text
         FROM rate_rules r
         JOIN products p ON p.id = r.product_id AND p.name_he = 'גמל להשקעה'
         JOIN institution_types t ON t.id = r.institution_type_id
         WHERE r.tenant_id = $1 AND r.kind = 'scope' AND r.variant_id IS NULL AND r.institution_id IS NULL
         GROUP BY r.rate_value
         ORDER BY r.rate_value::numeric`,
        [pastTenant],
      ),
    );
    expect(investmentScope.map((row) => ({ versions: row.versions, rate: Number(row.rate_value) }))).toEqual([
      { versions: 2, rate: 7000 },
      { versions: 2, rate: 9000 },
    ]);

    const kept = await withTenantTransaction(pastTenant, (db) =>
      queryRows<{ version_id: string; gross: string; net: string; snapshot: { frozen: boolean }; old_rate: string; new_rate: string }>(
        db,
        `SELECT d.agreement_version_id::text AS version_id,
                d.expected_gross_scope::text AS gross,
                d.expected_net_scope::text AS net,
                d.rule_snapshot AS snapshot,
                old_rate.rate_value::text AS old_rate,
                new_rate.rate_value::text AS new_rate
         FROM deals d
         JOIN rate_rules old_rate ON old_rate.agreement_version_id = $2
         JOIN products old_product ON old_product.id = old_rate.product_id AND old_product.name_he = 'חיסכון'
         JOIN rate_rules new_rate ON new_rate.agreement_version_id = $3
         JOIN products new_product ON new_product.id = new_rate.product_id AND new_product.name_he = 'חיסכון'
         WHERE d.id = $1
           AND old_rate.kind = 'trailing' AND old_rate.variant_id IS NULL AND old_rate.institution_id IS NULL
           AND new_rate.kind = 'trailing' AND new_rate.variant_id IS NULL AND new_rate.institution_id IS NULL`,
        [dealId, versionId, versions[1]!.id],
      ),
    );
    expect(kept[0]?.version_id).toBe(versionId);
    expect(kept[0]?.gross).toBe('111.11');
    expect(kept[0]?.net).toBe('42.00');
    expect(kept[0]?.snapshot).toEqual(snapshot);
    expect(kept[0]?.old_rate).toBe(oldRate[0]?.rate_value);
    expect(kept[0]?.new_rate).not.toBe(oldRate[0]?.rate_value);

    const bystanderAfter = await withOwnerTenantTransaction(bystander, (db) => stamp(db, bystander));
    expect(bystanderAfter).toBe(bystanderBefore);

    const beforeSecond = await withOwnerTenantTransaction(pastTenant, (db) => stamp(db, pastTenant));
    const again = await withTenantTransaction(pastTenant, (db) => applyAdvisorRates(db, today));
    const afterSecond = await withOwnerTenantTransaction(pastTenant, (db) => stamp(db, pastTenant));
    expect(again.newVersion).toBe(false);
    expect(again.openVersionStart).toBe(today);
    expect(again.rules.every((rule) => rule.before === rule.after)).toBe(true);
    expect(afterSecond).toBe(beforeSecond);
  }, 60000);

  it('updates the open version in place when it already starts today', async () => {
    const versionId = randomUUID();
    const dealId = randomUUID();
    await withOwnerTenantTransaction(todayTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'גרסת היום')`, [todayTenant]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, $3::date, 0.18, 0.10, 0.50)`,
        [versionId, todayTenant, today],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const maker = await queryRows<{ id: string }>(db, `SELECT id::text FROM manufacturers WHERE tenant_id = $1 LIMIT 1`, [todayTenant]);
      const clientId = randomUUID();
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח היום', 'לקוח היום', 'ACTIVE')`,
        [clientId, todayTenant],
      );
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
           expected_gross_scope, expected_net_scope, rule_snapshot,
           deal_status, reconciliation_status, agreement_version_id
         ) VALUES ($1, $2, $3, $4, 'SAVINGS', $5::date, 50, 9.00, 3.00, '{"today":true}'::jsonb, 'SUBMITTED', 'PENDING_INTAKE', $6)`,
        [dealId, todayTenant, clientId, maker[0]!.id, today, versionId],
      );
    });

    const report = await withTenantTransaction(todayTenant, (db) => applyAdvisorRates(db, today));
    expect(report.newVersion).toBe(false);
    expect(report.openVersionId).toBe(versionId);
    expect(report.openVersionStart).toBe(today);
    const versions = await withTenantTransaction(todayTenant, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM agreement_versions WHERE tenant_id = $1`, [todayTenant]),
    );
    expect(versions[0]?.count).toBe(1);
    const deal = await withTenantTransaction(todayTenant, (db) =>
      queryRows<{ version_id: string; gross: string; snapshot: { today: boolean } }>(
        db,
        `SELECT agreement_version_id::text AS version_id, expected_gross_scope::text AS gross, rule_snapshot AS snapshot
         FROM deals WHERE id = $1`,
        [dealId],
      ),
    );
    expect(deal[0]).toEqual({ version_id: versionId, gross: '9.00', snapshot: { today: true } });

    const beforeSecond = await withOwnerTenantTransaction(todayTenant, (db) => stamp(db, todayTenant));
    const again = await withTenantTransaction(todayTenant, (db) => applyAdvisorRates(db, today));
    const afterSecond = await withOwnerTenantTransaction(todayTenant, (db) => stamp(db, todayTenant));
    expect(again.newVersion).toBe(false);
    expect(again.rules.every((rule) => rule.before === rule.after)).toBe(true);
    expect(afterSecond).toBe(beforeSecond);
  }, 60000);

  it('refuses a version that starts in the future and does not write', async () => {
    const versionId = randomUUID();
    await withTenantTransaction(futureTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'גרסת עתיד')`, [futureTenant]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2099-01-01', 0.18, 0.10, 0.50)`,
        [versionId, futureTenant],
      );
    });
    const before = await withOwnerTenantTransaction(futureTenant, (db) => stamp(db, futureTenant));
    await expect(withTenantTransaction(futureTenant, (db) => applyAdvisorRates(db, today))).rejects.toThrow(/VERSION_CONFLICT/);
    const after = await withOwnerTenantTransaction(futureTenant, (db) => stamp(db, futureTenant));
    expect(after).toBe(before);
  });

  it('types the three institutions without rewriting rates, and seed leaves none untyped', async () => {
    const tenantId = randomUUID();
    const versionId = randomUUID();
    try {
      await withOwnerTenantTransaction(tenantId, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'סוגי מוסד')`, [tenantId]);
        await db.query(
          `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
           VALUES ($1, $2, $3::date, 0.18, 0.10, 0.50)`,
          [versionId, tenantId, today],
        );
        await db.query(`SELECT seed_settings_for_current_tenant()`);
        const untyped = await queryRows<{ count: number }>(
          db,
          `SELECT count(*)::int AS count FROM manufacturers WHERE tenant_id = $1 AND institution_type_id IS NULL AND NOT outside_system`,
          [tenantId],
        );
        expect(untyped[0]?.count).toBe(0);
        const typed = await queryRows<{ name_he: string; type_name: string }>(
          db,
          `SELECT m.name_he, t.name_he AS type_name
           FROM manufacturers m
           JOIN institution_types t ON t.id = m.institution_type_id
           WHERE m.tenant_id = $1 AND m.name_he IN ('מגדל', 'איביאי', 'מגדל שוקי הון')
           ORDER BY m.name_he`,
          [tenantId],
        );
        expect(typed).toEqual([
          { name_he: 'איביאי', type_name: 'בתי השקעות' },
          { name_he: 'מגדל', type_name: 'חברות ביטוח' },
          { name_he: 'מגדל שוקי הון', type_name: 'בתי השקעות' },
        ]);
      });

      await withTenantTransaction(tenantId, (db) => applyAdvisorRates(db, today));
      await withTenantTransaction(tenantId, (db) =>
        db.query(
          `UPDATE manufacturers
           SET institution_type_id = NULL, manufacturer_type = NULL
           WHERE tenant_id = $1 AND name_he IN ('מגדל', 'איביאי', 'מגדל שוקי הון')`,
          [tenantId],
        ),
      );

      const ratesBefore = await withOwnerTenantTransaction(tenantId, (db) => stamp(db, tenantId));
      const report = await withTenantTransaction(tenantId, (db) => applyAdvisorRates(db, today));
      const ratesAfter = await withOwnerTenantTransaction(tenantId, (db) => stamp(db, tenantId));
      expect(ratesAfter).toBe(ratesBefore);
      expect(report.untypedInstitutions).toEqual([]);
      expect(report.institutionTypes).toEqual([
        { institution: 'מגדל', before: 'ללא סוג', after: 'חברות ביטוח' },
        { institution: 'איביאי', before: 'ללא סוג', after: 'בתי השקעות' },
        { institution: 'מגדל שוקי הון', before: 'ללא סוג', after: 'בתי השקעות' },
      ]);
      expect(JSON.stringify(report)).not.toContain('סוגי מוסד');

      const beforeSecond = await withOwnerTenantTransaction(tenantId, (db) => stamp(db, tenantId));
      const again = await withTenantTransaction(tenantId, (db) => applyAdvisorRates(db, today));
      const afterSecond = await withOwnerTenantTransaction(tenantId, (db) => stamp(db, tenantId));
      expect(again.untypedInstitutions).toEqual([]);
      expect(again.institutionTypes.every((row) => row.before === row.after)).toBe(true);
      expect(afterSecond).toBe(beforeSecond);
    } finally {
      await wipe(tenantId).catch(() => undefined);
    }
  }, 60000);
});

async function catalogStamp(client: pg.PoolClient, tenantId: string): Promise<{ auth: string; tables: string }> {
  const auth = await client.query<{ stamp: string }>(
    `SELECT md5(coalesce(string_agg(
        roleid::text || ':' || member::text || ':' || grantor::text || ':' || admin_option::text,
        ',' ORDER BY roleid, member, grantor), '')) AS stamp
     FROM pg_auth_members`,
  );
  const tables = await client.query<{ name: string }>(
    `SELECT c.relname AS name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
     WHERE n.nspname = 'public' AND c.relkind = 'r'
     ORDER BY c.relname`,
  );
  const parts: string[] = [];
  for (const table of tables.rows) {
    const ident = `"${table.name.replace(/"/g, '""')}"`;
    const hash = await client.query<{ stamp: string }>(
      `SELECT md5(coalesce(string_agg(t.ctid::text || ':' || t.xmin::text || ':' || t.row_text, ',' ORDER BY t.ctid::text), '')) AS stamp
       FROM (SELECT ctid, xmin, rec::text AS row_text FROM ${ident} AS rec WHERE tenant_id = $1) t`,
      [tenantId],
    );
    parts.push(`${table.name}:${hash.rows[0]?.stamp ?? ''}`);
  }
  return { auth: auth.rows[0]?.stamp ?? '', tables: parts.join('\n') };
}

describe.skipIf(!localShadow)('advisor rate dry run on local shadow_test', () => {
  it('refuses a mismatched tenant before it touches membership or tables', async () => {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      const name = await client.query<{ name: string }>(`SELECT current_database() AS name`);
      expect(name.rows[0]?.name).toBe('shadow_test');
      const before = await catalogStamp(client, PILOT_TENANT_ID);
      await expect(
        seedAdvisorRates({
          argv: ['node', 'advisorRates.ts', `--confirm-tenant=${OTHER_TENANT}`],
          seedTarget: 'production',
          connectionString: databaseUrl,
        }),
      ).rejects.toThrow(/pilot tenant/);
      const after = await catalogStamp(client, PILOT_TENANT_ID);
      expect(after).toEqual(before);
    } finally {
      client.release();
      await pool.end();
    }
  }, 60000);

  it('rolls back a dry run so membership and every table stay as they were', async () => {
    const pool = new pg.Pool({ connectionString: databaseUrl });
    const client = await pool.connect();
    try {
      await purgeTenant(PILOT_TENANT_ID).catch(() => undefined);
      await client.query('BEGIN');
      await client.query(`INSERT INTO tenants (id, name) VALUES ($1, 'דייר בדיקת תעריף')`, [PILOT_TENANT_ID]);
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [PILOT_TENANT_ID]);
      await client.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), PILOT_TENANT_ID],
      );
      await client.query(`SELECT seed_settings_for_current_tenant()`);
      await client.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח בדיקת תעריף', 'לקוח בדיקת תעריף', 'ACTIVE')`,
        [randomUUID(), PILOT_TENANT_ID],
      );
      await client.query('COMMIT');
      const before = await catalogStamp(client, PILOT_TENANT_ID);
      const open = await client.query<{ id: string; valid_from: string; deals: number }>(
        `SELECT v.id::text, v.valid_from::text,
                (SELECT count(*)::int FROM deals d WHERE d.agreement_version_id = v.id) AS deals
         FROM agreement_versions v
         WHERE v.tenant_id = $1 AND v.valid_to IS NULL
         ORDER BY v.valid_from DESC
         LIMIT 1`,
        [PILOT_TENANT_ID],
      );
      const clientName = await client.query<{ full_name: string }>(
        `SELECT full_name FROM clients
         WHERE tenant_id = $1 AND length(full_name) > 6
         LIMIT 1`,
        [PILOT_TENANT_ID],
      );
      const result = await seedAdvisorRates({
        argv: ['node', 'advisorRates.ts'],
        seedTarget: undefined,
        connectionString: databaseUrl,
      });
      const after = await catalogStamp(client, PILOT_TENANT_ID);
      expect(after).toEqual(before);
      expect(result.found).toBe(true);
      expect(result.mode).toBe('dry-run');
      expect(result.openVersionId).toBe(open.rows[0]?.id);
      expect(result.openVersionStart).toBe(open.rows[0]?.valid_from.slice(0, 10));
      expect(result.newVersion).toBe(open.rows[0]?.valid_from.slice(0, 10) !== jerusalemToday());
      expect(result.dealsOnCurrentVersion).toBe(open.rows[0]?.deals);
      expect(result.rules?.some((rule) => rule.after.includes('חודשי נטו') || rule.after.includes('למיליון'))).toBe(true);
      const printed = JSON.stringify(result);
      expect(printed).not.toMatch(/full_name|id_number|phone/);
      const name = clientName.rows[0]?.full_name;
      if (name) expect(printed).not.toContain(name);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
      await pool.end();
      await purgeTenant(PILOT_TENANT_ID).catch(() => undefined);
    }
  }, 60000);
});
