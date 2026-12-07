import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { saveCurrentTerms } from './agreements.service.js';
import { removeRate, saveRate } from '../settings/settings.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

function dayBefore(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) - 1));
  return date.toISOString().slice(0, 10);
}

describe.skipIf(!databaseUrl)('agreement edits open today and keep the previous version', () => {
  const tenantId = randomUUID();
  const versionId = randomUUID();
  const productId = randomUUID();

  afterAll(async () => {
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    });
    await closePool();
  });

  it('closes yesterday, copies untouched fields, and a second edit the same day stays on that version', async () => {
    const today = jerusalemToday();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'גרסה')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (
           id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate, meeting_quota, meeting_cost, vehicle_credit
         ) VALUES ($1, $2, '2020-01-01', 0.17, 0.10, 0.50, 8, 12, 3)`,
        [versionId, tenantId],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון בדיקה')`, [productId, tenantId]);
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, payment_frequency
         ) VALUES ($1, $2, $3, 'scope', 'per_million', 9000, 'one_time')`,
        [tenantId, versionId, productId],
      );
    });

    const saved = await saveCurrentTerms(tenantId, {
      vatRate: 0.18,
      hqOverheadRate: 0.1,
      partnerSplitRate: 0.5,
      meetingQuota: 8,
      meetingCost: 12,
      vehicleCredit: 3,
    });
    expect(saved.validFrom).toBe(today);
    expect(saved.vatRate).toBeCloseTo(0.18);
    expect(saved.meetingQuota).toBe(8);
    expect(saved.vehicleCredit).toBe(3);

    const versions = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ id: string; valid_from: string; valid_to: string | null; vat_rate: string; meeting_quota: number }>(
        db,
        `SELECT id::text, valid_from::text, valid_to::text, vat_rate::text, meeting_quota
         FROM agreement_versions WHERE tenant_id = $1 ORDER BY valid_from`,
        [tenantId],
      ),
    );
    expect(versions).toHaveLength(2);
    expect(versions[0]?.valid_to?.slice(0, 10)).toBe(dayBefore(today));
    expect(versions[0]?.vat_rate).toBe('0.1700');
    expect(versions[1]?.valid_from.slice(0, 10)).toBe(today);
    expect(versions[1]?.valid_to).toBeNull();

    const again = await saveCurrentTerms(tenantId, {
      vatRate: 0.19,
      hqOverheadRate: 0.1,
      partnerSplitRate: 0.5,
      meetingQuota: 9,
      meetingCost: 12,
      vehicleCredit: 4,
    });
    expect(again.id).toBe(saved.id);
    expect(again.vatRate).toBeCloseTo(0.19);
    expect(again.meetingQuota).toBe(9);

    const openRates = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ id: string; rate_value: string }>(
        db,
        `SELECT id::text, rate_value::text FROM rate_rules WHERE agreement_version_id = $1`,
        [saved.id],
      ),
    );
    expect(openRates).toHaveLength(1);
    const removed = await removeRate(tenantId, openRates[0]!.id);
    expect(removed.rates.find((rate) => rate.id === openRates[0]!.id)).toBeUndefined();
    const stillThere = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM rate_rules WHERE agreement_version_id = $1`,
        [versionId],
      ),
    );
    expect(stillThere[0]?.count).toBe(1);

    const added = await saveRate(tenantId, null, {
      productId,
      variantId: null,
      institutionTypeId: null,
      institutionId: null,
      kind: 'trailing',
      rateType: 'percent',
      rateValue: '0.003',
      capShekels: null,
      calculationBase: 'aum',
      paymentFrequency: 'monthly',
      requiresManualAmount: false,
    });
    expect(added.rates.some((rate) => rate.kind === 'trailing' && Number(rate.rateValue) === 0.003)).toBe(true);
  }, 30000);
});
