import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import type { PoolClient } from 'pg';
import { getPool } from './pool.js';

const queryCounter = new AsyncLocalStorage<{ n: number }>();

export async function withQueryCount<T>(fn: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const bucket = { n: 0 };
  const result = await queryCounter.run(bucket, fn);
  return { result, queries: bucket.n };
}

function noteTenantQuery(input: unknown): void {
  const bucket = queryCounter.getStore();
  if (!bucket) return;
  const text =
    typeof input === 'string'
      ? input
      : input && typeof input === 'object' && 'text' in input
        ? String((input as { text: unknown }).text)
        : '';
  const trimmed = text.trim();
  if (/^(BEGIN|COMMIT|ROLLBACK)\b/i.test(trimmed)) return;
  if (/^SELECT\s+set_config\s*\(/i.test(trimmed)) return;
  bucket.n += 1;
}

const { Pool } = pg;

export type Db = PoolClient;

const ownerGlobal = globalThis as typeof globalThis & {
  __shadowLedgerOwnerPool?: pg.Pool | undefined;
};

function ownerConnectionString(): string {
  const connectionString = process.env.MIGRATION_DATABASE_URL?.trim() || process.env.TEST_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('MIGRATION_DATABASE_URL or TEST_DATABASE_URL is required for owner queries');
  }
  return connectionString;
}

export function getOwnerPool(): pg.Pool {
  ownerGlobal.__shadowLedgerOwnerPool ??= new Pool({ connectionString: ownerConnectionString() });
  return ownerGlobal.__shadowLedgerOwnerPool;
}

export async function closeOwnerPool(): Promise<void> {
  const pool = ownerGlobal.__shadowLedgerOwnerPool;
  if (pool) {
    await pool.end();
    ownerGlobal.__shadowLedgerOwnerPool = undefined;
  }
}

export async function withTransaction<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  const native = client.query.bind(client);
  (client as { query: (...args: unknown[]) => Promise<unknown> }).query = (...args: unknown[]) => {
    noteTenantQuery(args[0]);
    return native(...(args as Parameters<PoolClient['query']>)) as unknown as Promise<unknown>;
  };
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection is already unusable. The pool discards it on release.
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function withTenantTransaction<T>(tenantId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  return withTransaction(async (db) => {
    await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    return fn(db);
  });
}

async function withOwnerClient<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await getOwnerPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // The connection is already unusable. The pool discards it on release.
    }
    throw error;
  } finally {
    client.release();
  }
}

// Fixture cleanup only. The app role cannot delete tenant rows; the owner can.
export async function withOwnerTenantTransaction<T>(tenantId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  return withOwnerClient(async (db) => {
    await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    return fn(db);
  });
}

export async function queryRows<T>(db: Db, text: string, params: unknown[] = []): Promise<T[]> {
  const result = await db.query(text, params as never[]);
  return result.rows as T[];
}
