import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { monthBounds } from './dates.js';
import { loadBoard } from './dashboard.board.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('recruitment target uses the same raises as גיוסים החודש', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();
  const makerId = randomUUID();
  const internalKindId = randomUUID();
  const groupId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM monthly_targets WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM target_groups WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('counts deal-date raises once, and ignores a zero snapshot deposit', async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'יעד גיוס')`, [tenantId]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'חברה', 'INSURANCE')`,
        [makerId, tenantId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח', 'לקוח', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(
        `INSERT INTO deal_kinds (id, tenant_id, name_he, counts_as_raise) VALUES ($1, $2, 'ניוד פנימי', false)`,
        [internalKindId, tenantId],
      );
      await db.query(
        `INSERT INTO monthly_targets (tenant_id, month, one_time_target_agorot, monthly_target_agorot, commission_target_agorot)
         VALUES ($1, '2026-12-01', 20000000, 0, 0)`,
        [tenantId],
      );
      await db.query(
        `INSERT INTO target_groups (id, tenant_id, name_he, sort_order, measure, target_agorot)
         VALUES ($1, $2, 'חיסכון', 1, 'raise', 20000000)`,
        [groupId, tenantId],
      );
      await db.query(
        `INSERT INTO target_group_members (group_id, tenant_id, product_type)
         VALUES ($1, $2, 'SAVINGS')`,
        [groupId, tenantId],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_date, absorbed_on,
           expected_amount, actual_amount, deal_status, reconciliation_status, calculation_snapshot
         ) VALUES (
           $1, $2, $3, 'SAVINGS', '2026-12-04', '2026-12-04',
           100000, 100000, 'ABSORBED', 'MATCHED', '{"deposit":{"oneTimeAgorot":"0"}}'::jsonb
         )`,
        [tenantId, clientId, makerId],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_date,
           expected_amount, deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'SAVINGS', '2026-12-05', 50000, 'SUBMITTED', 'PENDING_INTAKE')`,
        [tenantId, clientId, makerId],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_kind_id, deal_date,
           expected_amount, deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'SAVINGS', $4, '2026-12-06', 80000, 'ABSORBED', 'MATCHED')`,
        [tenantId, clientId, makerId, internalKindId],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_date,
           expected_amount, deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'SAVINGS', '2026-12-02', 70000, 'CHURNED', 'MATCHED')`,
        [tenantId, clientId, makerId],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_date,
           expected_amount, deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'SAVINGS', '2026-01-15', 999999, 'ABSORBED', 'MATCHED')`,
        [tenantId, clientId, makerId],
      );
    });

    const bounds = monthBounds(2026, 12);
    const board = await withTenantTransaction(tenantId, (db) => loadBoard(db, {
      range: 'month',
      year: 2026,
      month: 12,
      bounds,
      previous: monthBounds(2026, 11),
      today: '2026-12-07',
      monthLabel: 'דצמבר 2026',
    }));
    const raises = board.kpis.find((kpi) => kpi.id === 'raises');
    expect(raises?.label).toBe('גיוסים החודש');
    expect(raises?.value).toBe(150_000);
    const savings = board.recruitment.groups.find((group) => group.name === 'חיסכון');
    expect(savings?.actual).toBe(raises?.value);
    expect(board.recruitment.actual).toBe(raises?.value);
    expect(board.recruitment.percent).toBe(75);
  });
});
