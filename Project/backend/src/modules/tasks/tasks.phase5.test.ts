import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../app/createApp.js';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { getOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { hashPassword } from '../auth/password.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { priceDeal } from '../deals/deals.pricing.js';
import { currentAgreement } from '../agreements/agreements.service.js';
import { getVersion, listVersions } from '../settings/settings.service.js';
import { listDue } from './tasks.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const migrationPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/005_tasks.sql');

function trackPgOverlap() {
  const proto = pg.Client.prototype as unknown as {
    query: (this: { _queryQueue?: unknown[]; pipeline?: boolean }, ...args: unknown[]) => unknown;
  };
  const original = proto.query;
  let overlaps = 0;
  proto.query = function query(this: { _queryQueue?: unknown[]; pipeline?: boolean }, ...args: unknown[]) {
    if (Array.isArray(this._queryQueue) && this._queryQueue.length > 0 && !this.pipeline) {
      overlaps += 1;
    }
    return original.apply(this, args);
  };
  return {
    overlaps: () => overlaps,
    restore() {
      proto.query = original;
    },
  };
}

async function applyTasksMigration(): Promise<void> {
  const sql = await readFile(migrationPath, 'utf8');
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await getOwnerPool().query(sql);
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if ((!message.includes('deadlock') && !message.includes('tuple concurrently updated')) || attempt === 7) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
}

describe.skipIf(!databaseUrl)('phase 5 tasks', () => {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const clientId = randomUUID();
  const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const app = createApp();
  const cookie = `sl_session=${sessionId}`;
  const warnings: string[] = [];

  function onWarning(warning: Error) {
    warnings.push(warning.message);
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await applyTasksMigration();
    const passwordHash = await hashPassword('phase5-test-password');
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פיילוט משימות')`, [tenantId]);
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
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח משימות', 'לקוח משימות', 'ACTIVE')`,
        [clientId, tenantId],
      );
    });
  }, 30000);

  afterAll(async () => {
    process.off('warning', onWarning);
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM tasks WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM task_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM sessions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('does not warn that one client is already executing a query', async () => {
    process.on('warning', onWarning);
    const tracker = trackPgOverlap();
    const before = warnings.length;
    try {
      await dashboard(tenantId, 2026, 7, 'month');
      await currentAgreement(tenantId);
      const versions = await listVersions(tenantId);
      const versionId = versions[0]?.id;
      expect(versionId).toBeTruthy();
      await getVersion(tenantId, versionId!);
      await withTenantTransaction(tenantId, async (db) => {
        const makers = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers LIMIT 1`);
        await priceDeal(db, {
          manufacturerId: makers[0]!.id,
          dealDate: '2026-01-15',
          aumAmount: '1000000',
          productType: 'SAVINGS',
          clientId,
        });
      });
    } finally {
      tracker.restore();
    }

    const emitted = warnings.slice(before).filter((message) => message.includes('already executing a query'));
    expect(emitted).toEqual([]);
    expect(tracker.overlaps()).toBe(0);
  }, 30000);

  it('lists today with overdue, drops future and done work, and follows Jerusalem midnight', async () => {
    const evening = new Date('2026-07-15T20:30:00.000Z');
    const afterMidnight = new Date('2026-07-15T21:30:00.000Z');
    expect(jerusalemToday(evening)).toBe('2026-07-15');
    expect(jerusalemToday(afterMidnight)).toBe('2026-07-16');

    const kinds = await request(app).get('/api/settings/task-kinds').set('Cookie', cookie);
    expect(kinds.status).toBe(200);
    const call = (kinds.body.taskKinds as Array<{ id: string; nameHe: string }>).find((kind) => kind.nameHe === 'שיחה');
    expect(call).toBeTruthy();

    async function add(title: string, dueOn: string) {
      const response = await request(app)
        .post(`/api/clients/${clientId}/tasks`)
        .set('Cookie', cookie)
        .send({ taskKindId: call!.id, title, dueOn });
      expect(response.status).toBe(201);
      return response.body.task.id as string;
    }

    const dueToday = await add('שיחה להיום', '2026-07-15');
    const dueNext = await add('שיחה למחר', '2026-07-16');
    const dueLater = await add('שיחה עתידית', '2026-07-17');
    const doneId = await add('שיחה שנסגרה', '2026-07-14');
    const closed = await request(app)
      .patch(`/api/clients/${clientId}/tasks/${doneId}`)
      .set('Cookie', cookie)
      .send({ done: true });
    expect(closed.status).toBe(200);

    const eveningList = await listDue(tenantId, 'today', evening);
    const withoutPortfolio = (tasks: Array<{ id: string; portfolioQuarter: string | null }>) =>
      tasks.filter((task) => task.portfolioQuarter == null).map((task) => task.id).sort();
    const portfolio = (tasks: Array<{ portfolioQuarter: string | null; title: string; kindName: string; dueOn: string }>) =>
      tasks.filter((task) => task.portfolioQuarter != null);
    expect(withoutPortfolio(eveningList.tasks)).toEqual([dueToday].sort());
    expect(portfolio(eveningList.tasks)).toEqual([
      expect.objectContaining({ portfolioQuarter: '2026-Q3', title: 'עדכון תיקים – רבעון 3/2026', kindName: 'עדכון תיקים' }),
    ]);
    expect(eveningList.tasks.some((task) => task.id === dueNext || task.id === dueLater || task.id === doneId)).toBe(false);

    const morningList = await listDue(tenantId, 'today', afterMidnight);
    expect(withoutPortfolio(morningList.tasks)).toEqual([dueToday, dueNext].sort());
    expect(portfolio(morningList.tasks).map((task) => task.portfolioQuarter)).toEqual(['2026-Q3']);
    expect(morningList.tasks.find((task) => task.id === dueToday)?.overdue).toBe(true);
    expect(morningList.tasks.some((task) => task.id === dueLater || task.id === doneId)).toBe(false);

    const overdue = await listDue(tenantId, 'overdue', afterMidnight);
    expect(withoutPortfolio(overdue.tasks)).toEqual([dueToday]);
    expect(portfolio(overdue.tasks).map((task) => task.portfolioQuarter)).toEqual(['2026-Q3']);
    const upcoming = await listDue(tenantId, 'upcoming', afterMidnight);
    expect(withoutPortfolio(upcoming.tasks)).toEqual([dueLater]);
    expect(portfolio(upcoming.tasks).every((task) => task.dueOn > '2026-07-16')).toBe(true);

    const today = jerusalemToday();
    const [year, month, day] = today.split('-').map(Number);
    const shift = (days: number) => new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10);
    const overdueId = await add('שיחה באיחור', shift(-1));
    const currentId = await add('שיחה של היום', today);
    const futureId = await add('שיחה רחוקה', shift(30));
    const live = await request(app).get('/api/tasks?due=today').set('Cookie', cookie);
    expect(live.status).toBe(200);
    const liveIds = (live.body.tasks as Array<{ id: string; doneAt: string | null }>).map((task) => task.id);
    expect(liveIds).toContain(overdueId);
    expect(liveIds).toContain(currentId);
    expect(liveIds).not.toContain(futureId);
    expect(liveIds).not.toContain(doneId);
    expect((live.body.tasks as Array<{ doneAt: string | null }>).every((task) => task.doneAt == null)).toBe(true);
  }, 30000);

  it('sets last contact to today and next contact to the earliest open due date, including reopen', async () => {
    const kinds = await request(app).get('/api/settings/task-kinds').set('Cookie', cookie);
    const meeting = (kinds.body.taskKinds as Array<{ id: string; nameHe: string }>).find((kind) => kind.nameHe === 'פגישה');
    expect(meeting).toBeTruthy();
    const today = jerusalemToday();
    const [year, month, day] = today.split('-').map(Number);
    const tomorrow = new Date(Date.UTC(year!, month! - 1, day! + 1)).toISOString().slice(0, 10);
    const contactClient = randomUUID();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח קשר', 'לקוח קשר', 'ACTIVE')`,
        [contactClient, tenantId],
      );
    });

    const first = await request(app)
      .post(`/api/clients/${contactClient}/tasks`)
      .set('Cookie', cookie)
      .send({ taskKindId: meeting!.id, title: 'פגישת היכרות', dueOn: today });
    const second = await request(app)
      .post(`/api/clients/${contactClient}/tasks`)
      .set('Cookie', cookie)
      .send({ taskKindId: meeting!.id, title: 'פגישת המשך', dueOn: tomorrow });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const completed = await request(app)
      .patch(`/api/clients/${contactClient}/tasks/${first.body.task.id}`)
      .set('Cookie', cookie)
      .send({ done: true });
    expect(completed.status).toBe(200);
    expect(completed.body.lastContactOn).toBe(today);
    expect(completed.body.nextContactOn).toBe(tomorrow);
    expect(completed.body.task.doneAt).toBeTruthy();

    const hidden = await request(app).get(`/api/clients/${contactClient}/tasks`).set('Cookie', cookie);
    expect((hidden.body.tasks as Array<{ id: string }>).some((task) => task.id === first.body.task.id)).toBe(false);

    const reopened = await request(app)
      .patch(`/api/clients/${contactClient}/tasks/${first.body.task.id}`)
      .set('Cookie', cookie)
      .send({ done: false });
    expect(reopened.status).toBe(200);
    expect(reopened.body.task.doneAt).toBeNull();
    expect(reopened.body.lastContactOn).toBe(today);
    expect(reopened.body.nextContactOn).toBe(today);

    const renamed = await request(app)
      .patch('/api/settings/task-kinds/' + meeting!.id)
      .set('Cookie', cookie)
      .send({ nameHe: 'פגישה' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.taskKind.nameHe).toBe('פגישה');
  }, 30000);

  it('hides another tenant tasks and task kinds', async () => {
    const pool = getPool();
    await ensureRlsTester(pool);
    const other = randomUUID();
    const hidden = await withTenantTransaction(other, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const tasks = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM tasks`);
      const kinds = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM task_kinds`);
      return { tasks: tasks[0]?.count ?? 0, kinds: kinds[0]?.count ?? 0 };
    });
    expect(hidden).toEqual({ tasks: 0, kinds: 0 });
  }, 30000);

  it('applies the tasks migration twice without duplicating seeded kinds', async () => {
    await applyTasksMigration();
    await applyTasksMigration();
    const rows = await withTenantTransaction(tenantId, async (db) => {
      const columns = await queryRows<{ column_name: string }>(
        db,
        `SELECT column_name FROM information_schema.columns
         WHERE table_name = 'clients' AND column_name IN ('last_contact_on', 'next_contact_on')`,
      );
      const kinds = await queryRows<{ name_he: string; key: string }>(
        db,
        `SELECT name_he, key FROM task_kinds WHERE tenant_id = $1 ORDER BY sort`,
        [tenantId],
      );
      const forced = await queryRows<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        db,
        `SELECT relname, relrowsecurity, relforcerowsecurity
         FROM pg_class
         WHERE relname IN ('tasks', 'task_kinds')`,
      );
      return { columns: columns.map((column) => column.column_name).sort(), kinds, forced };
    });
    expect(rows.columns).toEqual(['last_contact_on', 'next_contact_on']);
    expect(rows.kinds.map((kind) => kind.name_he)).toEqual(['שיחה', 'פגישה', 'מעקב', 'שימור', 'עדכון תיקים']);
    expect(rows.kinds.map((kind) => kind.key)).toEqual(['call', 'meeting', 'follow_up', 'retention', 'portfolio']);
    expect(rows.forced).toHaveLength(2);
    expect(rows.forced.every((table) => table.relrowsecurity && table.relforcerowsecurity)).toBe(true);
  }, 30000);
});
