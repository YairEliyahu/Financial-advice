import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { loadCards } from '../dashboard/dashboard.cards.js';
import * as clientsService from './clients.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('client archive', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const activeId = randomUUID();
  const archivedId = randomUUID();
  const makerId = randomUUID();
  const productId = randomUUID();
  const dealId = randomUUID();
  const activeName = 'לקוח פעיל לבדיקה';
  const archivedName = 'לקוח מחיקה לבדיקה';

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantA]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantA]);
    }).catch(() => undefined);
    await closePool();
  });

  it('hides an archived client from lists, search, chips, and counts, and keeps the deal', async () => {
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת מחיקה')`, [tenantA]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מוסד בדיקה', 'INSURANCE')`,
        [makerId, tenantA],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון')`, [productId, tenantA]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, $3, $3, 'ACTIVE'), ($4, $2, $5, $5, 'ACTIVE')`,
        [activeId, tenantA, activeName, archivedId, archivedName],
      );
      await db.query(
        `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
         VALUES ($1, $2, $3, $4, true, '2026-01-01'), ($1, $5, $3, $4, true, '2026-01-01')`,
        [tenantA, activeId, productId, makerId, archivedId],
      );
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
           expected_gross_scope, deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, $4, 'SAVINGS', '2026-02-01', 1000, 10, 'SUBMITTED', 'PENDING_INTAKE')`,
        [dealId, tenantA, archivedId, makerId],
      );
    });

    const first = await clientsService.archiveClient(tenantA, archivedId);
    const archivedAt = await withTenantTransaction(tenantA, async (db) => {
      const rows = await queryRows<{ archived_at: string; is_archived: boolean }>(
        db,
        `SELECT archived_at::text, is_archived FROM clients WHERE id = $1`,
        [archivedId],
      );
      return rows[0];
    });
    await clientsService.archiveClient(tenantA, archivedId);
    const again = await withTenantTransaction(tenantA, async (db) => {
      const rows = await queryRows<{ archived_at: string }>(
        db,
        `SELECT archived_at::text FROM clients WHERE id = $1`,
        [archivedId],
      );
      return rows[0]?.archived_at;
    });
    expect(first.id).toBe(archivedId);
    expect(archivedAt?.is_archived).toBe(true);
    expect(again).toBe(archivedAt?.archived_at);

    const visible = await clientsService.listClients(tenantA, {});
    expect(visible.clients.map((client) => client.id)).toContain(activeId);
    expect(visible.clients.map((client) => client.id)).not.toContain(archivedId);
    const searched = await clientsService.listClients(tenantA, { q: archivedName });
    expect(searched.clients).toEqual([]);
    const archivedList = await clientsService.listClients(tenantA, { archived: true, q: archivedName });
    expect(archivedList.clients.map((client) => client.id)).toEqual([archivedId]);
    expect(visible.manufacturers.find((item) => item.id === makerId)?.count).toBe(1);
    expect(archivedList.manufacturers.find((item) => item.id === makerId)?.count).toBe(1);

    const cards = await withTenantTransaction(tenantA, (db) =>
      loadCards(db, {
        year: 2026,
        month: 6,
        monthStart: '2026-06-01',
        monthEnd: '2026-07-01',
        yearStart: '2026-01-01',
        yearEnd: '2027-01-01',
        today: '2026-06-15',
        monthLabel: 'יוני 2026',
      }),
    );
    expect(cards.find((card) => card.id === 'clients')?.value).toBe(1);

    const deals = await withTenantTransaction(tenantA, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals WHERE client_id = $1`, [archivedId]),
    );
    expect(deals[0]?.count).toBe(1);

    await ensureRlsTester(getPool());
    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients WHERE id = $1`, [
        archivedId,
      ]);
      return rows[0]?.count ?? 0;
    });
    const own = await withTenantTransaction(tenantA, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients WHERE id = $1`, [
        archivedId,
      ]);
      return rows[0]?.count ?? 0;
    });
    expect(hidden).toBe(0);
    expect(own).toBe(1);

    await clientsService.restoreClient(tenantA, archivedId);
    await clientsService.restoreClient(tenantA, archivedId);
    const restored = await clientsService.listClients(tenantA, { q: archivedName });
    expect(restored.clients.map((client) => client.id)).toEqual([archivedId]);
    const stillThere = await withTenantTransaction(tenantA, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients WHERE id = $1`, [archivedId]),
    );
    expect(stillThere[0]?.count).toBe(1);
  });

  it('keeps only clients with no contact in 3 or 6 months', async () => {
    const recentId = randomUUID();
    const oldId = randomUUID();
    const noneId = randomUUID();
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(
        `INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת מחיקה') ON CONFLICT (id) DO NOTHING`,
        [tenantA],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, last_contact_on)
         VALUES
           ($1, $4, 'לקוח שקט חדש', 'לקוח שקט חדש', 'ACTIVE', CURRENT_DATE),
           ($2, $4, 'לקוח שקט ישן', 'לקוח שקט ישן', 'ACTIVE', CURRENT_DATE - interval '7 months'),
           ($3, $4, 'לקוח שקט בלי', 'לקוח שקט בלי', 'ACTIVE', NULL)`,
        [recentId, oldId, noneId, tenantA],
      );
    });
    const three = await clientsService.listClients(tenantA, { quietMonths: 3, q: 'לקוח שקט' });
    const six = await clientsService.listClients(tenantA, { quietMonths: 6, q: 'לקוח שקט' });
    expect(three.clients.map((client) => client.fullName).sort()).toEqual(['לקוח שקט בלי', 'לקוח שקט ישן']);
    expect(six.clients.map((client) => client.fullName).sort()).toEqual(['לקוח שקט בלי', 'לקוח שקט ישן']);
  });
});
