import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, queryRows, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { saveRate } from './settings.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

function dayBefore(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) - 1));
  return date.toISOString().slice(0, 10);
}

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('a rate save lands on today', () => {
  const tenantId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('opens today on the first save and remaps an older rule id onto that copy', async () => {
    const versionId = randomUUID();
    const productId = randomUUID();
    const ruleId = randomUUID();
    const today = jerusalemToday();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'תעריף היום')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'מוצר בדיקה')`, [productId, tenantId]);
      await db.query(
        `INSERT INTO rate_rules (
           id, tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, payment_frequency, active
         ) VALUES ($1, $2, $3, $4, 'trailing', 'percent', 0.0035, 'monthly', true)`,
        [ruleId, tenantId, versionId, productId],
      );
    });

    const write = {
      productId,
      variantId: null,
      institutionTypeId: null,
      institutionId: null,
      kind: 'trailing',
      rateType: 'percent',
      capShekels: null,
      calculationBase: null,
      paymentFrequency: 'monthly',
      requiresManualAmount: false,
    };
    const opened = await saveRate(tenantId, ruleId, { ...write, rateValue: '0.0040' });
    expect(opened.version.validFrom.slice(0, 10)).toBe(today);
    expect(opened.version.id).not.toBe(versionId);

    const afterOpen = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ version_id: string; rate_value: string; valid_to: string | null }>(
        db,
        `SELECT rule.agreement_version_id::text AS version_id, rule.rate_value::text, version.valid_to::text
         FROM rate_rules rule
         JOIN agreement_versions version ON version.id = rule.agreement_version_id
         WHERE rule.tenant_id = $1
         ORDER BY version.valid_from`,
        [tenantId],
      ),
    );
    expect(afterOpen[0]).toMatchObject({ version_id: versionId, rate_value: '0.003500', valid_to: dayBefore(today) });
    expect(afterOpen[1]?.rate_value).toBe('0.004000');

    const remapped = await saveRate(tenantId, ruleId, { ...write, rateValue: '0.0041' });
    expect(remapped.version.id).toBe(opened.version.id);
    expect(remapped.rates.find((rate) => rate.kind === 'trailing')?.rateValue).toBe('0.004100');

    const oldStill = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ rate_value: string }>(
        db,
        `SELECT rate_value::text FROM rate_rules WHERE id = $1`,
        [ruleId],
      ),
    );
    expect(oldStill[0]?.rate_value).toBe('0.003500');
  });
});
