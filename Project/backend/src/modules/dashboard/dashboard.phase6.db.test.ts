import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { withQueryCount, type Db } from '../../db/transaction.js';
import { hashPassword } from '../auth/password.js';
import { jerusalemToday } from './dates.js';
import { dashboard } from './dashboard.service.js';
import type { DashboardCard } from './dashboard.cards.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const ownerUrl = databaseUrl;

describe.skipIf(!databaseUrl || !ownerUrl)('phase 6 dashboard', () => {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const clientRaise = randomUUID();
  const clientBase = randomUUID();
  const clientMerged = randomUUID();
  const dealRaise = randomUUID();
  const dealOngoing = randomUUID();
  const dealTransfer = randomUUID();
  const dealBase = randomUUID();
  const dealOld = randomUUID();
  const managedAsset = randomUUID();
  const externalAsset = randomUUID();
  const closedAsset = randomUUID();
  const app = createApp();
  const owner = new pg.Pool({
    connectionString: ownerUrl ?? 'postgresql://refused:refused@127.0.0.1:9/refused',
  });
  const originalDatabaseUrl = process.env.DATABASE_URL;

  async function applyRuntimeRole(): Promise<void> {
    const migration = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/006_runtime_role.sql'),
      'utf8',
    );
    let last: unknown;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const db = await owner.connect();
      try {
        await db.query('BEGIN');
        await db.query('SELECT pg_advisory_xact_lock(842111)');
        await db.query(migration);
        await db.query('COMMIT');
        return;
      } catch (error) {
        last = error;
        await db.query('ROLLBACK').catch(() => undefined);
        const message = error instanceof Error ? error.message : '';
        const retryable = message.includes('tuple concurrently updated') || message.includes('deadlock detected');
        if (!retryable || attempt === 5) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      } finally {
        db.release();
      }
    }
    throw last;
  }

  async function asOwner(tenant: string, fn: (db: Db) => Promise<void>): Promise<void> {
    let last: unknown;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const db = await owner.connect();
      try {
        await db.query('BEGIN');
        await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
        await fn(db);
        await db.query('COMMIT');
        return;
      } catch (error) {
        last = error;
        await db.query('ROLLBACK').catch(() => undefined);
        const message = error instanceof Error ? error.message : '';
        const retryable = message.includes('tuple concurrently updated') || message.includes('deadlock detected');
        if (!retryable || attempt === 5) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      } finally {
        db.release();
      }
    }
    throw last;
  }

  async function wipe(tenant: string): Promise<void> {
    await asOwner(tenant, async (db) => {
      await db.query(`DELETE FROM financial_events WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM tasks WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM task_kinds WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM sessions WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM review_name_patterns WHERE tenant_id = $1`, [tenant]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenant]);
    }).catch(() => undefined);
  }

  afterAll(async () => {
    if (!databaseUrl || !ownerUrl) return;
    process.env.DATABASE_URL = originalDatabaseUrl;
    await wipe(tenantId);
    await owner.end();
    await closePool();
  });

  it('counts raises, assets, clients, and income from lines and snapshots', async () => {
    await applyRuntimeRole();
    const passwordHash = await hashPassword('phase6-test-password');
    const today = jerusalemToday();

    await asOwner(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פיילוט דאשבורד')`, [tenantId]);
      await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
        userId,
        tenantId,
        phone,
        passwordHash,
      ]);
      await db.query(
        `INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
        [sessionId, userId, tenantId],
      );
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [randomUUID(), tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await db.query(`SELECT seed_task_kinds_for_current_tenant()`);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, is_base_portfolio)
         VALUES ($1, $2, 'לקוח גיוס', 'לקוח גיוס', 'ACTIVE', false),
                ($3, $2, 'לקוח בסיס', 'לקוח בסיס', 'ACTIVE', true),
                ($4, $2, 'לקוח ממוזג', 'לקוח ממוזג', 'ACTIVE', false)`,
        [clientRaise, tenantId, clientBase, clientMerged],
      );
      await db.query(`UPDATE clients SET merged_into_client_id = $1 WHERE id = $2`, [clientRaise, clientMerged]);

      const maker = await db.query<{ id: string }>(`SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [tenantId]);
      const product = await db.query<{ id: string }>(
        `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון' LIMIT 1`,
        [tenantId],
      );
      const kind = await db.query<{ id: string }>(`SELECT id FROM task_kinds WHERE tenant_id = $1 LIMIT 1`, [tenantId]);
      const makerId = maker.rows[0]?.id;
      const productId = product.rows[0]?.id;
      const kindId = kind.rows[0]?.id;
      if (!makerId || !productId || !kindId) throw new Error('FIXTURE_CATALOG');

      async function insertDeal(input: {
        id: string;
        clientId: string;
        absorbedOn: string;
        actual: string;
        countsAsRaise: boolean;
        recognizedScope: string;
        recognizedMonthly: string;
        snapshot: unknown;
      }) {
        await db.query(
          `INSERT INTO deals (
             id, tenant_id, client_id, manufacturer_id, product_type, deal_date, absorbed_on,
             expected_amount, actual_amount, recognized_net_scope, recognized_net_monthly_ongoing,
             enters_aum, deal_status, reconciliation_status, calculation_snapshot
           ) VALUES (
             $1, $2, $3, $4, 'SAVINGS', $5::date, $5::date,
             $6, $6, $7, $8,
             true, 'ABSORBED', 'MATCHED', $9::jsonb
           )`,
          [
            input.id,
            tenantId,
            input.clientId,
            makerId,
            input.absorbedOn,
            input.actual,
            input.recognizedScope,
            input.recognizedMonthly,
            JSON.stringify(input.snapshot),
          ],
        );
      }

      await insertDeal({
        id: dealRaise,
        clientId: clientRaise,
        absorbedOn: '2026-11-02',
        actual: '10000.00',
        countsAsRaise: true,
        recognizedScope: '0.00',
        recognizedMonthly: '0.00',
        snapshot: { countsAsRaise: true, amounts: {} },
      });
      await insertDeal({
        id: dealOngoing,
        clientId: clientRaise,
        absorbedOn: '2026-11-03',
        actual: '2500.50',
        countsAsRaise: true,
        recognizedScope: '0.00',
        recognizedMonthly: '0.00',
        snapshot: { countsAsRaise: true, amounts: { ongoingAnnualGrossAgorot: '240000' } },
      });
      await insertDeal({
        id: dealTransfer,
        clientId: clientRaise,
        absorbedOn: '2026-11-04',
        actual: '8000.00',
        countsAsRaise: false,
        recognizedScope: '0.00',
        recognizedMonthly: '0.00',
        snapshot: { countsAsRaise: false, amounts: {} },
      });
      await insertDeal({
        id: dealBase,
        clientId: clientBase,
        absorbedOn: '2026-11-05',
        actual: '4000.00',
        countsAsRaise: true,
        recognizedScope: '0.00',
        recognizedMonthly: '0.00',
        snapshot: { countsAsRaise: true, amounts: {} },
      });
      await insertDeal({
        id: dealOld,
        clientId: clientRaise,
        absorbedOn: '2025-06-01',
        actual: '999.00',
        countsAsRaise: true,
        recognizedScope: '0.00',
        recognizedMonthly: '0.00',
        snapshot: { countsAsRaise: true, amounts: {} },
      });
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, 'scope', 1400000, 533898), ($1, $3, 'scope', 20000, 10000), ($1, $2, 'trailing', 141600, 120000)`,
        [tenantId, dealRaise, dealTransfer],
      );

      async function insertAsset(id: string, managed: boolean, status: 'active' | 'closed') {
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on, closed_on
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, '2026-01-01', $8)`,
          [id, tenantId, clientRaise, productId, makerId, managed, status, status === 'closed' ? '2026-08-01' : null],
        );
      }
      await insertAsset(managedAsset, true, 'active');
      await insertAsset(externalAsset, false, 'active');
      await insertAsset(closedAsset, true, 'closed');
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot)
         VALUES ($1, $2, '2026-01-01', 100000),
                ($1, $2, '2026-06-01', 250000),
                ($1, $3, '2026-06-01', 999999),
                ($1, $4, '2026-06-01', 500000)`,
        [tenantId, managedAsset, externalAsset, closedAsset],
      );
      await db.query(
        `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on)
         VALUES ($1, $2, $3, 'להתקשר היום', $4::date)`,
        [tenantId, clientRaise, kindId, today],
      );
    });

    const counted = await withQueryCount(() => dashboard(tenantId, 2026, 11, 'month'));
    expect(counted.queries).toBeLessThanOrEqual(8);
    const view = counted.result;
    expect(view.board.kpis.filter((item) => item.tier === 'primary')).toHaveLength(5);
    expect(view.board.charts.income).toHaveLength(12);
    expect(view.board.charts.gathering).toHaveLength(12);
    const card = (id: DashboardCard['id']) => {
      const found = view.cards.find((item) => item.id === id);
      if (!found) throw new Error(id);
      return found;
    };

    expect(card('aum').value).toBe(2500);
    expect(card('clients').value).toBe(2);
    expect(view.clientCount).toBe(2);
    expect(card('raisesMonth').value).toBe(12500.5);
    expect(card('raisesYear').value).toBe(12500.5);
    expect(card('netRaise').value).toBe(12500.5);
    expect(card('netRaise').note).toContain('אין משיכות');
    expect(card('scopeIncome').value).toBe(5438.98);
    expect(card('annualForecast').href).toBe('/forecast?year=2026');
    expect(card('annualForecast').value).toBeGreaterThan(0);
    expect(card('tasksToday').value).toBe(2);
    expect(card('raisesMonth').href).toBe('/deals?month=2026-11');
    expect(card('raisesYear').href).toBe('/deals?year=2026');
    expect(card('tasksToday').href).toBe('/tasks?due=today');
    expect(card('clients').href).toBe('/clients');
    expect(card('aum').href).toBe('/clients');
    for (const item of view.cards) {
      expect(item.explanation).not.toMatch(/tenant_id|commission_lines|financial_events|calculation_snapshot|merged_into|counts_as_raise/);
      expect(item.explanation.length).toBeGreaterThan(10);
    }

    const empty = await dashboard(tenantId, 2026, 1, 'month');
    const emptyCard = (id: DashboardCard['id']) => empty.cards.find((item) => item.id === id)?.value;
    expect(emptyCard('raisesMonth')).toBe(0);
    expect(emptyCard('raisesYear')).toBe(12500.5);
    expect(emptyCard('netRaise')).toBe(0);
    expect(emptyCard('scopeIncome')).toBe(0);
    expect(emptyCard('annualForecast')).toBe(card('annualForecast').value);
    expect(emptyCard('clients')).toBe(2);
    expect(emptyCard('aum')).toBe(2500);

    const cookie = `sl_session=${sessionId}`;
    const november = await request(app).get('/api/deals?month=2026-11').set('Cookie', cookie);
    expect(november.status).toBe(200);
    const novemberIds = (november.body.deals as Array<{ id: string }>).map((deal) => deal.id).sort();
    expect(novemberIds).toEqual([dealRaise, dealOngoing, dealTransfer, dealBase].sort());
    const january = await request(app).get('/api/deals?month=2026-01').set('Cookie', cookie);
    expect(january.status).toBe(200);
    expect(january.body.deals).toEqual([]);
    const year = await request(app).get('/api/deals?year=2026').set('Cookie', cookie);
    expect(year.body.deals.map((deal: { id: string }) => deal.id).sort()).toEqual(novemberIds);

    await asOwner(tenantId, async (db) => {
      await db.query(
        `INSERT INTO financial_events (tenant_id, deal_id, event_type, event_date, amount)
         VALUES ($1, $2, 'WITHDRAWAL', '2026-11-10', 1000.00)`,
        [tenantId, dealRaise],
      );
    });
    const afterWithdrawal = await dashboard(tenantId, 2026, 11, 'month');
    const net = afterWithdrawal.cards.find((item) => item.id === 'netRaise');
    expect(net?.value).toBe(11500.5);
    expect(net?.note).toBeNull();
    expect(net?.explanation).toContain('משיכות');
  }, 30000);

  it('hides tenant A from tenant B when the API connects as shadow_app', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const userA = randomUUID();
    const userB = randomUUID();
    const clientA = randomUUID();
    const phoneA = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const phoneB = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const password = 'runtime-role-password';
    const passwordHash = await hashPassword(password);
    try {
      await applyRuntimeRole();
      const role = await owner.query<{ rolbypassrls: boolean; rolcanlogin: boolean }>(
        `SELECT rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'shadow_app'`,
      );
      expect(role.rows[0]).toEqual({ rolbypassrls: false, rolcanlogin: true });
      await asOwner(tenantA, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'דייר א')`, [tenantA]);
        await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
          userA,
          tenantA,
          phoneA,
          passwordHash,
        ]);
        await db.query(
          `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
           VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
          [randomUUID(), tenantA],
        );
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'יצרן א', 'INSURANCE')`,
          [randomUUID(), tenantA],
        );
        await db.query(`SELECT seed_settings_for_current_tenant()`);
        await db.query(`SELECT seed_task_kinds_for_current_tenant()`);
        await db.query(`INSERT INTO products (tenant_id, name_he, active, sort_order) VALUES ($1, 'מוצר סודי א', true, 99)`, [tenantA]);
        await db.query(
          `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח סודי א', 'לקוח סודי א', 'ACTIVE')`,
          [clientA, tenantA],
        );
        const maker = await db.query<{ id: string }>(`SELECT id FROM manufacturers WHERE tenant_id = $1 LIMIT 1`, [tenantA]);
        const product = await db.query<{ id: string }>(`SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'מוצר סודי א'`, [
          tenantA,
        ]);
        const kind = await db.query<{ id: string }>(`SELECT id FROM task_kinds WHERE tenant_id = $1 LIMIT 1`, [tenantA]);
        const dealId = randomUUID();
        const assetId = randomUUID();
        await db.query(
          `INSERT INTO deals (
             id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
             deal_status, reconciliation_status
           ) VALUES ($1, $2, $3, $4, 'SAVINGS', '2026-11-01', 10, 'SUBMITTED', 'PENDING_INTAKE')`,
          [dealId, tenantA, clientA, maker.rows[0]!.id],
        );
        await db.query(
          `INSERT INTO client_assets (
             id, tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on
           ) VALUES ($1, $2, $3, $4, $5, true, '2026-01-01')`,
          [assetId, tenantA, clientA, product.rows[0]!.id, maker.rows[0]!.id],
        );
        await db.query(
          `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on)
           VALUES ($1, $2, $3, 'משימה סודית', CURRENT_DATE)`,
          [tenantA, clientA, kind.rows[0]!.id],
        );
      });
      await asOwner(tenantB, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'דייר ב')`, [tenantB]);
        await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
          userB,
          tenantB,
          phoneB,
          passwordHash,
        ]);
      });

      const appUrl = process.env.TEST_APP_DATABASE_URL?.trim();
      if (!appUrl) throw new Error('TEST_APP_DATABASE_URL is required');
      process.env.APP_DATABASE_URL = appUrl;
      process.env.DATABASE_URL = appUrl;
      await closePool();
      const runtimeApp = createApp();

      const loginA = await request(runtimeApp).post('/api/auth/login').send({ phone: phoneA, password });
      expect(loginA.status).toBe(200);
      const cookieA = String(loginA.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
      expect(cookieA).toContain('sl_session=');
      const clientsA = await request(runtimeApp).get('/api/clients').set('Cookie', cookieA);
      const dealsA = await request(runtimeApp).get('/api/deals').set('Cookie', cookieA);
      const assetsA = await request(runtimeApp).get(`/api/clients/${clientA}/assets`).set('Cookie', cookieA);
      const tasksA = await request(runtimeApp).get('/api/tasks?due=today').set('Cookie', cookieA);
      const settingsA = await request(runtimeApp).get('/api/settings/products').set('Cookie', cookieA);
      expect(clientsA.body.clients.map((client: { fullName: string }) => client.fullName)).toContain('לקוח סודי א');
      expect(dealsA.body.deals.length).toBeGreaterThan(0);
      expect(assetsA.status).toBe(200);
      expect(assetsA.body.assets.length).toBeGreaterThan(0);
      expect(tasksA.body.tasks.map((task: { title: string }) => task.title)).toContain('משימה סודית');
      expect(settingsA.body.products.map((product: { nameHe: string }) => product.nameHe)).toContain('מוצר סודי א');

      const loginB = await request(runtimeApp).post('/api/auth/login').send({ phone: phoneB, password });
      expect(loginB.status).toBe(200);
      const cookieB = String(loginB.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
      const clientsB = await request(runtimeApp).get('/api/clients').set('Cookie', cookieB);
      const dealsB = await request(runtimeApp).get('/api/deals').set('Cookie', cookieB);
      const assetsB = await request(runtimeApp).get(`/api/clients/${clientA}/assets`).set('Cookie', cookieB);
      const tasksB = await request(runtimeApp).get('/api/tasks?due=today').set('Cookie', cookieB);
      const settingsB = await request(runtimeApp).get('/api/settings/products').set('Cookie', cookieB);
      expect(clientsB.status).toBe(200);
      expect(clientsB.body.clients).toEqual([]);
      expect(dealsB.body.deals).toEqual([]);
      expect(assetsB.status).toBe(404);
      expect(tasksB.body.tasks).toEqual([
        expect.objectContaining({
          clientId: null,
          kindName: 'עדכון תיקים',
          portfolioQuarter: expect.stringMatching(/^\d{4}-Q[1-4]$/),
          title: expect.stringMatching(/^עדכון תיקים/),
        }),
      ]);
      expect(tasksB.body.tasks.map((task: { title: string }) => task.title)).not.toContain('משימה סודית');
      expect(settingsB.body.products.map((product: { nameHe: string }) => product.nameHe)).not.toContain('מוצר סודי א');
      const dashB = await request(runtimeApp).get('/api/dashboard').set('Cookie', cookieB);
      expect(dashB.status).toBe(200);
      expect(JSON.stringify(dashB.body)).not.toContain('דייר א');
      expect(JSON.stringify(dashB.body)).not.toContain('לקוח סודי א');
      const meB = await request(runtimeApp).get('/api/auth/me').set('Cookie', cookieB);
      expect(meB.status).toBe(200);
      expect(meB.body.phone).toBe(phoneB);
      expect(meB.body.phone).not.toBe(phoneA);
    } finally {
      process.env.DATABASE_URL = originalDatabaseUrl;
      await closePool();
      await wipe(tenantA);
      await wipe(tenantB);
    }
  }, 30000);
});
