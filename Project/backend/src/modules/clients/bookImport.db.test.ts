import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../../domain/errors.js';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { CLIENT_SHEET, PRODUCT_SHEET, clientHeaders, productHeaders } from './bookImport.js';
import { closeClientAsset } from '../assets/assets.service.js';
import { commitWorkbook, previewWorkbook } from './bookImport.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const validId = '000000018';

async function workbook(rows: {
  clients: Array<Record<string, string | number>>;
  products: Array<Record<string, string | number>>;
}): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const clients = book.addWorksheet(CLIENT_SHEET);
  const products = book.addWorksheet(PRODUCT_SHEET);
  clients.addRow([...clientHeaders]);
  products.addRow([...productHeaders]);
  for (const row of rows.clients) clients.addRow(clientHeaders.map((header) => row[header] ?? ''));
  for (const row of rows.products) products.addRow(productHeaders.map((header) => row[header] ?? ''));
  return Buffer.from(await book.xlsx.writeBuffer());
}

function clientRow(overrides: Record<string, string | number> = {}): Record<string, string | number> {
  return {
    'ת"ז': validId,
    'שם פרטי': 'בדוי',
    'שם משפחה': 'אלמוני',
    טלפון: '0501234567',
    מייל: 'synthetic@example.com',
    'מקור לקוח': 'גויס עצמאית',
    ...overrides,
  };
}

function productRow(overrides: Record<string, string | number> = {}): Record<string, string | number> {
  return {
    'ת"ז לקוח': validId,
    חברה: 'הפניקס',
    'סוג מוצר': 'חיסכון',
    מסלול: 'כללי',
    'מספר פוליסה/חשבון': 'POL-1',
    'יתרה צבורה (₪)': 10000,
    'הפקדה חודשית (₪)': 200,
    'תאריך הצטרפות': '2024-06-01',
    'גיוס חדש': 'לא',
    ...overrides,
  };
}

async function countFor(tenantId: string): Promise<{ clients: number; assets: number; balances: number; balance: string; deals: number; activity: number; phone: string }> {
  return withTenantTransaction(tenantId, async (db) => {
    const clients = await queryRows<{ count: number; phone: string }>(
      db,
      `SELECT count(*)::int AS count, max(phone) AS phone FROM clients WHERE tenant_id = $1`,
      [tenantId],
    );
    const assets = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets WHERE tenant_id = $1`, [tenantId]);
    const balances = await queryRows<{ count: number; balance: string }>(
      db,
      `SELECT count(*)::int AS count, max(balance_agorot)::text AS balance FROM client_asset_balances WHERE tenant_id = $1`,
      [tenantId],
    );
    const deals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM deals WHERE tenant_id = $1`, [tenantId]);
    const activity = await queryRows<{ count: number }>(
      db,
      `SELECT count(*)::int AS count FROM client_activity WHERE tenant_id = $1 AND label_he = 'יובא מקובץ'`,
      [tenantId],
    );
    return {
      clients: clients[0]?.count ?? 0,
      phone: clients[0]?.phone ?? '',
      assets: assets[0]?.count ?? 0,
      balances: balances[0]?.count ?? 0,
      balance: balances[0]?.balance ?? '',
      deals: deals[0]?.count ?? 0,
      activity: activity[0]?.count ?? 0,
    };
  });
}

async function clearImported(tenantId: string): Promise<void> {
  await withOwnerTenantTransaction(tenantId, async (db) => {
    await db.query(`DELETE FROM client_activity WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
    await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
  });
}

describe.skipIf(!databaseUrl)('client workbook import', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();

  beforeAll(async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'ייבוא סינתטי')`, [tenantId]);
      await db.query(`INSERT INTO client_sources (id, tenant_id, name_he) VALUES (gen_random_uuid(), $1, 'גויס עצמאית')`, [tenantId]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES (gen_random_uuid(), $1, 'הפניקס', 'INSURANCE')`,
        [tenantId],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he, sort_order) VALUES (gen_random_uuid(), $1, 'חיסכון', 1)`, [tenantId]);
    });
  });

  beforeEach(async () => {
    await clearImported(tenantId);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await clearImported(tenantId).catch(() => undefined);
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('imports a valid file as one client and one existing product', async () => {
    const file = await workbook({ clients: [clientRow()], products: [productRow()] });
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(true);
    expect(preview.lines.map((line) => line.status)).toEqual(['new', 'new']);
    expect(preview.totals.clients).toBe(1);
    expect(preview.totals.products).toBe(1);
    expect(preview.totals.aumLabel).toContain('10,000');
    expect(JSON.stringify(preview)).not.toContain(validId);

    const summary = await commitWorkbook(tenantId, file);
    expect(summary.createdClients).toBe(1);
    expect(summary.createdProducts).toBe(1);
    expect(summary.deals).toBe(0);
    expect(await countFor(tenantId)).toMatchObject({
      clients: 1,
      assets: 1,
      balances: 1,
      balance: '1000000',
      deals: 0,
      activity: 1,
      phone: '0501234567',
    });
  });

  it('updates the same client and product on a second upload', async () => {
    await commitWorkbook(tenantId, await workbook({ clients: [clientRow()], products: [productRow()] }));
    const second = await commitWorkbook(
      tenantId,
      await workbook({
        clients: [clientRow({ טלפון: '0509999999' })],
        products: [productRow({ 'יתרה צבורה (₪)': 12500 })],
      }),
    );
    expect(second.updatedClients).toBe(1);
    expect(second.updatedProducts).toBe(1);
    expect(second.deals).toBe(0);
    expect(await countFor(tenantId)).toEqual({
      clients: 1,
      phone: '0509999999',
      assets: 1,
      balances: 1,
      balance: '1250000',
      deals: 0,
      activity: 2,
    });
  });

  it('rejects an invalid file and writes nothing', async () => {
    await commitWorkbook(tenantId, await workbook({ clients: [clientRow()], products: [productRow()] }));
    const broken = await workbook({
      clients: [clientRow({ 'ת"ז': '000000042', 'שם משפחה': 'אחר', מייל: 'bad' })],
      products: [],
    });
    await expect(commitWorkbook(tenantId, broken)).rejects.toMatchObject({ code: 'IMPORT_INVALID' });
    expect(await countFor(tenantId)).toMatchObject({ clients: 1, phone: '0501234567', assets: 1, deals: 0 });
  });

  it('hides imported rows from another tenant', async () => {
    await commitWorkbook(tenantId, await workbook({ clients: [clientRow()], products: [productRow()] }));
    await getPool();
    await ensureRlsTester(getPool());
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const clients = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM clients`);
      const assets = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets`);
      const activity = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_activity`);
      return {
        clients: clients[0]?.count ?? 0,
        assets: assets[0]?.count ?? 0,
        activity: activity[0]?.count ?? 0,
      };
    });
    expect(hidden).toEqual({ clients: 0, assets: 0, activity: 0 });
  });

  it('does not claw back a product imported as existing', async () => {
    await commitWorkbook(tenantId, await workbook({ clients: [clientRow()], products: [productRow({ 'תאריך הצטרפות': '2026-08-01' })] }));
    const versionId = randomUUID();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`UPDATE tenants SET clawback_enabled = true WHERE id = $1`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      await db.query(
        `INSERT INTO clawback_rules (tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope)
         VALUES ($1, $2, 12, 1, 0, 12, 'savings')`,
        [tenantId, versionId],
      );
      await db.query(
        `INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise)
         SELECT $1, 'כסף חדש', true
         WHERE NOT EXISTS (SELECT 1 FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש')`,
        [tenantId],
      );
      const asset = await queryRows<{ id: string; client_id: string; product_id: string; institution_id: string }>(
        db,
        `SELECT id, client_id, product_id, institution_id FROM client_assets WHERE tenant_id = $1`,
        [tenantId],
      );
      const kind = await queryRows<{ id: string }>(db, `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש'`, [tenantId]);
      const row = asset[0]!;
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id,
           deal_date, expected_amount, expected_gross_scope, expected_net_scope,
           deal_status, reconciliation_status, agreement_version_id
         ) VALUES ($1, $2, $3, 'SAVINGS', $4, $5, '2026-08-01', 10000, 100, 38.14, 'ABSORBED', 'MATCHED', $6)`,
        [tenantId, row.client_id, row.institution_id, row.product_id, kind[0]!.id, versionId],
      );
      const deal = await queryRows<{ id: string }>(db, `SELECT id FROM deals WHERE tenant_id = $1 AND asset_id IS NULL`, [tenantId]);
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, 'scope', 10000, 3814)`,
        [tenantId, deal[0]!.id],
      );
    });
    const assetId = await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE tenant_id = $1`, [tenantId]);
      return assets[0]!.id;
    });
    await closeClientAsset(tenantId, assetId, '2026-12-01');
    const clawbacks = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM commission_lines WHERE tenant_id = $1 AND kind = 'clawback'`, [tenantId]),
    );
    expect(clawbacks[0]?.count).toBe(0);
  });

  it('rolls back a new recruitment when the deal cannot be priced', async () => {
    const rollbackTenant = randomUUID();
    await withTenantTransaction(rollbackTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'ייבוא כישלון')`, [rollbackTenant]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES (gen_random_uuid(), $1, 'הפניקס', 'INSURANCE')`,
        [rollbackTenant],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he, sort_order) VALUES (gen_random_uuid(), $1, 'חיסכון', 1)`, [rollbackTenant]);
    });
    try {
      const failing = await workbook({
        clients: [clientRow({ 'מקור לקוח': '' })],
        products: [productRow({ 'גיוס חדש': 'כן', 'הפקדה חד-פעמית כולל ניוד (₪)': 14000, 'הפקדה חודשית (₪)': '' })],
      });
      await expect(commitWorkbook(rollbackTenant, failing)).rejects.toBeInstanceOf(DomainError);
      const rolledBack = await withTenantTransaction(rollbackTenant, async (db) => {
        const clients = await queryRows<{ count: number }>(
          db,
          `SELECT count(*)::int AS count FROM clients WHERE tenant_id = $1`,
          [rollbackTenant],
        );
        const assets = await queryRows<{ count: number }>(
          db,
          `SELECT count(*)::int AS count FROM client_assets WHERE tenant_id = $1`,
          [rollbackTenant],
        );
        return { clients: clients[0]?.count ?? 0, assets: assets[0]?.count ?? 0 };
      });
      expect(rolledBack).toEqual({ clients: 0, assets: 0 });
    } finally {
      await withOwnerTenantTransaction(rollbackTenant, async (db) => {
        await db.query(`DELETE FROM client_activity WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM products WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [rollbackTenant]);
        await db.query(`DELETE FROM tenants WHERE id = $1`, [rollbackTenant]);
      }).catch(() => undefined);
    }
  });
});
