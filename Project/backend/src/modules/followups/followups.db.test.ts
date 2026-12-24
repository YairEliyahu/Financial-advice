import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { DomainError } from '../../domain/errors.js';
import { createFollowUp, linkFollowUp, listFollowUps, markFollowUpLost, markFollowUpWon } from './followups.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('sales follow-ups', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const clientId = randomUUID();
  const makerId = randomUUID();
  const wonId = randomUUID();
  const lostId = randomUUID();
  const dealId = randomUUID();
  const secondDeal = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM sales_follow_ups WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await withOwnerTenantTransaction(otherTenant, async (db) => {
      await db.query(`DELETE FROM tenants WHERE id = $1`, [otherTenant]);
    }).catch(() => undefined);
    await closePool();
  });

  it('links a closed follow-up once, keeps a lost one, and isolates tenants', async () => {
    await ensureRlsTester();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פולואפים')`, [tenantId]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'חברה', 'INSURANCE')`,
        [makerId, tenantId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח', 'לקוח', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(
        `INSERT INTO deals (id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount, deal_status, reconciliation_status)
         VALUES ($1, $2, $3, $4, 'SAVINGS', '2026-12-08', 250000, 'SUBMITTED', 'PENDING_INTAKE'),
                ($5, $2, $3, $4, 'SAVINGS', '2026-12-08', 1000, 'SUBMITTED', 'PENDING_INTAKE')`,
        [dealId, tenantId, clientId, makerId, secondDeal],
      );
      await db.query(
        `INSERT INTO sales_follow_ups (id, tenant_id, client_id, meeting_on, potential_agorot, status)
         VALUES ($1, $2, $3, '2026-12-01', 25000000, 'open'), ($4, $2, $3, '2026-12-02', 1000000, 'open')`,
        [wonId, tenantId, clientId, lostId],
      );
      await linkFollowUp(db, wonId, dealId, clientId);
      await expect(linkFollowUp(db, wonId, secondDeal, clientId)).rejects.toBeInstanceOf(DomainError);
    });

    const linked = await withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ linked_deal_id: string; status: string }>(
        db,
        `SELECT linked_deal_id, status FROM sales_follow_ups WHERE id = $1`,
        [wonId],
      );
      return rows[0];
    });
    expect(linked).toEqual({ linked_deal_id: dealId, status: 'won' });

    const lost = await markFollowUpLost(tenantId, lostId);
    expect(lost.status).toBe('lost');
    const visible = await listFollowUps(tenantId, { status: 'lost' });
    expect(visible.map((row) => row.id)).toEqual([lostId]);

    await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'דייר אחר')`, [otherTenant]);
    });
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM sales_follow_ups`);
      return rows[0]?.count ?? 0;
    });
    expect(hidden).toBe(0);

    await expect(
      withOwnerTenantTransaction(tenantId, async (db) => {
        await db.query(`REVOKE DELETE ON sales_follow_ups FROM shadow_app`);
        await db.query(`REVOKE DELETE ON sales_follow_ups FROM shadow_rls_tester`);
        await db.query(`SET LOCAL ROLE shadow_app`);
        await db.query(`DELETE FROM sales_follow_ups WHERE id = $1`, [lostId]);
      }),
    ).rejects.toThrow(/permission denied|רשות/i);

    const stillThere = await listFollowUps(tenantId, { status: 'lost' });
    expect(stillThere).toHaveLength(1);
  });

  it('creates a prospect, converts a won follow-up into a client, and isolates tenants', async () => {
    const prospectTenant = randomUUID();
    const prospectOther = randomUUID();
    await ensureRlsTester();
    await withTenantTransaction(prospectTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'מתעניינים')`, [prospectTenant]);
    });

    const created = await createFollowUp(prospectTenant, {
      prospectName: 'מתעניין חדש',
      prospectPhone: '0501234567',
      meetingOn: '2026-12-10',
    });
    expect(created.isProspect).toBe(true);
    expect(created.clientId).toBeNull();
    expect(created.displayName).toBe('מתעניין חדש');
    expect(created.prospectPhone).toBe('0501234567');
    expect(created.status).toBe('open');
    expect(created.potential).toBe(0);

    const lostProspect = await createFollowUp(prospectTenant, {
      prospectName: 'מתעניין שלא נסגר',
      meetingOn: '2026-12-11',
      potentialShekels: '1000',
    });
    const lost = await markFollowUpLost(prospectTenant, lostProspect.id);
    expect(lost.status).toBe('lost');
    expect(lost.isProspect).toBe(true);

    const won = await markFollowUpWon(prospectTenant, created.id);
    expect(won.followUp.status).toBe('won');
    expect(won.followUp.clientId).toBe(won.client.id);
    expect(won.client.fullName).toBe('מתעניין חדש');
    expect(won.client.phone).toBe('0501234567');
    const again = await markFollowUpWon(prospectTenant, created.id);
    expect(again.client.id).toBe(won.client.id);

    const stored = await withTenantTransaction(prospectTenant, async (db) => {
      const clients = await queryRows<{ id: string; full_name: string; phone: string | null }>(
        db,
        `SELECT id, full_name, phone FROM clients WHERE tenant_id = $1 ORDER BY full_name`,
        [prospectTenant],
      );
      const follow = await queryRows<{ client_id: string | null; status: string }>(
        db,
        `SELECT client_id, status FROM sales_follow_ups WHERE id = $1`,
        [created.id],
      );
      return { clients, follow: follow[0] };
    });
    expect(stored.clients).toEqual([{ id: won.client.id, full_name: 'מתעניין חדש', phone: '0501234567' }]);
    expect(stored.follow).toEqual({ client_id: won.client.id, status: 'won' });

    const listed = await listFollowUps(prospectTenant, { status: 'won' });
    expect(listed[0]?.displayName).toBe('מתעניין חדש');
    expect(listed[0]?.isProspect).toBe(false);

    await withTenantTransaction(prospectOther, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'דייר מתעניינים')`, [prospectOther]);
    });
    const hidden = await withTenantTransaction(prospectOther, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM sales_follow_ups`);
      const clients = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients`);
      return { followUps: rows[0]?.count ?? 0, clients: clients[0]?.count ?? 0 };
    });
    expect(hidden).toEqual({ followUps: 0, clients: 0 });

    await withOwnerTenantTransaction(prospectTenant, async (db) => {
      await db.query(`DELETE FROM sales_follow_ups WHERE tenant_id = $1`, [prospectTenant]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [prospectTenant]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [prospectTenant]);
    }).catch(() => undefined);
    await withOwnerTenantTransaction(prospectOther, async (db) => {
      await db.query(`DELETE FROM tenants WHERE id = $1`, [prospectOther]);
    }).catch(() => undefined);
  });
});
