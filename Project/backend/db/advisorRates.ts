import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import type { Db } from '../src/db/transaction.js';
import { PILOT_TENANT_ID, applyAdvisorRates, type AdvisorRateReport } from '../src/modules/settings/advisorRates.js';

class DryRun extends Error {}

export function confirmTenantFromArgv(argv: string[]): string | undefined {
  const prefix = '--confirm-tenant=';
  const matches = argv.filter((arg) => arg.startsWith(prefix));
  if (matches.length > 1) {
    throw new Error('Refusing to seed rates: --confirm-tenant must equal the pilot tenant.');
  }
  if (matches.length === 0) return undefined;
  return matches[0]!.slice(prefix.length);
}

// Production is opt-in. Any other database, including Neon, stays refused
// unless both gates match. The tenant id is never taken from the argument:
// it only has to equal the pilot constant, and the script always writes that one.
export function assertRateSeedTarget(input: {
  databaseName: string;
  seedTarget: string | undefined;
  confirmTenant: string | undefined;
}): void {
  const databaseName = input.databaseName.trim();
  const confirm = input.confirmTenant?.trim();
  if (input.confirmTenant !== undefined && confirm !== PILOT_TENANT_ID) {
    throw new Error('Refusing to seed rates: --confirm-tenant must equal the pilot tenant.');
  }
  if (databaseName === 'shadow_test') return;
  if (input.seedTarget?.trim() === 'production' && confirm === PILOT_TENANT_ID) return;
  throw new Error(`Refusing to seed rates on database ${databaseName || 'unknown'}. Expected shadow_test.`);
}

export interface SeedAdvisorRatesResult extends Partial<AdvisorRateReport> {
  tenantId: string;
  found: boolean;
  mode?: 'apply' | 'dry-run';
}

export async function seedAdvisorRates(options: {
  apply?: boolean;
  argv?: string[];
  seedTarget?: string;
  connectionString?: string;
} = {}): Promise<SeedAdvisorRatesResult> {
  const argv = options.argv ?? process.argv;
  const apply = options.apply ?? argv.includes('--apply');
  const seedTarget = 'seedTarget' in options ? options.seedTarget : process.env.SEED_TARGET;
  const confirmTenant = confirmTenantFromArgv(argv);
  const connectionString =
    options.connectionString?.trim() ||
    process.env.MIGRATION_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('MIGRATION_DATABASE_URL or DATABASE_URL is required');
  }

  const pool = new pg.Pool({ connectionString });
  const client = await pool.connect();
  let started = false;
  let payload: SeedAdvisorRatesResult = { tenantId: PILOT_TENANT_ID, found: false };
  try {
    const database = await client.query<{ name: string }>(`SELECT current_database() AS name`);
    assertRateSeedTarget({
      databaseName: database.rows[0]?.name ?? '',
      seedTarget,
      confirmTenant,
    });
    const membership = await client.query<{ ok: boolean }>(
      `SELECT pg_has_role(current_user, 'shadow_app', 'SET') AS ok`,
    );
    await client.query('BEGIN');
    started = true;
    if (!membership.rows[0]?.ok) {
      await client.query('GRANT shadow_app TO CURRENT_USER');
    }
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [PILOT_TENANT_ID]);
    await client.query('SET LOCAL ROLE shadow_app');
    const exists = await client.query(`SELECT id FROM tenants WHERE id = $1`, [PILOT_TENANT_ID]);
    if (exists.rowCount === 0) {
      payload = { tenantId: PILOT_TENANT_ID, found: false };
      console.log(JSON.stringify(payload, null, 2));
      await client.query('ROLLBACK');
      started = false;
      return payload;
    }
    const report = await applyAdvisorRates(client as unknown as Db);
    payload = {
      tenantId: PILOT_TENANT_ID,
      found: true,
      mode: apply ? 'apply' : 'dry-run',
      ...report,
    };
    console.log(JSON.stringify(payload, null, 2));
    if (!apply) throw new DryRun();
    await client.query('COMMIT');
    started = false;
    return payload;
  } catch (error) {
    if (started) await client.query('ROLLBACK');
    if (error instanceof DryRun) return payload;
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isDirectRun()) {
  seedAdvisorRates().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
