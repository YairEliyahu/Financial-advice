import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import type { Db } from '../../db/transaction.js';
import { hashPassword } from './password.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('login under forced row level security', () => {
  const owner = new pg.Pool({
    connectionString: databaseUrl ?? 'postgresql://refused:refused@127.0.0.1:9/refused',
    max: 2,
  });
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const userA = randomUUID();
  const userB = randomUUID();
  const clientA = randomUUID();
  const clientB = randomUUID();
  const suffix = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const phoneA = `05${suffix}`;
  const phoneB = `05${String((Number(suffix) + 1) % 1e8).padStart(8, '0')}`;
  const password = 'runtime-role-password';
  const markerA = `marker-a-${tenantA.slice(0, 8)}`;
  const markerB = `marker-b-${tenantB.slice(0, 8)}`;

  async function asOwner(tenantId: string, fn: (db: Db) => Promise<void>): Promise<void> {
    const db = await owner.connect();
    try {
      await db.query('BEGIN');
      await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      await fn(db);
      await db.query('COMMIT');
    } catch (error) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      db.release();
    }
  }

  async function wipe(tenantId: string): Promise<void> {
    await asOwner(tenantId, async (db) => {
      await db.query(`DELETE FROM sessions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
  }

  afterAll(async () => {
    process.env.DATABASE_URL = originalDatabaseUrl;
    await closePool();
    await wipe(tenantA);
    await wipe(tenantB);
    await owner.end();
  });

  it('logs in as shadow_app, rejects a wrong password, and hides the other tenant', async () => {
    const migration = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/006_runtime_role.sql'),
      'utf8',
    );
    const authMigration = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/014_auth_definer.sql'),
      'utf8',
    );
    const rolePassword = randomBytes(18).toString('hex');
    const passwordHash = await hashPassword(password);
    const lock = await owner.connect();
    try {
      await lock.query('SELECT pg_advisory_lock(842111)');
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          await lock.query(migration);
          await lock.query(authMigration);
          break;
        } catch (error) {
          const message = error instanceof Error ? error.message : '';
          if (!message.includes('tuple concurrently updated') || attempt === 5) throw error;
          await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
        }
      }
      const role = await owner.query<{ rolbypassrls: boolean; rolcanlogin: boolean }>(
        `SELECT rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'shadow_app'`,
      );
      expect(role.rows[0]).toEqual({ rolbypassrls: false, rolcanlogin: true });
      const forced = await owner.query<{ forced: boolean }>(
        `SELECT relforcerowsecurity AS forced FROM pg_class WHERE oid = 'public.users'::regclass`,
      );
      expect(forced.rows[0]?.forced).toBe(true);
      const altered = await owner.query<{ sql: string }>(
        `SELECT format('ALTER ROLE shadow_app WITH LOGIN PASSWORD %L', $1::text) AS sql`,
        [rolePassword],
      );
      await owner.query(altered.rows[0]!.sql);
      await owner.query(`GRANT shadow_app TO CURRENT_USER`);

      await asOwner(tenantA, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'tenant-a')`, [tenantA]);
        await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
          userA,
          tenantA,
          phoneA,
          passwordHash,
        ]);
        await db.query(
          `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, needs_review)
           VALUES ($1, $2, $3, $3, 'ACTIVE', false)`,
          [clientA, tenantA, markerA],
        );
      });
      await asOwner(tenantB, async (db) => {
        await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'tenant-b')`, [tenantB]);
        await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
          userB,
          tenantB,
          phoneB,
          passwordHash,
        ]);
        await db.query(
          `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, needs_review)
           VALUES ($1, $2, $3, $3, 'ACTIVE', false)`,
          [clientB, tenantB, markerB],
        );
      });

      const hidden = await owner.connect();
      try {
        await hidden.query('BEGIN');
        await hidden.query('SET LOCAL ROLE shadow_app');
        const before = await hidden.query<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE phone = $1`, [phoneA]);
        expect(before.rows[0]?.n).toBe(0);
        await hidden.query(`SELECT set_config('app.login_phone', $1, true)`, [phoneA]);
        const after = await hidden.query<{ n: number; tenant_id: string }>(
          `SELECT count(*)::int AS n, min(tenant_id::text) AS tenant_id FROM users WHERE phone = $1`,
          [phoneA],
        );
        const other = await hidden.query<{ n: number }>(`SELECT count(*)::int AS n FROM users WHERE phone = $1`, [phoneB]);
        expect(after.rows[0]?.n).toBe(1);
        expect(after.rows[0]?.tenant_id).toBe(tenantA);
        expect(other.rows[0]?.n).toBe(0);
        await hidden.query('ROLLBACK');
      } finally {
        hidden.release();
      }

      const runtime = new URL(databaseUrl!);
      runtime.username = 'shadow_app';
      runtime.password = rolePassword;
      process.env.DATABASE_URL = runtime.toString();
      await closePool();
      const app = createApp();

      const wrong = await request(app).post('/api/auth/login').send({ phone: phoneA, password: 'wrong-password' });
      expect(wrong.status).toBe(401);
      expect(wrong.headers['set-cookie']).toBeUndefined();

      const national = phoneA.slice(1);
      let sessionCookie = '';
      for (const phone of [phoneA, `+972${national}`, national]) {
        const login = await request(app).post('/api/auth/login').send({ phone, password });
        expect(login.status).toBe(200);
        expect(login.body.phone).toBe(phoneA);
        const cookie = String(login.headers['set-cookie']?.[0] ?? '').split(';')[0] ?? '';
        sessionCookie = cookie;
        const me = await request(app).get('/api/auth/me').set('Cookie', cookie);
        expect(me.status).toBe(200);
        expect(me.body.userId).toBe(userA);
        expect(me.body.phone).toBe(phoneA);
        const clients = await request(app).get('/api/clients').set('Cookie', cookie);
        expect(clients.status).toBe(200);
        const names = (clients.body.clients as Array<{ fullName: string }>).map((client) => client.fullName);
        expect(names).toContain(markerA);
        expect(names).not.toContain(markerB);
      }

      const runtimePool = new pg.Pool({ connectionString: runtime.toString(), max: 1 });
      try {
        const loginRow = await runtimePool.query<{ id: string; tenant_id: string; active: boolean }>(
          `SELECT id, tenant_id, active FROM app_login_user($1)`,
          [phoneA],
        );
        expect(loginRow.rows).toEqual([{ id: userA, tenant_id: tenantA, active: true }]);
        const sessionId = sessionCookie.split('=')[1] ?? '';
        const sessionRow = await runtimePool.query<{ user_id: string; tenant_id: string }>(
          `SELECT user_id, tenant_id FROM app_session_lookup($1::uuid)`,
          [sessionId],
        );
        expect(sessionRow.rows).toEqual([{ user_id: userA, tenant_id: tenantA }]);

        const bare = await runtimePool.connect();
        try {
          const users = await bare.query<{ n: number }>(`SELECT count(*)::int AS n FROM users`);
          const clients = await bare.query<{ n: number }>(`SELECT count(*)::int AS n FROM clients`);
          expect(users.rows[0]?.n).toBe(0);
          expect(clients.rows[0]?.n).toBe(0);
          await bare.query(`SELECT set_config('app.tenant_id', $1, false)`, [tenantB]);
          const cross = await bare.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM clients WHERE full_name = $1`,
            [markerA],
          );
          const own = await bare.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM clients WHERE full_name = $1`,
            [markerB],
          );
          expect(cross.rows[0]?.n).toBe(0);
          expect(own.rows[0]?.n).toBe(1);
        } finally {
          bare.release();
        }
      } finally {
        await runtimePool.end();
      }
    } finally {
      process.env.DATABASE_URL = originalDatabaseUrl;
      await closePool();
      await lock.query('SELECT pg_advisory_unlock(842111)').catch(() => undefined);
      lock.release();
    }
  }, 30000);
});