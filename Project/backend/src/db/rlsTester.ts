import { getOwnerPool } from './transaction.js';

function isConcurrentUpdate(error: unknown): boolean {
  return error instanceof Error && error.message.includes('tuple concurrently updated');
}

export async function ensureRlsTester(): Promise<void> {
  const pool = getOwnerPool();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(842110)');
      await client.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shadow_rls_tester') THEN
            CREATE ROLE shadow_rls_tester NOLOGIN NOBYPASSRLS;
          END IF;
        END $$
      `);
      await client.query(`GRANT USAGE ON SCHEMA public TO shadow_rls_tester`);
      await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO shadow_rls_tester`);
      await client.query(`GRANT shadow_rls_tester TO CURRENT_USER`);
      await client.query(`GRANT shadow_rls_tester TO shadow_app`);
      await client.query('COMMIT');
      return;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (!isConcurrentUpdate(error) || attempt === 4) {
        throw error;
      }
    } finally {
      client.release();
    }
  }
}
