import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';
import { createDeal, listDeals } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('deal list client filter', () => {
  const tenantId = randomUUID();
  const firstId = randomUUID();
  const secondId = randomUUID();
  const thirdId = randomUUID();
  let productId = '';
  let manufacturerId = '';

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  beforeAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    const seeded = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'סינון לקוחות')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      const maker = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [maker, tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const products = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`,
        [tenantId],
      );
      for (const [id, name] of [
        [firstId, 'לקוח סינון אלף'],
        [secondId, 'לקוח סינון בית'],
        [thirdId, 'לקוח סינון גימל'],
      ] as const) {
        await db.query(
          `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
           VALUES ($1, $2, $3, $3, 'ACTIVE')`,
          [id, tenantId, name],
        );
      }
      return { productId: products[0]?.id ?? '', manufacturerId: maker };
    });
    productId = seeded.productId;
    manufacturerId = seeded.manufacturerId;

    const deals: Array<[string, string, 'SUBMITTED' | 'ABSORBED']> = [
      [firstId, '2026-01-01', 'ABSORBED'],
      [firstId, '2026-01-02', 'SUBMITTED'],
      [secondId, '2026-01-03', 'ABSORBED'],
      [secondId, '2026-01-04', 'ABSORBED'],
      [thirdId, '2026-01-05', 'SUBMITTED'],
    ];
    for (const [clientId, dealDate, status] of deals) {
      await createDeal(
        tenantId,
        {
          clientId,
          productId,
          manufacturerId,
          dealDate,
          depositType: 'one_time',
          oneTimeAmount: '100000',
          aumAmount: '100000',
        },
        undefined,
        { absorbImmediately: status === 'ABSORBED' },
      );
    }
  });

  it('filters by selected clients on the server and updates tab counts', async () => {
    const all = await listDeals(tenantId, { page: 1, pageSize: 2 });
    expect(all.total).toBe(5);
    expect(all.deals).toHaveLength(2);
    expect(all.dealClients.map((client) => client.fullName).sort()).toEqual(['לקוח סינון אלף', 'לקוח סינון בית', 'לקוח סינון גימל']);

    const filtered = await listDeals(tenantId, { clientIds: [firstId, secondId], page: 1, pageSize: 2 });
    expect(filtered.total).toBe(4);
    expect(filtered.deals).toHaveLength(2);
    expect(filtered.deals.every((deal) => deal.clientId === firstId || deal.clientId === secondId)).toBe(true);
    expect(filtered.intake.all).toBe(4);
    expect(filtered.intake.submitted).toBe(1);
    expect(filtered.intake.absorbed).toBe(3);

    const absorbed = await listDeals(tenantId, {
      clientIds: [firstId, secondId],
      dealStatus: 'ABSORBED',
      page: 1,
      pageSize: 10,
    });
    expect(absorbed.total).toBe(3);
    expect(absorbed.deals.every((deal) => deal.dealStatus === 'ABSORBED')).toBe(true);
    expect(absorbed.intake.all).toBe(4);
  });
});
