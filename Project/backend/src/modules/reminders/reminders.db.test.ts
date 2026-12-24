import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../app/createApp.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { withOwnerTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { hashPassword } from '../auth/password.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { addIsoDays } from '../tasks/remind.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('task reminders', () => {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const clientId = randomUUID();
  const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const app = createApp();
  const cookie = `sl_session=${sessionId}`;

  beforeAll(async () => {
    if (!databaseUrl) return;
    const passwordHash = await hashPassword('reminders-test-password');
    const today = jerusalemToday();
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פיילוט תזכורות')`, [tenantId]);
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
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await db.query(`SELECT seed_task_kinds_for_current_tenant()`);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, birth_date, next_action_text, next_action_date)
         VALUES ($1, $2, 'לקוח תזכורת', 'לקוח תזכורת', 'ACTIVE', $3::date, 'לחזור עם מסמכים', $4::date)`,
        [clientId, tenantId, `${Number(today.slice(0, 4)) - 40}-${today.slice(5)}`, today],
      );
    });
  }, 30000);

  afterAll(async () => {
    if (!databaseUrl) return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
  });

  it('creates a dated task, lists it in the bell, and hides a dismissed reminder', async () => {
    const today = jerusalemToday();
    const kinds = await request(app).get('/api/settings/task-kinds').set('Cookie', cookie);
    const call = (kinds.body.taskKinds as Array<{ id: string; nameHe: string }>).find((kind) => kind.nameHe === 'שיחה');
    expect(call).toBeTruthy();

    const created = await request(app)
      .post('/api/tasks')
      .set('Cookie', cookie)
      .send({
        clientId,
        taskKindId: call!.id,
        title: 'שיחת תזכורת',
        dueOn: addIsoDays(today, 2),
        remindLead: '3',
      });
    expect(created.status).toBe(201);
    expect(created.body.task.remindOn).toBe(addIsoDays(today, -1));
    expect(created.body.task.dueOn).toBe(addIsoDays(today, 2));

    const office = await request(app)
      .post('/api/tasks')
      .set('Cookie', cookie)
      .send({ taskKindId: call!.id, title: 'משימת משרד', dueOn: today, remindLead: 'due' });
    expect(office.status).toBe(201);
    expect(office.body.task.clientId).toBeNull();

    const listed = await request(app).get('/api/reminders').set('Cookie', cookie);
    expect(listed.status).toBe(200);
    const reminders = listed.body.reminders as Array<{ id: string; kind: string; title: string; occursOn: string }>;
    expect(reminders.some((item) => item.kind === 'task' && item.id === created.body.task.id)).toBe(true);
    expect(reminders.some((item) => item.kind === 'task' && item.title === 'משימת משרד')).toBe(true);
    expect(reminders.some((item) => item.kind === 'birthday' && item.id === clientId)).toBe(true);
    expect(reminders.some((item) => item.kind === 'action' && item.id === clientId)).toBe(true);

    const taskReminder = reminders.find((item) => item.kind === 'task' && item.id === created.body.task.id);
    expect(taskReminder).toBeTruthy();
    const dismissed = await request(app)
      .post('/api/reminders/dismiss')
      .set('Cookie', cookie)
      .send({ kind: 'task', entityId: taskReminder!.id, occursOn: taskReminder!.occursOn });
    expect(dismissed.status).toBe(200);

    const after = await request(app).get('/api/reminders').set('Cookie', cookie);
    expect((after.body.reminders as Array<{ id: string; kind: string }>).some((item) => item.kind === 'task' && item.id === created.body.task.id)).toBe(
      false,
    );
  }, 30000);
});
