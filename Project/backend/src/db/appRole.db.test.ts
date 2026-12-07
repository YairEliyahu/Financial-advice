import { afterAll, describe, expect, it } from 'vitest';
import { closePool, getPool } from './pool.js';
import { installTestDatabaseEnv } from './testDatabase.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('app database role', () => {
  afterAll(async () => {
    await closePool();
  });

  it('is not a superuser and does not bypass row level security', async () => {
    const rows = await getPool().query<{ role: string; rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT current_user AS role, rolsuper, rolbypassrls
       FROM pg_roles
       WHERE rolname = current_user`,
    );
    const role = rows.rows[0];
    expect(role?.role).toBe('shadow_app');
    expect(role?.rolsuper).toBe(false);
    expect(role?.rolbypassrls).toBe(false);
  });
});
