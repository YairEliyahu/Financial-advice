import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { formatAgorot } from '../commission/money.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';
import { createDeal, listDeals, recordReceipt } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

function shekelLabel(agorot: string | null | undefined): string | null {
  return agorot == null ? null : `${formatAgorot(BigInt(agorot))} ₪`;
}

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('deal card display values match stored amounts', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();
  let portfolioId = '';
  let pensionId = '';
  let altshulerId = '';
  let phoenixId = '';
  let appointmentKindId = '';

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  beforeAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    const seeded = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'כרטיס עסקה')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      const altshulerId = randomUUID();
      const phoenixId = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'אלטשולר שחם', 'INVESTMENT_HOUSE')`,
        [altshulerId, tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [phoenixId, tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const products = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM products WHERE tenant_id = $1 AND name_he IN ('ניהול תיקים', 'פנסיה')`,
        [tenantId],
      );
      const kinds = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'מינוי סוכן'`,
        [tenantId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח כרטיס עסקה', 'לקוח כרטיס עסקה', 'ACTIVE')`,
        [clientId, tenantId],
      );
      return {
        portfolioId: products.find((row) => row.name_he === 'ניהול תיקים')?.id ?? '',
        pensionId: products.find((row) => row.name_he === 'פנסיה')?.id ?? '',
        altshulerId,
        phoenixId,
        appointmentKindId: kinds[0]?.id ?? '',
      };
    });
    portfolioId = seeded.portfolioId;
    pensionId = seeded.pensionId;
    altshulerId = seeded.altshulerId;
    phoenixId = seeded.phoenixId;
    appointmentKindId = seeded.appointmentKindId;
  });

  it('lists the same net and gross figures that were stored on a 894,583 portfolio deal', async () => {
    const created = await createDeal(
      tenantId,
      {
        clientId,
        productId: portfolioId,
        manufacturerId: altshulerId,
        dealDate: '2026-06-01',
        depositType: 'one_time',
        oneTimeAmount: '894583',
        aumAmount: '894583',
      },
      undefined,
      { absorbImmediately: true },
    );
    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{
        scope_net: string | null;
        scope_gross: string | null;
        trailing_net: string | null;
        trailing_gross: string | null;
        trailing_annual: string | null;
        received: string;
      }>(
        db,
        `SELECT calculation_snapshot #>> '{amounts,scopeNetAgorot}' AS scope_net,
                calculation_snapshot #>> '{amounts,scopeGrossAgorot}' AS scope_gross,
                calculation_snapshot #>> '{amounts,trailingMonthlyNetAgorot}' AS trailing_net,
                calculation_snapshot #>> '{amounts,trailingMonthlyGrossAgorot}' AS trailing_gross,
                calculation_snapshot #>> '{amounts,trailingAnnualGrossAgorot}' AS trailing_annual,
                received_agorot::text AS received
         FROM deals WHERE id = $1`,
        [created.id],
      ),
    );
    const snap = stored[0];
    expect(snap).toBeTruthy();
    const listed = (await listDeals(tenantId)).deals.find((deal) => deal.id === created.id);
    expect(listed?.myShareLabel).toBe(shekelLabel(snap?.scope_net));
    expect(listed?.scopeLabel).toBe(shekelLabel(snap?.scope_gross));
    expect(listed?.trailingNetLabel).toBe(shekelLabel(snap?.trailing_net));
    expect(listed?.trailingLabel).toBe(shekelLabel(snap?.trailing_gross));
    expect(listed?.trailingAnnualLabel).toBe(shekelLabel(snap?.trailing_annual));
    expect(listed?.myShareLabel).toBe('1,449.91 ₪');
    expect(listed?.trailingNetLabel).toBe('99.50 ₪');
    expect(listed?.scopeLabel).toBe('3,801.98 ₪');
    expect(listed?.trailingLabel).toBe('260.92 ₪');
    expect(listed?.trailingAnnualLabel).toBe('3,131.04 ₪');
    expect(listed?.receivedAgorot).toBe('0');
    expect(listed?.remainingLabel).toBe(listed?.scopeLabel);

    const paid = await recordReceipt(tenantId, created.id, '150000');
    expect(paid.receivedLabel).toBe('1,500.00 ₪');
    expect(paid.remainingLabel).toBe('2,301.98 ₪');
    expect(paid.scopeLabel).toBe('3,801.98 ₪');
  });

  it('stores a pension appointment as zero commission', async () => {
    const created = await createDeal(
      tenantId,
      {
        clientId,
        productId: pensionId,
        manufacturerId: phoenixId,
        dealKindId: appointmentKindId,
        dealDate: '2026-06-02',
        depositType: 'one_time',
        oneTimeAmount: '500000',
        aumAmount: '500000',
      },
      undefined,
      { absorbImmediately: true },
    );
    expect(created.myShareLabel === '0.00 ₪' || created.myShareLabel == null).toBe(true);
    expect(created.breakdown.some((line) => line.text.includes('מינוי סוכן על פנסיה: אין עמלה'))).toBe(true);
  });
});
