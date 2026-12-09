import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { deleteTenantClientData, type TableCount } from '../src/modules/clients/resetTenantClients.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

class DryRun extends Error {}

export function confirmTenantFromArgv(argv: string[]): string | undefined {
  const prefix = '--confirm-tenant=';
  const matches = argv.filter((arg) => arg.startsWith(prefix));
  if (matches.length > 1) {
    throw new Error('Refusing to reset clients: pass --confirm-tenant once.');
  }
  if (matches.length === 0) return undefined;
  return matches[0]!.slice(prefix.length);
}

export function assertClientResetTarget(input: {
  databaseName: string;
  host: string;
  seedTarget: string | undefined;
  confirmTenant: string | undefined;
}): string {
  const tenant = input.confirmTenant?.trim() ?? '';
  if (!UUID.test(tenant)) {
    throw new Error('Refusing to reset clients: --confirm-tenant=<uuid> is required.');
  }
  const host = input.host.trim().toLowerCase().replace(/\.$/, '');
  const local = host === '' || host.startsWith('/') || LOCAL_HOSTS.has(host);
  if (local && input.databaseName.trim() === 'shadow_test') return tenant;
  if (input.seedTarget?.trim() === 'production') return tenant;
  throw new Error(
    `Refusing to reset clients on database ${input.databaseName.trim() || 'unknown'}. Expected shadow_test, or SEED_TARGET=production.`,
  );
}

export interface ClientResetReport {
  mode: 'apply' | 'dry-run';
  tables: TableCount[];
}

async function clientCount(client: pg.PoolClient, tenantId: string): Promise<number> {
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
  const rows = await client.query<{ rows: number }>(`SELECT count(*)::int AS rows FROM clients WHERE tenant_id = $1`, [tenantId]);
  return rows.rows[0]?.rows ?? 0;
}

export async function resetTenantClients(options: {
  apply?: boolean;
  argv?: string[];
  seedTarget?: string;
  connectionString?: string;
} = {}): Promise<ClientResetReport> {
  const argv = options.argv ?? process.argv;
  const apply = options.apply ?? argv.includes('--apply');
  const seedTarget = 'seedTarget' in options ? options.seedTarget : process.env.SEED_TARGET;
  const confirmTenant = confirmTenantFromArgv(argv);
  const connectionString =
    options.connectionString?.trim() || process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('MIGRATION_DATABASE_URL is required');

  const pool = new pg.Pool({ connectionString });
  const client = await pool.connect();
  let started = false;
  let report: ClientResetReport = { mode: apply ? 'apply' : 'dry-run', tables: [] };
  try {
    const url = new URL(connectionString);
    const database = await client.query<{ name: string }>(`SELECT current_database() AS name`);
    const tenantId = assertClientResetTarget({
      databaseName: database.rows[0]?.name ?? '',
      host: url.hostname,
      seedTarget,
      confirmTenant,
    });
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    started = true;
    const others = await client.query<{ id: string }>(`SELECT id::text AS id FROM tenants WHERE id <> $1`, [tenantId]);
    const before = new Map<string, number>();
    for (const row of others.rows) before.set(row.id, await clientCount(client, row.id));
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const tenant = await client.query(`SELECT id FROM tenants WHERE id = $1`, [tenantId]);
    if (tenant.rowCount === 0) throw new Error('Refusing to reset clients: that tenant does not exist.');
    const versions = await client.query<{ rows: number }>(
      `SELECT count(*)::int AS rows FROM agreement_versions WHERE tenant_id = $1`,
      [tenantId],
    );
    if ((versions.rows[0]?.rows ?? 0) === 0) {
      throw new Error('Refusing to reset clients: this tenant has no agreement version.');
    }
    report = { mode: apply ? 'apply' : 'dry-run', tables: await deleteTenantClientData(client) };
    console.log(JSON.stringify(report, null, 2));
    for (const [id, count] of before) {
      const after = await clientCount(client, id);
      if (after !== count) throw new Error('Client reset verification failed: another tenant changed.');
    }
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const remainingBeforeCommit = await clientCount(client, tenantId);
    if (remainingBeforeCommit !== 0) throw new Error('Client reset verification failed: clients remained.');
    if (!apply) throw new DryRun();
    await client.query('COMMIT');
    started = false;

    await client.query('BEGIN');
    started = true;
    const remaining = await clientCount(client, tenantId);
    await client.query('COMMIT');
    started = false;
    if (remaining !== 0) throw new Error('Client reset verification failed: clients remained after the commit.');
    return report;
  } catch (error) {
    if (started) await client.query('ROLLBACK');
    if (error instanceof DryRun) return report;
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
  resetTenantClients().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
