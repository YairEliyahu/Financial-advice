import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { DomainError } from '../../domain/errors.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { createDeal, createDealsBatch } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('structured product deals on shadow_test', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  async function seed() {
    return withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'מוצר מובנה')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const rows = await queryRows<{
        structured_id: string;
        savings_id: string;
        bank_id: string;
        kind_id: string;
        managed: number;
      }>(
        db,
        `SELECT structured.id AS structured_id,
                savings.id AS savings_id,
                bank.id AS bank_id,
                kind.id AS kind_id,
                (SELECT count(*)::int FROM products WHERE tenant_id = $1 AND name_he = 'מוצר מנוהל' AND active) AS managed
         FROM products structured
         JOIN products savings ON savings.tenant_id = structured.tenant_id AND savings.name_he = 'חיסכון'
         JOIN manufacturers bank ON bank.tenant_id = structured.tenant_id AND bank.name_he = 'מנוהל בבנק (מחוץ למערכת)'
         JOIN deal_kinds kind ON kind.tenant_id = structured.tenant_id AND kind.name_he = 'כסף חדש'
         WHERE structured.tenant_id = $1 AND structured.name_he = 'מוצר מובנה'`,
        [tenantId],
      );
      const row = rows[0];
      if (!row) throw new Error('CATALOG');
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח בדיקה', 'לקוח בדיקה', 'ACTIVE')`,
        [clientId, tenantId],
      );
      const trailing = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count
         FROM rate_rules rule
         JOIN products product ON product.id = rule.product_id
         WHERE rule.tenant_id = $1 AND product.name_he = 'מוצר מובנה' AND rule.kind = 'trailing' AND rule.active`,
        [tenantId],
      );
      return { ...row, trailing: trailing[0]?.count ?? 0 };
    });
  }

  it('rejects a missing or too-small issuance fee and stores the oracle net with zero trailing', async () => {
    const seeded = await seed();
    expect(seeded.managed).toBe(0);
    expect(seeded.trailing).toBe(0);
    const today = jerusalemToday();
    const base = {
      clientId,
      productId: seeded.structured_id,
      manufacturerId: seeded.bank_id,
      dealKindId: seeded.kind_id,
      dealDate: today,
      depositType: 'one_time' as const,
      oneTimeAmount: '1000000',
      aumAmount: '1000000',
    };
    await expect(createDeal(tenantId, base)).rejects.toMatchObject({ message: 'עמלת הנפקה מינימלית למוצר מובנה היא 3%' });
    await expect(createDeal(tenantId, { ...base, issuanceFeePct: '2.99' })).rejects.toBeInstanceOf(DomainError);

    const created = await createDealsBatch(tenantId, {
      clientId,
      deals: [
        { ...base, issuanceFeePct: '4.25', note: 'מובנה' },
        {
          clientId,
          productId: seeded.savings_id,
          manufacturerId: seeded.bank_id,
          dealKindId: seeded.kind_id,
          dealDate: today,
          depositType: 'one_time',
          oneTimeAmount: '100000',
          aumAmount: '100000',
          note: 'חיסכון',
        },
      ],
    });
    expect(created).toHaveLength(2);
    const structured = created.find((deal) => deal.productId === seeded.structured_id);
    expect(Number(structured?.expectedNetScope)).toBeCloseTo(8103.81, 2);
    expect(Number(structured?.expectedNetMonthlyOngoing ?? 0)).toBe(0);

    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ fee: string | null; lines: string; snapshot: string }>(
        db,
        `SELECT issuance_fee_pct::text AS fee,
                (SELECT coalesce(sum(amount_agorot), 0)::text
                   FROM commission_lines
                  WHERE deal_id = deals.id AND kind = 'trailing') AS lines,
                calculation_snapshot::text AS snapshot
         FROM deals
         WHERE tenant_id = $1 AND product_id = $2`,
        [tenantId, seeded.structured_id],
      ),
    );
    expect(stored[0]?.fee).toBe('4.250');
    expect(stored[0]?.lines).toBe('0');
    expect(stored[0]?.snapshot).toContain('עמלת הנפקה');
    expect(stored[0]?.snapshot).toContain('חלק השותפות');
  });
});
