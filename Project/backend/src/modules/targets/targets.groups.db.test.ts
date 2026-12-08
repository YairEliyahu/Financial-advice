import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { PRODUCT_LABELS } from '../commission/catalog.js';
import { monthBounds } from '../dashboard/dates.js';
import { loadGroupProgress } from './targets.groups.js';

installTestDatabaseEnv();

describe('גמל להשקעה standing-order label', () => {
  it('renames only the גמל להשקעה שוטף label', () => {
    expect(PRODUCT_LABELS.INVESTMENT_PROVIDENT_ONGOING).toBe('גמל להשקעה הוראת קבע');
    expect(PRODUCT_LABELS.INVESTMENT_PROVIDENT_ONGOING).not.toContain('שוטף');
    expect(PRODUCT_LABELS.SAVINGS_ONGOING).toBe('חיסכון שוטף');
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('target groups use the raises of that group', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const clientId = randomUUID();
  const makerId = randomUUID();
  const savingsProduct = randomUUID();
  const gemelProduct = randomUUID();
  const savingsGroup = randomUUID();
  const gemelGroup = randomUUID();
  const standingGroup = randomUUID();
  const internalKind = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM sales_follow_ups WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM target_groups WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await withOwnerTenantTransaction(otherTenant, async (db) => {
      await db.query(`DELETE FROM target_groups WHERE tenant_id = $1`, [otherTenant]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [otherTenant]);
    }).catch(() => undefined);
    await closePool();
  });

  it('matches each group actual to that group only, and hides the other tenant', async () => {
    await ensureRlsTester();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'קבוצות יעד')`, [tenantId]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'חברה', 'INSURANCE')`,
        [makerId, tenantId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח', 'לקוח', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון')`, [savingsProduct, tenantId]);
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'גמל להשקעה')`, [gemelProduct, tenantId]);
      await db.query(
        `INSERT INTO deal_kinds (id, tenant_id, name_he, counts_as_raise) VALUES ($1, $2, 'פנימי', false)`,
        [internalKind, tenantId],
      );
      await db.query(
        `INSERT INTO target_groups (id, tenant_id, name_he, sort_order, measure, target_agorot)
         VALUES ($1, $2, 'חיסכון', 1, 'raise', 150000000), ($3, $2, 'גמל', 2, 'raise', 350000000), ($4, $2, 'הוראת קבע', 3, 'standing_order', 1000000)`,
        [savingsGroup, tenantId, gemelGroup, standingGroup],
      );
      await db.query(
        `INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
         VALUES ($1, $2, $3, 'SAVINGS'), ($4, $2, $5, 'INVESTMENT_PROVIDENT_ONGOING'), ($6, $2, $5, 'INVESTMENT_PROVIDENT_ONGOING')`,
        [savingsGroup, tenantId, savingsProduct, gemelGroup, gemelProduct, standingGroup],
      );
      await db.query(
        `INSERT INTO deals (tenant_id, client_id, manufacturer_id, product_id, product_type, deal_date, expected_amount, deal_status, reconciliation_status)
         VALUES ($1, $2, $3, $4, 'SAVINGS', '2026-12-04', 100000, 'ABSORBED', 'MATCHED')`,
        [tenantId, clientId, makerId, savingsProduct],
      );
      await db.query(
        `INSERT INTO deals (tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount, deal_status, reconciliation_status)
         VALUES ($1, $2, $3, 'SAVINGS', '2026-12-05', 50000, 'SUBMITTED', 'PENDING_INTAKE')`,
        [tenantId, clientId, makerId],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_id, product_type, deal_date,
           expected_amount, deal_status, reconciliation_status, calculation_snapshot
         ) VALUES (
           $1, $2, $3, $4, 'INVESTMENT_PROVIDENT_ONGOING', '2026-12-06',
           200000, 'ABSORBED', 'MATCHED', '{"deposit":{"monthlyAgorot":"1000000"}}'::jsonb
         )`,
        [tenantId, clientId, makerId, gemelProduct],
      );
      await db.query(
        `INSERT INTO deals (tenant_id, client_id, manufacturer_id, product_id, product_type, deal_kind_id, deal_date, expected_amount, deal_status, reconciliation_status)
         VALUES ($1, $2, $3, $4, 'INVESTMENT_PROVIDENT_ONGOING', $5, '2026-12-06', 80000, 'ABSORBED', 'MATCHED')`,
        [tenantId, clientId, makerId, gemelProduct, internalKind],
      );
      await db.query(
        `INSERT INTO deals (tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount, deal_status, reconciliation_status)
         VALUES ($1, $2, $3, 'SAVINGS', '2026-12-02', 70000, 'CHURNED', 'MATCHED')`,
        [tenantId, clientId, makerId],
      );
      await db.query(
        `INSERT INTO deals (tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount, deal_status, reconciliation_status)
         VALUES ($1, $2, $3, 'RISK', '2026-12-03', 90000, 'ABSORBED', 'MATCHED')`,
        [tenantId, clientId, makerId],
      );
    });

    const bounds = monthBounds(2026, 12);
    const groups = await withTenantTransaction(tenantId, (db) => loadGroupProgress(db, bounds.start, bounds.end));
    const savings = groups.find((group) => group.name === 'חיסכון');
    const gemel = groups.find((group) => group.name === 'גמל');
    const standing = groups.find((group) => group.name === 'הוראת קבע');
    expect(savings?.actual).toBe(150_000);
    expect(gemel?.actual).toBe(200_000);
    expect(standing?.actual).toBe(10_000);

    const oracle = await withTenantTransaction(tenantId, async (db) => {
      const raises = await queryRows<{ amount: string }>(
        db,
        `SELECT COALESCE(SUM(COALESCE(d.actual_amount, d.expected_amount, 0)), 0)::text AS amount
         FROM deals d
         JOIN clients c ON c.id = d.client_id AND c.tenant_id = d.tenant_id
         LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
         WHERE d.tenant_id = $3
           AND d.product_type = 'SAVINGS'
           AND d.deal_date >= $1::date AND d.deal_date < $2::date
           AND d.deal_status <> 'CHURNED'
           AND c.archive_reason IS DISTINCT FROM 'mistake'
           AND COALESCE(dk.counts_as_raise, true)`,
        [bounds.start, bounds.end, tenantId],
      );
      return Number(raises[0]?.amount ?? 0);
    });
    expect(savings?.actual).toBe(oracle);

    await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'דייר אחר')`, [otherTenant]);
    });
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM target_groups`);
      return rows[0]?.count ?? 0;
    });
    expect(hidden).toBe(0);

    const forced = await withOwnerTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ relname: string; forced: boolean }>(
        db,
        `SELECT c.relname, c.relforcerowsecurity AS forced
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname IN ('target_groups', 'target_group_members', 'sales_follow_ups')`,
      );
      return rows;
    });
    expect(forced).toHaveLength(3);
    expect(forced.every((row) => row.forced)).toBe(true);
  });
});
