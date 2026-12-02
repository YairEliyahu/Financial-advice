import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { installTestDatabaseEnv } from '../db/testDatabase.js';

installTestDatabaseEnv();

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  const migration = await readFile(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../../db/migrations/010_client_archive.sql'),
    'utf8',
  );
  const pool = new pg.Pool({ connectionString: testDatabaseUrl, connectionTimeoutMillis: 2000 });
  try {
    const client = await pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock(842010)');
      const existing = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'archived_at'
         ) AS ok`,
      );
      if (!existing.rows[0]?.ok) await client.query(migration);
      await client.query('SELECT pg_advisory_unlock(842010)');
    } catch (error) {
      await client.query('SELECT pg_advisory_unlock(842010)').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/ECONNREFUSED|ENOTFOUND|timeout|getaddrinfo|the database system is/i.test(message)) {
      throw error;
    }
  } finally {
    await pool.end().catch(() => undefined);
  }
}
