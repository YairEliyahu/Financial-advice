import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, describe, expect, it } from 'vitest';
import { LARGE_CHANGE_WARNING } from '../../../../shared/quarter.js';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { encryptIdNumber, idNumberBlindIndex } from '../clients/idNumber.js';
import { replaceBalanceOn } from '../assets/assets.service.js';
import { holdingTrailingNetAgorot, loadTrailingBook } from '../dashboard/trailingBook.js';
import { commitBalanceWorkbook, exportCurrentBalances, previewBalanceWorkbook } from './balances.service.js';
import { syncPortfolioTask } from './balances.model.js';
import { BALANCE_HEADERS } from './balances.workbook.js';

installTestDatabaseEnv();
process.env.ID_ENCRYPTION_KEY = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const ID_NUMBER = '123456782';

describe.skipIf(!databaseUrl)('quarterly balance readings', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const product = randomUUID();
  const maker = randomUUID();
  const version = randomUUID();
  const clientId = randomUUID();
  const firstAsset = randomUUID();
  const secondAsset = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    for (const tenant of [tenantA, tenantB]) {
      await withOwnerTenantTransaction(tenant, async (db) => {
        await db.query(`DELETE FROM tasks WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM task_kinds WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM tenants WHERE id = $1`, [tenant]);
      }).catch(() => undefined);
    }
    await closePool();
  });

  async function seedBook(): Promise<void> {
    const encrypted = encryptIdNumber(ID_NUMBER);
    const hash = idNumberBlindIndex(ID_NUMBER);
    await withTenantTransaction(tenantA, async (db) => {
      const role = await queryRows<{ role: string }>(db, `SELECT current_user AS role`);
      expect(role[0]?.role).toBe('shadow_app');
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'רבעון א') ON CONFLICT (id) DO NOTHING`, [tenantA]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE') ON CONFLICT (id) DO NOTHING`,
        [maker, tenantA],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון') ON CONFLICT (id) DO NOTHING`, [product, tenantA]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)
         ON CONFLICT (id) DO NOTHING`,
        [version, tenantA],
      );
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency
         )
         SELECT $1, $2, $3, 'trailing', 'percent', 0.004, 'aum', 'monthly'
         WHERE NOT EXISTS (
           SELECT 1 FROM rate_rules WHERE tenant_id = $1 AND agreement_version_id = $2 AND product_id = $3 AND kind = 'trailing'
         )`,
        [tenantA, version, product],
      );
      await db.query(
        `INSERT INTO clients (
           id, tenant_id, full_name, normalized_name, status,
           id_number_iv, id_number_ciphertext, id_number_auth_tag, id_number_hash
         ) VALUES ($1, $2, 'נועה דמו', 'נועה דמו', 'ACTIVE', $3, $4, $5, $6)
         ON CONFLICT (id) DO NOTHING`,
        [clientId, tenantA, encrypted.iv, encrypted.ciphertext, encrypted.authTag, hash],
      );
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, policy_number, managed_by_me, status, opened_on
         ) VALUES
         ($1, $3, $4, $5, $6, 'POL-A', true, 'active', '2026-01-01'),
         ($2, $3, $4, $5, $6, 'POL-B', true, 'active', '2026-01-01')
         ON CONFLICT (id) DO NOTHING`,
        [firstAsset, secondAsset, tenantA, clientId, product, maker],
      );
    });
  }

  it('inserts a new date and replaces only the same date', async () => {
    await ensureRlsTester();
    await seedBook();
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source) VALUES
         ($1, $2, '2026-09-30', 1000000, 'reading'),
         ($1, $2, '2026-12-07', 2000000, 'reading')`,
        [tenantA, firstAsset],
      );
      await replaceBalanceOn(db, tenantA, firstAsset, { asOf: '2026-12-07', balanceAgorot: 2500000 }, 'manual');
      const rows = await queryRows<{ as_of: string; balance_agorot: string; source: string }>(
        db,
        `SELECT as_of::text, balance_agorot::text, source FROM client_asset_balances WHERE asset_id = $1 ORDER BY as_of`,
        [firstAsset],
      );
      expect(rows).toEqual([
        { as_of: '2026-09-30', balance_agorot: '1000000', source: 'reading' },
        { as_of: '2026-12-07', balance_agorot: '2500000', source: 'manual' },
      ]);
      await db.query('SAVEPOINT keep_history');
      await expect(
        db.query(`UPDATE client_asset_balances SET balance_agorot = 1 WHERE asset_id = $1 AND as_of = '2026-09-30'`, [firstAsset]),
      ).rejects.toThrow(/insert-only/);
      await db.query('ROLLBACK TO SAVEPOINT keep_history');
    });
  });

  it('uses the latest reading dated before the month, not a later quarterly reading', async () => {
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM client_asset_balances WHERE asset_id = $1`, [secondAsset]);
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source) VALUES
         ($1, $2, '2026-09-30', 10000000, 'reading'),
         ($1, $2, '2026-12-07', 50000000, 'quarterly')`,
        [tenantA, secondAsset],
      );
      await db.query(`UPDATE client_assets SET status = 'closed', closed_on = '2026-02-01' WHERE id = $1`, [firstAsset]);
      const november = await loadTrailingBook(db, '2026-11-01', '2026-12-01');
      const december = await loadTrailingBook(db, '2026-12-01', '2027-01-01');
      const rates = { vatRate: 0.18, hqOverheadRate: 0.1, partnerSplitRate: 0.5 };
      const septemberNet = holdingTrailingNetAgorot({
        balanceAgorot: 10_000_000n,
        annualRate: '0.004',
        rates,
      });
      const decemberNet = holdingTrailingNetAgorot({
        balanceAgorot: 50_000_000n,
        annualRate: '0.004',
        rates,
      });
      expect(november.monthlyNetAgorot).toBe(septemberNet);
      expect(december.monthlyNetAgorot).toBe(decemberNet);
      expect(november.monthlyNetAgorot).not.toBe(december.monthlyNetAgorot);
    });
  });

  it('creates one portfolio task per tenant and quarter, then closes it when every active product is read', async () => {
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`DELETE FROM client_asset_balances WHERE asset_id = $1 AND as_of >= '2026-10-01'`, [secondAsset]);
      const first = await syncPortfolioTask(db, '2026-10-01');
      const second = await syncPortfolioTask(db, '2026-10-01');
      const later = await syncPortfolioTask(db, '2026-12-07');
      expect(first.title).toBe('עדכון תיקים – רבעון 4/2026');
      expect(second.label).toBe(first.label);
      expect(later.key).toBe('2026-Q4');
      const before = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM tasks WHERE tenant_id = $1 AND portfolio_quarter = '2026-Q4'`,
        [tenantA],
      );
      expect(before[0]?.count).toBe(1);
      await syncPortfolioTask(db, '2026-09-30');
      const quarters = await queryRows<{ portfolio_quarter: string; done_at: Date | null }>(
        db,
        `SELECT portfolio_quarter, done_at FROM tasks WHERE tenant_id = $1 AND portfolio_quarter IS NOT NULL ORDER BY portfolio_quarter`,
        [tenantA],
      );
      expect(quarters.map((row) => row.portfolio_quarter)).toEqual(['2026-Q3', '2026-Q4']);
      expect(quarters.find((row) => row.portfolio_quarter === '2026-Q4')?.done_at).toBeNull();
      await replaceBalanceOn(db, tenantA, secondAsset, { asOf: '2026-10-15', balanceAgorot: 50000000 }, 'manual');
      const closed = await syncPortfolioTask(db, '2026-12-07');
      expect(closed.done).toBe(true);
      expect(closed.label).toBe('עודכנו 1 מתוך 1 לקוחות');
      const done = await queryRows<{ done_at: Date | null }>(
        db,
        `SELECT done_at FROM tasks WHERE tenant_id = $1 AND portfolio_quarter = '2026-Q4'`,
        [tenantA],
      );
      expect(done[0]?.done_at).not.toBeNull();
    });
  });

  it('does not close a quarter at 0 of 0, and reopens it when a holding has no snapshot', async () => {
    await seedBook();
    const extra = randomUUID();
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`UPDATE client_assets SET status = 'closed', closed_on = '2026-01-02' WHERE tenant_id = $1`, [tenantA]);
      const empty = await syncPortfolioTask(db, '2026-12-07');
      expect(empty.products).toBe(0);
      expect(empty.done).toBe(false);
      expect(empty.label).toBe('עודכנו 0 מתוך 0 לקוחות');
      const emptyTask = await queryRows<{ done_at: Date | null }>(
        db,
        `SELECT done_at FROM tasks WHERE tenant_id = $1 AND portfolio_quarter = '2026-Q4'`,
        [tenantA],
      );
      expect(emptyTask[0]?.done_at).toBeNull();

      await db.query(`UPDATE client_assets SET status = 'active', closed_on = NULL WHERE id = $1`, [secondAsset]);
      await replaceBalanceOn(db, tenantA, secondAsset, { asOf: '2026-10-15', balanceAgorot: 50000000 }, 'manual');
      const closed = await syncPortfolioTask(db, '2026-12-07');
      expect(closed.products).toBe(1);
      expect(closed.updatedProducts).toBe(1);
      expect(closed.done).toBe(true);

      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, policy_number, managed_by_me, status, opened_on
         ) VALUES ($1, $2, $3, $4, $5, 'POL-REOPEN', true, 'active', '2026-11-01')`,
        [extra, tenantA, clientId, product, maker],
      );
      const reopened = await syncPortfolioTask(db, '2026-12-07');
      expect(reopened.products).toBe(2);
      expect(reopened.updatedProducts).toBe(1);
      expect(reopened.done).toBe(false);
      const task = await queryRows<{ done_at: Date | null }>(
        db,
        `SELECT done_at FROM tasks WHERE tenant_id = $1 AND portfolio_quarter = '2026-Q4'`,
        [tenantA],
      );
      expect(task[0]?.done_at).toBeNull();

      await db.query(`DELETE FROM client_assets WHERE id = $1`, [extra]);
      await db.query(`UPDATE client_assets SET status = 'active', closed_on = NULL WHERE tenant_id = $1`, [tenantA]);
    });
  });

  it('round-trips an export, warns above 30%, and commits only filled rows as quarterly readings', async () => {
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`UPDATE client_assets SET status = 'active', closed_on = NULL WHERE id = $1`, [firstAsset]);
      await db.query(`DELETE FROM client_asset_balances WHERE asset_id = $1`, [firstAsset]);
      await db.query(`DELETE FROM client_asset_balances WHERE asset_id = $1 AND as_of >= '2026-10-01'`, [secondAsset]);
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
         VALUES ($1, $2, '2026-09-30', 1000000, 'reading')`,
        [tenantA, firstAsset],
      );
    });
    const file = await exportCurrentBalances(tenantA, '2026-12-07');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file as unknown as ExcelJS.Buffer);
    const sheet = workbook.worksheets[0];
    expect(sheet?.views[0]).toMatchObject({ rightToLeft: true });
    expect(BALANCE_HEADERS.every((header, index) => sheet?.getRow(1).getCell(index + 1).text === header)).toBe(true);
    const idCell = sheet?.getRow(2).getCell(2);
    expect(idCell?.numFmt).toBe('@');
    expect(String(idCell?.value)).toBe(ID_NUMBER);

    const mild = await workbook.xlsx.writeBuffer();
    const mildBook = new ExcelJS.Workbook();
    await mildBook.xlsx.load(Buffer.from(mild) as unknown as ExcelJS.Buffer);
    const mildSheet = mildBook.worksheets[0];
    if (!mildSheet) throw new Error('missing sheet');
    mildSheet.getRow(2).getCell(8).value = 11000;
    const mildPreview = await previewBalanceWorkbook(tenantA, Buffer.from(await mildBook.xlsx.writeBuffer()), '2026-12-07');
    expect(mildPreview.lines).toHaveLength(1);
    expect(mildPreview.lines[0]?.warning).toBeNull();
    expect(mildPreview.lines[0]?.changeLabel).toBe('+10.0%');
    expect(mildPreview.canCommit).toBe(true);

    const sharp = new ExcelJS.Workbook();
    await sharp.xlsx.load(file as unknown as ExcelJS.Buffer);
    const sharpSheet = sharp.worksheets[0];
    if (!sharpSheet) throw new Error('missing sheet');
    sharpSheet.getRow(2).getCell(8).value = 14000;
    const sharpBuffer = Buffer.from(await sharp.xlsx.writeBuffer());
    const sharpPreview = await previewBalanceWorkbook(tenantA, sharpBuffer, '2026-12-07');
    expect(sharpPreview.lines).toHaveLength(1);
    expect(sharpPreview.lines[0]?.warning).toBe(LARGE_CHANGE_WARNING);
    expect(sharpPreview.canCommit).toBe(true);
    const committed = await commitBalanceWorkbook(tenantA, sharpBuffer, '2026-12-07');
    expect(committed.updated).toBe(1);
    expect(committed.kind).toBe('balances');

    await withTenantTransaction(tenantA, async (db) => {
      const rows = await queryRows<{ as_of: string; balance_agorot: string; source: string }>(
        db,
        `SELECT as_of::text, balance_agorot::text, source FROM client_asset_balances WHERE asset_id = $1 ORDER BY as_of`,
        [firstAsset],
      );
      expect(rows).toEqual([
        { as_of: '2026-09-30', balance_agorot: '1000000', source: 'reading' },
        { as_of: '2026-12-07', balance_agorot: '1400000', source: 'quarterly' },
      ]);
      const untouched = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM client_asset_balances WHERE asset_id = $1 AND as_of = '2026-12-07'`,
        [secondAsset],
      );
      expect(untouched[0]?.count).toBe(0);
    });
  });

  it('hides the other tenant’s readings and portfolio task', async () => {
    await withTenantTransaction(tenantB, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'רבעון ב') ON CONFLICT (id) DO NOTHING`, [tenantB]);
      await db.query('SET LOCAL ROLE shadow_rls_tester');
      const balances = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_asset_balances`);
      const tasks = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM tasks`);
      expect(balances[0]?.count).toBe(0);
      expect(tasks[0]?.count).toBe(0);
    });
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE shadow_rls_tester');
      const bare = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM client_asset_balances`);
      expect(bare.rows[0]?.count).toBe(0);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
