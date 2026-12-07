import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { screenTitleForPath } from '../../../../shared/screenTitle.js';
import { createApp } from '../../app/createApp.js';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { getOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { hashPassword } from '../auth/password.js';
import { createFeedbackSchema } from './feedback.schema.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const migrationPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/009_feedback_notes.sql');

describe('feedback validation', () => {
  it('names the screen from the existing Hebrew title and keeps the query', () => {
    expect(screenTitleForPath('/dashboard?month=1999-01')).toBe('דאשבורד');
    expect(screenTitleForPath('/today')).toBe('היום');
    expect(screenTitleForPath('/deals')).toBe('עסקאות והלימה');
    expect(screenTitleForPath('/clients')).toBe('לקוחות');
    expect(screenTitleForPath('/forecast')).toBe('תחזית שנתית לחשבונית');
    expect(screenTitleForPath('/agreement')).toBe('גרסת הסכם');
    expect(screenTitleForPath('/settings')).toBe('הגדרות');
    expect(screenTitleForPath('/tasks?due=overdue')).toBe('משימות באיחור');
    expect(screenTitleForPath('/tasks?due=upcoming')).toBe('משימות בהמשך');
    expect(screenTitleForPath('/tasks')).toBe('משימות להיום');
  });

  it('accepts a 2000 character note and rejects page data, a long note, and a bad path', () => {
    const ok = createFeedbackSchema.safeParse({
      path: '/clients?page=2',
      body: 'א'.repeat(2000),
      viewport: '390x844',
      kind: 'bug',
    });
    expect(ok.success).toBe(true);

    expect(createFeedbackSchema.safeParse({ path: '/clients', body: 'א'.repeat(2001), viewport: '390x844' }).success).toBe(false);
    expect(createFeedbackSchema.safeParse({ path: '/clients', body: '   ', viewport: '390x844' }).success).toBe(false);
    expect(
      createFeedbackSchema.safeParse({
        path: '/clients',
        body: 'הערה',
        viewport: 'wide',
        kind: 'באג',
      }).success,
    ).toBe(false);
    expect(createFeedbackSchema.safeParse({ path: 'https://example.com/clients', body: 'הערה', viewport: '390x844' }).success).toBe(false);
    expect(
      createFeedbackSchema.safeParse({
        path: '/clients',
        body: 'הערה',
        viewport: '390x844',
        fullName: 'לקוח בדיקה',
      }).success,
    ).toBe(false);
  });
});

async function applyFeedbackMigration(): Promise<void> {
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

describe.skipIf(!databaseUrl)('feedback notes', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const userA = randomUUID();
  const userB = randomUUID();
  const userLimited = randomUUID();
  const sessionA = randomUUID();
  const sessionB = randomUUID();
  const sessionLimited = randomUUID();
  const phoneA = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const phoneB = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const phoneLimited = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const app = createApp();
  const cookieA = `sl_session=${sessionA}`;
  const cookieB = `sl_session=${sessionB}`;
  const cookieLimited = `sl_session=${sessionLimited}`;

  async function wipe(tenantId: string): Promise<void> {
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM feedback_notes WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM sessions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await applyFeedbackMigration();
    const passwordHash = await hashPassword('feedback-test-password');
    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת הערות')`, [tenantA]);
      await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
        userA,
        tenantA,
        phoneA,
        passwordHash,
      ]);
      await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
        userLimited,
        tenantA,
        phoneLimited,
        passwordHash,
      ]);
      await db.query(
        `INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
        [sessionA, userA, tenantA],
      );
      await db.query(
        `INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
        [sessionLimited, userLimited, tenantA],
      );
    });
    await withTenantTransaction(tenantB, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת בידוד הערות')`, [tenantB]);
      await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
        userB,
        tenantB,
        phoneB,
        passwordHash,
      ]);
      await db.query(
        `INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
        [sessionB, userB, tenantB],
      );
    });
  }, 30000);

  afterAll(async () => {
    if (!databaseUrl) return;
    await wipe(tenantA);
    await wipe(tenantB);
    await closePool();
  });

  it('stores the path, Hebrew title, user, and tenant, and filters by status', async () => {
    let noteId = '';
    process.env.APP_VERSION = 'test-commit';
    try {
      const created = await request(app).post('/api/feedback').set('Cookie', cookieA).send({
        path: '/dashboard?month=1999-01',
        body: 'חסר סינון',
        viewport: '1440x900',
        kind: 'bug',
        advisorName: 'לא לשמור',
      });
      expect(created.status).toBe(400);

      const note = await request(app).post('/api/feedback').set('Cookie', cookieA).send({
        path: '/dashboard?month=1999-01',
        body: 'חסר סינון',
        viewport: '1440x900',
        kind: 'bug',
      });
      expect(note.status).toBe(201);
      noteId = note.body.note.id as string;
      expect(note.body.note).toMatchObject({
        tenantId: tenantA,
        userId: userA,
        path: '/dashboard?month=1999-01',
        screenTitle: 'דאשבורד',
        kind: 'bug',
        body: 'חסר סינון',
        viewport: '1440x900',
        appVersion: 'test-commit',
        status: 'open',
        resolvedAt: null,
      });
    } finally {
      delete process.env.APP_VERSION;
    }

    const open = await request(app).get('/api/feedback?status=open').set('Cookie', cookieA);
    expect(open.status).toBe(200);
    expect(open.body.notes.map((row: { body: string }) => row.body)).toContain('חסר סינון');

    const done = await request(app).patch(`/api/feedback/${noteId}`).set('Cookie', cookieA).send({ status: 'done' });
    expect(done.status).toBe(200);
    expect(done.body.note.status).toBe('done');
    expect(done.body.note.resolvedAt).toEqual(expect.any(String));

    const stillOpen = await request(app).get('/api/feedback?status=open').set('Cookie', cookieA);
    expect(stillOpen.body.notes.map((row: { id: string }) => row.id)).not.toContain(noteId);
    const closed = await request(app).get('/api/feedback?status=done').set('Cookie', cookieA);
    expect(closed.body.notes.map((row: { id: string }) => row.id)).toContain(noteId);

    const reopened = await request(app).patch(`/api/feedback/${noteId}`).set('Cookie', cookieA).send({ status: 'open' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.note).toMatchObject({ status: 'open', resolvedAt: null });
  }, 30000);

  it('hides notes from another tenant', async () => {
    const pool = getPool();
    await ensureRlsTester(pool);
    const forced = await pool.query<{ enabled: boolean; forced: boolean }>(
      `SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced
       FROM pg_class WHERE oid = 'public.feedback_notes'::regclass`,
    );
    expect(forced.rows[0]).toEqual({ enabled: true, forced: true });

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM feedback_notes`);
      return rows[0]?.count ?? 0;
    });
    expect(hidden).toBe(0);

    const list = await request(app).get('/api/feedback').set('Cookie', cookieB);
    expect(list.status).toBe(200);
    expect(list.body.notes).toEqual([]);

    const foreign = await request(app).get('/api/feedback').set('Cookie', cookieA);
    const id = (foreign.body.notes as Array<{ id: string }>)[0]?.id;
    expect(id).toBeTruthy();
    const patch = await request(app).patch(`/api/feedback/${id}`).set('Cookie', cookieB).send({ status: 'done' });
    expect(patch.status).toBe(404);
  }, 30000);

  it('stops the 21st note in the same hour', async () => {
    for (let index = 0; index < 20; index += 1) {
      const response = await request(app).post('/api/feedback').set('Cookie', cookieLimited).send({
        path: '/today',
        body: `הערה ${index + 1}`,
        viewport: '390x844',
      });
      expect(response.status).toBe(201);
      expect(response.body.note.screenTitle).toBe('היום');
      expect(response.body.note.kind).toBeNull();
    }
    const blocked = await request(app).post('/api/feedback').set('Cookie', cookieLimited).send({
      path: '/today',
      body: 'הערה מעבר למכסה',
      viewport: '390x844',
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: 'אפשר לשלוח עד 20 הערות בשעה' });

    const saved = await withTenantTransaction(tenantA, async (db) => {
      const rows = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM feedback_notes WHERE user_id = $1`,
        [userLimited],
      );
      return rows[0]?.count ?? 0;
    });
    expect(saved).toBe(20);
  }, 30000);
});
