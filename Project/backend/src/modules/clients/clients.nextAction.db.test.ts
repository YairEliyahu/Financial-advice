import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('client next action migration', () => {
  it('runs twice without error and keeps the columns', async () => {
    const sql = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/029_client_next_action.sql'),
      'utf8',
    );
    const pool = new pg.Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 2000 });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(sql);
      const columns = await client.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'clients'
           AND column_name IN ('next_action_text', 'next_action_date')
         ORDER BY column_name`,
      );
      expect(columns.rows.map((row) => row.column_name)).toEqual(['next_action_date', 'next_action_text']);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
      await pool.end();
    }
  }, 30000);
});
