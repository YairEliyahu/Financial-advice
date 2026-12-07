import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../db/pool.js';
import { ensureRlsTester } from '../db/rlsTester.js';
import { installTestDatabaseEnv } from '../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../db/transaction.js';
import * as clientsService from './clients/clients.service.js';
import * as dealsModel from './deals/deals.model.js';
import { listExpectedDeals } from './expected/expected.service.js';
import * as feedbackModel from './feedback/feedback.model.js';
import { listDue } from './tasks/tasks.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('list pagination', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const userId = randomUUID();
  const makerId = randomUUID();
  const kindId = randomUUID();
  const clientIds = Array.from({ length: 30 }, () => randomUUID());
  const archivedId = randomUUID();
  const otherClientId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    for (const tenantId of [tenantA, tenantB]) {
      await withOwnerTenantTransaction(tenantId, async (db) => {
        await db.query(`DELETE FROM feedback_notes WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM expected_deals WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM tasks WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM task_kinds WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
      }).catch(() => undefined);
    }
    await closePool();
  });

  it('pages clients, deals, tasks, feedback, and expected deals, and keeps the other tenant out', async () => {
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'עימוד א')`, [tenantA]);
      await db.query(
        `INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, 'hash')`,
        [userId, tenantA, `05${userId.replace(/\D/g, '').padEnd(8, '4').slice(0, 8)}`],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מוסד עימוד', 'INSURANCE')`,
        [makerId, tenantA],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         SELECT id, $1, name, name, 'ACTIVE'
         FROM unnest($2::uuid[], $3::text[]) AS row(id, name)`,
        [tenantA, clientIds, clientIds.map((_, index) => `לקוח ${String(index).padStart(2, '0')}`)],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, archived_at)
         VALUES ($1, $2, 'לקוח מחוק', 'לקוח מחוק', 'ACTIVE', now())`,
        [archivedId, tenantA],
      );
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
           expected_gross_scope, deal_status, reconciliation_status
         ) VALUES
           ($1, $4, $5, $6, 'SAVINGS', '2026-01-01', 10, 1, 'SUBMITTED', 'PENDING_INTAKE'),
           ($2, $4, $5, $6, 'SAVINGS', '2026-03-01', 10, 1, 'SUBMITTED', 'PENDING_INTAKE'),
           ($3, $4, $5, $6, 'SAVINGS', '2026-02-01', 10, 1, 'SUBMITTED', 'PENDING_INTAKE')`,
        [randomUUID(), randomUUID(), randomUUID(), tenantA, clientIds[0], makerId],
      );
      await db.query(
        `INSERT INTO task_kinds (id, tenant_id, name_he, key) VALUES ($1, $2, 'שיחה', 'page_call')`,
        [kindId, tenantA],
      );
      await db.query(
        `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on, created_at)
         VALUES ($1, $2, $3, 'משימה א', '2026-06-01', '2026-06-01T00:00:01Z'),
                ($1, $2, $3, 'משימה ב', '2026-06-01', '2026-06-01T00:00:02Z'),
                ($1, $2, $3, 'חיפוש מיוחד', '2026-06-01', '2026-06-01T00:00:03Z')`,
        [tenantA, clientIds[0], kindId],
      );
      await db.query(
        `INSERT INTO feedback_notes (tenant_id, user_id, path, screen_title, body, viewport, created_at)
         VALUES ($1, $2, '/clients', 'לקוחות', 'הערה ראשונה', '390x844', '2026-06-01T00:00:01Z'),
                ($1, $2, '/deals', 'עסקאות', 'הערה שנייה', '390x844', '2026-06-01T00:00:02Z'),
                ($1, $2, '/today', 'היום', 'חיפוש הערה', '390x844', '2026-06-01T00:00:03Z')`,
        [tenantA, userId],
      );
      await db.query(
        `INSERT INTO expected_deals (
           tenant_id, client_id, company_id, product_type, deposit_kind, expected_amount_agorot, expected_date, status
         ) VALUES
           ($1, $2, $4, 'SAVINGS', 'one_time', 10000, '2026-04-01', 'expected'),
           ($1, $3, $4, 'SAVINGS', 'one_time', 20000, '2026-05-01', 'expected'),
           ($1, $5, $4, 'SAVINGS', 'one_time', 30000, '2026-06-01', 'expected')`,
        [tenantA, clientIds[0], clientIds[1], makerId, archivedId],
      );
    });
    await withTenantTransaction(tenantB, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'עימוד ב')`, [tenantB]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח של ב', 'לקוח של ב', 'ACTIVE')`,
        [otherClientId, tenantB],
      );
    });

    const first = await clientsService.listClients(tenantA, { limit: 25, offset: 0 });
    const second = await clientsService.listClients(tenantA, { page: 2, pageSize: 25 });
    expect(first.total).toBe(30);
    expect(first.clients).toHaveLength(25);
    expect(first.clients.map((client) => client.fullName)).toEqual(
      Array.from({ length: 25 }, (_, index) => `לקוח ${String(index).padStart(2, '0')}`),
    );
    expect(second.clients.map((client) => client.fullName)).toEqual(['לקוח 25', 'לקוח 26', 'לקוח 27', 'לקוח 28', 'לקוח 29']);
    expect(second.offset).toBe(25);
    const found = await clientsService.listClients(tenantA, { q: 'לקוח 07' });
    expect(found.clients.map((client) => client.fullName)).toEqual(['לקוח 07']);
    expect(found.total).toBe(1);
    const hiddenArchive = await clientsService.listClients(tenantA, { q: 'לקוח מחוק' });
    expect(hiddenArchive.clients).toEqual([]);
    const archived = await clientsService.listClients(tenantA, { archived: true, q: 'לקוח מחוק' });
    expect(archived.clients.map((client) => client.id)).toEqual([archivedId]);
    const foreign = await clientsService.listClients(tenantB, {});
    expect(foreign.clients.map((client) => client.fullName)).toEqual(['לקוח של ב']);
    expect(foreign.total).toBe(1);

    const deals = await withTenantTransaction(tenantA, (db) =>
      dealsModel.listDealsPage(db, { limit: 2, offset: 0, q: 'לקוח 00' }),
    );
    expect(deals.total).toBe(3);
    expect(deals.deals.map((deal) => deal.dealDate)).toEqual(['2026-03-01', '2026-02-01']);
    const noDeals = await withTenantTransaction(tenantB, (db) => dealsModel.listDealsPage(db, { limit: 25, offset: 0 }));
    expect(noDeals.deals).toEqual([]);

    const tasks = await listDue(tenantA, 'upcoming', new Date('2026-01-01T00:00:00Z'), { limit: 2, offset: 0 });
    expect(tasks.total).toBe(3);
    expect(tasks.tasks.map((task) => task.title)).toEqual(['משימה א', 'משימה ב']);
    const taskSearch = await listDue(tenantA, 'upcoming', new Date('2026-01-01T00:00:00Z'), { q: 'מיוחד' });
    expect(taskSearch.tasks.map((task) => task.title)).toEqual(['חיפוש מיוחד']);

    const notes = await withTenantTransaction(tenantA, (db) =>
      feedbackModel.listNotes(db, { status: null, limit: 2, offset: 0 }),
    );
    expect(notes.total).toBe(3);
    expect(notes.notes).toHaveLength(2);
    expect(notes.notes.map((note) => note.body)).toEqual(['חיפוש הערה', 'הערה שנייה']);
    const noteSearch = await withTenantTransaction(tenantA, (db) =>
      feedbackModel.listNotes(db, { status: 'open', q: 'ראשונה', limit: 25, offset: 0 }),
    );
    expect(noteSearch.notes.map((note) => note.body)).toEqual(['הערה ראשונה']);

    const expected = await listExpectedDeals(tenantA, { limit: 1, offset: 0 });
    expect(expected.total).toBe(2);
    expect(expected.deals).toHaveLength(1);
    expect(expected.deals[0]?.clientName).toBe('לקוח 00');
    expect(expected.deals.map((deal) => deal.clientName)).not.toContain('לקוח מחוק');
    const expectedNext = await listExpectedDeals(tenantA, { limit: 1, offset: 1 });
    expect(expectedNext.deals[0]?.clientName).toBe('לקוח 01');

    await ensureRlsTester(getPool());
    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients`);
      return rows[0]?.count ?? 0;
    });
    const visible = await withTenantTransaction(tenantA, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients`);
      return rows[0]?.count ?? 0;
    });
    expect(hidden).toBe(1);
    expect(visible).toBe(31);
  }, 30000);
});
