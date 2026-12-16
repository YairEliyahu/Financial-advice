import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { clientActivity, getClient, recordContact } from './clients.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('logged contact', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const clientId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM client_activity WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('keeps the contact kind in an idempotent migration with forced RLS', async () => {
    const sql = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/030_client_contact_activity.sql'),
      'utf8',
    );
    const pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2000 });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(sql);
      const check = await client.query<{ def: string; rls: boolean; forced: boolean }>(
        `SELECT pg_get_constraintdef(con.oid) AS def, relation.relrowsecurity AS rls, relation.relforcerowsecurity AS forced
         FROM pg_constraint con
         JOIN pg_class relation ON relation.oid = con.conrelid
         WHERE con.conname = 'client_activity_kind_check'`,
      );
      expect(check.rows[0]?.def).toContain('contact');
      expect(check.rows[0]?.def).toContain('left');
      expect(check.rows[0]?.rls).toBe(true);
      expect(check.rows[0]?.forced).toBe(true);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
      await pool.end();
    }
  });

  it('writes a past contact onto the timeline without touching the task-owned next date', async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת קשר')`, [tenantId]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, last_contact_on, next_contact_on)
         VALUES ($1, $2, 'לקוח קשר', 'לקוח קשר', 'ACTIVE', '2024-01-01', '2030-01-01')`,
        [clientId, tenantId],
      );
    });

    const saved = await recordContact(tenantId, clientId, { happenedOn: '2024-06-01', note: 'שיחה קצרה' });
    expect(saved.latestActivityOn).toBe('2024-06-01');
    expect(saved.lastContactOn).toBe('2024-06-01');
    expect(saved.nextContactOn).toBe('2030-01-01');

    const older = await recordContact(tenantId, clientId, { happenedOn: '2020-02-02', note: null });
    expect(older.latestActivityOn).toBe('2024-06-01');
    expect(older.lastContactOn).toBe('2024-06-01');
    expect(older.nextContactOn).toBe('2030-01-01');

    const events = await clientActivity(tenantId, clientId);
    expect(events.map((event) => event.labelHe).sort()).toEqual(['נרשם קשר', 'נרשם קשר: שיחה קצרה']);

    await expect(recordContact(tenantId, clientId, { happenedOn: '2099-01-01' })).rejects.toThrow(/DATE_IN_FUTURE/);

    await ensureRlsTester();
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_activity`);
      const updated = await db.query(`UPDATE client_activity SET label_he = 'זר' WHERE client_id = $1`, [clientId]);
      return { count: rows[0]?.count ?? 0, updated: updated.rowCount ?? 0 };
    });
    expect(hidden).toEqual({ count: 0, updated: 0 });

    const still = await getClient(tenantId, clientId);
    expect(still.latestActivityOn).toBe('2024-06-01');
    const ownEvents = await clientActivity(tenantId, clientId);
    expect(ownEvents.some((event) => event.labelHe === 'זר')).toBe(false);
  });
});
