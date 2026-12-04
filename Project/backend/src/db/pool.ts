import pg from 'pg';
import { isRoleName, runtimeDatabaseSelection } from './runtimeDatabase.js';

const { Pool, types } = pg;

types.setTypeParser(1082, (value) => value);
types.setTypeParser(1700, (value) => value);

const globalForPool = globalThis as typeof globalThis & {
  __shadowLedgerPgPool?: pg.Pool | undefined;
};

export function getPool(): pg.Pool {
  const { connectionString } = runtimeDatabaseSelection();

  globalForPool.__shadowLedgerPgPool ??= new Pool({
    connectionString,
    // Each warm Vercel isolate keeps this pool. A small cap avoids opening the
    // default 10 connections on every instance. Local `npm run dev` is unchanged.
    ...(process.env.VERCEL === '1' ? { max: 1 } : {}),
  });

  return globalForPool.__shadowLedgerPgPool;
}

export async function currentDatabaseRole(): Promise<string> {
  const result = await getPool().query<{ role: string }>('SELECT current_user AS role');
  const role = result.rows[0]?.role;
  if (!isRoleName(role)) throw new Error('Database role is unavailable');
  return role;
}

export async function logRuntimeDatabase(): Promise<void> {
  let variable: ReturnType<typeof runtimeDatabaseSelection>['variable'];
  try {
    variable = runtimeDatabaseSelection().variable;
  } catch {
    console.log('Database connection variable: unset');
    return;
  }
  console.log(`Database connection variable: ${variable}`);
  try {
    console.log(`Database role: ${await currentDatabaseRole()}`);
  } catch {
    console.error('Database role lookup failed');
  }
}

export async function closePool(): Promise<void> {
  const pool = globalForPool.__shadowLedgerPgPool;
  if (pool) {
    await pool.end();
    globalForPool.__shadowLedgerPgPool = undefined;
  }
}
