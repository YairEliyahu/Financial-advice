import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { installTestDatabaseEnv } from '../db/testDatabase.js';

installTestDatabaseEnv();

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../db/migrations');
  const archiveSql = await readFile(path.join(migrationsDir, '010_client_archive.sql'), 'utf8');
  const expectedSql = await readFile(path.join(migrationsDir, '011_expected_deals.sql'), 'utf8');
  const targetsSql = await readFile(path.join(migrationsDir, '012_monthly_targets.sql'), 'utf8');
  const birthDateSql = await readFile(path.join(migrationsDir, '013_client_birth_date.sql'), 'utf8');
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
      if (!existing.rows[0]?.ok) await client.query(archiveSql);
      const pipeline = await client.query<{ expected: boolean; targets: boolean }>(
        `SELECT to_regclass('public.expected_deals') IS NOT NULL AS expected,
                to_regclass('public.monthly_targets') IS NOT NULL AS targets`,
      );
      if (!pipeline.rows[0]?.expected) await client.query(expectedSql);
      if (!pipeline.rows[0]?.targets) await client.query(targetsSql);
      const birthDate = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'birth_date'
         ) AS ok`,
      );
      if (!birthDate.rows[0]?.ok) await client.query(birthDateSql);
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
