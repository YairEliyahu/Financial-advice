import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { closePool, getPool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { hashPassword } from '../auth/password.js';
import { parseDecimal, roundDiv, trailingPocketAgorot } from '../commission/money.js';
import { loadTrailingBook, loadTrailingInstitutions, monthlyTrailingGrossAgorot } from '../dashboard/trailingBook.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import {
  forecastColumnLabels,
  forecastShekels,
  formatForecastAmount,
  invoiceFromNetAgorot,
  loadAnnualForecast,
  trailingSnapshotBounds,
} from './forecast.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

function withinAgora(actual: bigint, net: bigint): void {
  const invoice = invoiceFromNetAgorot(net, '0.18');
  const rounded = roundDiv(net * 118n, 100n);
  expect(actual).toBe(invoice);
  expect(actual >= rounded - 1n && actual <= rounded + 1n).toBe(true);
}

describe('forecast invoice math', () => {
  it('bills the advisor net times VAT, not the agency gross', () => {
    const net = 43475n;
    const invoice = invoiceFromNetAgorot(net, '0.18');
    expect(invoice).not.toBe(114000n);
    expect(invoice >= 51300n - 1n && invoice <= 51300n + 1n).toBe(true);
    withinAgora(invoice, net);
  });
});

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('annual forecast on shadow_test', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const app = createApp();

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await purgeTenant(otherTenant).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('counts the whole managed book, invoices net times VAT, and matches the dashboard and excel', { timeout: 60_000 }, async () => {
    const scopeMaker = randomUUID();
    const savingsMaker = randomUUID();
    const bookMaker = randomUUID();
    const bankMaker = randomUUID();
    const draftMaker = randomUUID();
    const foreignMaker = randomUUID();
    const product = randomUUID();
    const version = randomUUID();
    const clientA = randomUUID();
    const clientB = randomUUID();
    const foreignClient = randomUUID();
    const portfolioDeal = randomUUID();
    const savingsDeal = randomUUID();
    const oldDeal = randomUUID();
    const draftDeal = randomUUID();

    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'תחזית בדיקה')`, [tenantId]);
      await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
        userId,
        tenantId,
        phone,
        await hashPassword('forecast-test'),
      ]);
      await db.query(
        `INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
        [sessionId, userId, tenantId],
      );
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [version, tenantId],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון בדיקה')`, [product, tenantId]);
      const makers: Array<[string, string, boolean]> = [
        [scopeMaker, 'מוסד היקף', false],
        [savingsMaker, 'מוסד חיסכון', false],
        [bookMaker, 'מוסד תיק', false],
        [bankMaker, 'מוסד בנק', true],
        [draftMaker, 'מוסד טיוטה', false],
      ];
      for (const [id, name, outside] of makers) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type, outside_system)
           VALUES ($1, $2, $3, 'INSURANCE', $4)`,
          [id, tenantId, name, outside],
        );
      }
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency
         ) VALUES ($1, $2, $3, 'trailing', 'percent', 0.004, 'aum', 'monthly')`,
        [tenantId, version, product],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES
         ($1, $3, 'לקוח תחזית א', 'לקוח תחזית א', 'ACTIVE'),
         ($2, $3, 'לקוח תחזית ב', 'לקוח תחזית ב', 'ACTIVE')`,
        [clientA, clientB, tenantId],
      );

      const assets: Array<[string, string, string]> = [
        [randomUUID(), clientA, scopeMaker],
        [randomUUID(), clientA, savingsMaker],
        [randomUUID(), clientB, bookMaker],
        [randomUUID(), clientB, bankMaker],
      ];
      const balances = new Map<string, string>([
        [scopeMaker, '10000000'],
        [savingsMaker, '20000000'],
        [bookMaker, '5000000'],
        [bankMaker, '90000000'],
      ]);
      for (const [assetId, clientId, makerId] of assets) {
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
           ) VALUES ($1, $2, $3, $4, $5, true, 'active', '2020-01-01')`,
          [assetId, tenantId, clientId, product, makerId],
        );
        await db.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot)
           VALUES ($1, $2, '2020-06-01', $3)`,
          [tenantId, assetId, balances.get(makerId)],
        );
      }

      async function insertDeal(input: {
        id: string;
        clientId: string;
        makerId: string;
        productType: string;
        status: string;
        absorbedOn: string | null;
        recognized: string;
      }) {
        await db.query(
          `INSERT INTO deals (
             id, tenant_id, client_id, manufacturer_id, product_type, deal_date, absorbed_on,
             expected_amount, actual_amount, recognized_net_scope,
             enters_aum, deal_status, reconciliation_status
           ) VALUES (
             $1, $2, $3, $4, $5, COALESCE($6::date, '2026-04-01'), $6::date,
             1000, 1000, $7,
             true, $8, 'MATCHED'
           )`,
          [input.id, tenantId, input.clientId, input.makerId, input.productType, input.absorbedOn, input.recognized, input.status],
        );
      }

      await insertDeal({
        id: portfolioDeal,
        clientId: clientA,
        makerId: scopeMaker,
        productType: 'PORTFOLIO_MANAGEMENT',
        status: 'ABSORBED',
        absorbedOn: '2026-03-15',
        recognized: '9999.99',
      });
      await insertDeal({
        id: savingsDeal,
        clientId: clientB,
        makerId: savingsMaker,
        productType: 'SAVINGS',
        status: 'ABSORBED',
        absorbedOn: '2026-08-01',
        recognized: '1000.00',
      });
      await insertDeal({
        id: oldDeal,
        clientId: clientB,
        makerId: bookMaker,
        productType: 'SAVINGS',
        status: 'ABSORBED',
        absorbedOn: '2025-06-01',
        recognized: '7777.77',
      });
      await insertDeal({
        id: draftDeal,
        clientId: clientA,
        makerId: draftMaker,
        productType: 'SAVINGS',
        status: 'SUBMITTED',
        absorbedOn: null,
        recognized: '5000.00',
      });
      const voidedDeal = randomUUID();
      await insertDeal({
        id: voidedDeal,
        clientId: clientB,
        makerId: bookMaker,
        productType: 'SAVINGS',
        status: 'ABSORBED',
        absorbedOn: '2026-09-01',
        recognized: '0.00',
      });
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot, voided_at)
         VALUES
           ($1, $2, 'scope', 114000, 43475, NULL),
           ($1, $2, 'trailing', 800000, 5000000, NULL),
           ($1, $3, 'scope', 1, 999999999, now())`,
        [tenantId, portfolioDeal, voidedDeal],
      );
    });

    await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'תחזית אחרת')`, [otherTenant]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מוסד זר', 'INSURANCE')`,
        [foreignMaker, otherTenant],
      );
      const foreignProduct = randomUUID();
      await db.query(`INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $2, 'חיסכון זר')`, [foreignProduct, otherTenant]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח זר', 'לקוח זר', 'ACTIVE')`,
        [foreignClient, otherTenant],
      );
      const assetId = randomUUID();
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
         ) VALUES ($1, $2, $3, $4, $5, true, 'active', '2020-01-01')`,
        [assetId, otherTenant, foreignClient, foreignProduct, foreignMaker],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES ($1, $2, '2020-06-01', 80000000)`,
        [otherTenant, assetId],
      );
    });

    await ensureRlsTester(getPool());
    const snapshot = trailingSnapshotBounds(2026);
    const visible = await withTenantTransaction(tenantId, async (db) => {
      await db.query('SET LOCAL ROLE shadow_rls_tester');
      const forecast = await loadAnnualForecast(db, 2026);
      const book = await loadTrailingBook(db, snapshot.start, snapshot.end);
      const institutions = await loadTrailingInstitutions(db, snapshot.start, snapshot.end);
      return { forecast, book, institutions };
    });
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query('SET LOCAL ROLE shadow_rls_tester');
      return loadAnnualForecast(db, 2026);
    });

    const names = visible.forecast.rows.map((row) => row.institutionName);
    expect(names).toEqual(expect.arrayContaining(['מוסד היקף', 'מוסד חיסכון', 'מוסד תיק']));
    expect(names).not.toContain('מוסד בנק');
    expect(names).not.toContain('מוסד טיוטה');
    expect(names).not.toContain('מוסד זר');
    expect(hidden.rows.map((row) => row.institutionName)).not.toContain('מוסד היקף');

    const annual = (balance: bigint) =>
      trailingPocketAgorot(monthlyTrailingGrossAgorot(balance, '0.004'), parseDecimal('0.18'), parseDecimal('0.10')) * 12n;
    const byName = new Map(visible.forecast.rows.map((row) => [row.institutionName, row]));
    expect(byName.get('מוסד היקף')?.trailingNetAgorot).toBe(annual(10_000_000n).toString());
    expect(byName.get('מוסד חיסכון')?.trailingNetAgorot).toBe(annual(20_000_000n).toString());
    expect(byName.get('מוסד תיק')?.trailingNetAgorot).toBe(annual(5_000_000n).toString());
    expect(byName.get('מוסד היקף')?.scopeNetAgorot).toBe('43475');
    expect(byName.get('מוסד היקף')?.scopeInvoiceAgorot).not.toBe('114000');
    expect(byName.get('מוסד חיסכון')?.scopeNetAgorot).toBe('100000');
    expect(byName.get('מוסד תיק')?.scopeNetAgorot).toBe('0');

    for (const institution of visible.institutions) {
      const row = byName.get(institution.institutionName);
      expect(row?.trailingNetAgorot).toBe((institution.monthlyNetAgorot * 12n).toString());
    }
    const outsideMonthly = Number(
      trailingPocketAgorot(monthlyTrailingGrossAgorot(90_000_000n, '0.004'), parseDecimal('0.18'), parseDecimal('0.10')),
    );
    const inSystemMonthly = visible.institutions.reduce((sum, row) => sum + Number(row.monthlyNetAgorot), 0);
    expect(visible.book.monthlyNetAgorot).toBe(inSystemMonthly + outsideMonthly);

    const nets = visible.forecast.rows.map((row) => BigInt(row.totalNetAgorot));
    for (let index = 1; index < nets.length; index += 1) {
      const previous = nets[index - 1] ?? 0n;
      const current = nets[index] ?? 0n;
      expect(previous >= current).toBe(true);
    }

    let scopeNet = 0n;
    let trailingNet = 0n;
    for (const row of [...visible.forecast.rows, visible.forecast.totals]) {
      withinAgora(BigInt(row.scopeInvoiceAgorot), BigInt(row.scopeNetAgorot));
      withinAgora(BigInt(row.trailingInvoiceAgorot), BigInt(row.trailingNetAgorot));
      withinAgora(BigInt(row.totalInvoiceAgorot), BigInt(row.totalNetAgorot));
      expect(BigInt(row.totalNetAgorot)).toBe(BigInt(row.scopeNetAgorot) + BigInt(row.trailingNetAgorot));
    }
    for (const row of visible.forecast.rows) {
      scopeNet += BigInt(row.scopeNetAgorot);
      trailingNet += BigInt(row.trailingNetAgorot);
    }
    expect(visible.forecast.totals.scopeNetAgorot).toBe(scopeNet.toString());
    expect(visible.forecast.totals.trailingNetAgorot).toBe(trailingNet.toString());
    expect(visible.forecast.totals.totalNetAgorot).toBe((scopeNet + trailingNet).toString());
    expect(visible.forecast.explanation).toContain('התיק המנוהל');
    expect(visible.forecast.explanation).toContain('1.18');

    const view = await dashboard(tenantId, 2026, 6, 'month');
    const january = await dashboard(tenantId, 2026, 1, 'month');
    const card = view.cards.find((item) => item.id === 'annualForecast');
    const kpi = view.board.kpis.find((item) => item.id === 'forecast');
    const januaryKpi = january.board.kpis.find((item) => item.id === 'forecast');
    expect(card?.value).toBe(forecastShekels(visible.forecast.totals.totalNetAgorot));
    expect(kpi?.value).toBe(card?.value);
    expect(januaryKpi?.value).toBe(kpi?.value);
    expect(kpi?.explanation).toContain('התיק המנוהל');
    expect(kpi?.explanation).toBe(visible.forecast.explanation);

    const cookie = `sl_session=${sessionId}`;
    const listed = await request(app).get('/api/forecast?year=2026').set('Cookie', cookie);
    expect(listed.status).toBe(200);
    expect(listed.body.forecast.totals.totalNetAgorot).toBe(visible.forecast.totals.totalNetAgorot);
    expect(listed.body.forecast.rows).toHaveLength(visible.forecast.rows.length);

    const exported = await request(app)
      .get('/api/forecast/export?year=2026')
      .set('Cookie', cookie)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(exported.status).toBe(200);
    expect(String(exported.headers['content-type'])).toContain('spreadsheet');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(exported.body as unknown as ExcelJS.Buffer);
    const sheet = workbook.worksheets[0];
    expect(sheet?.getRow(1).values).toEqual([undefined, ...forecastColumnLabels]);
    const last = sheet?.getRow((visible.forecast.rows.length ?? 0) + 2);
    expect(last?.getCell(1).value).toBe('סה״כ');
    expect(last?.getCell(6).value).toBe(formatForecastAmount(visible.forecast.totals.totalNetAgorot));
    expect(last?.getCell(7).value).toBe(formatForecastAmount(visible.forecast.totals.totalInvoiceAgorot));
  });
});
