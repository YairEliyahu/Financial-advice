import 'dotenv/config';
import pg from 'pg';
import { deletionOrder, type ForeignKeyEdge } from './deletionOrder.js';

// Approved exception: these rows are synthetic test tenants, not business records.
// Dry run is the default. `--apply` deletes every tenant except KEEP_TENANT in one transaction.

const KEEP_TENANT = '11111111-1111-4111-8111-111111111111';
const EXPECTED_USERS = 1;
const EXPECTED_CLIENTS = 126;

const SETTINGS_TABLES = [
  'agreement_versions',
  'commission_rules',
  'institution_types',
  'manufacturers',
  'products',
  'product_variants',
  'product_legacy_codes',
  'client_sources',
  'client_statuses',
  'deal_kinds',
  'rate_rules',
  'partner_split_rules',
  'clawback_rules',
  'rule_decisions',
  'task_kinds',
  'review_name_patterns',
] as const;

const VERSION_SCOPED = [
  'commission_rules',
  'rate_rules',
  'partner_split_rules',
  'clawback_rules',
  'rule_decisions',
] as const;

const COUNT_FIELDS = [
  'users',
  'clients',
  'deals',
  'assets',
  'balances',
  'commission_lines',
  'tasks',
  'settings',
] as const;

type CountField = (typeof COUNT_FIELDS)[number];

type TenantCounts = Record<CountField, number> & {
  id: string;
  rate_rules: number;
};

const { types } = pg;
types.setTypeParser(1082, (value) => value);
types.setTypeParser(1114, (value) => value);
types.setTypeParser(1184, (value) => value);

function quoteIdent(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`Unexpected table name: ${name}`);
  }
  return `"${name}"`;
}

function requireOwnerUrl(): string {
  const url = process.env.MIGRATION_DATABASE_URL?.trim();
  if (!url) {
    throw new Error('MIGRATION_DATABASE_URL is required. This script does not fall back to DATABASE_URL.');
  }
  return url;
}

function parseArgs(argv: string[]): { apply: boolean } {
  const args = argv.slice(2);
  const unknown = args.filter((arg) => arg !== '--apply');
  if (unknown.length > 0) {
    throw new Error(`Unknown argument: ${unknown.join(' ')}`);
  }
  return { apply: args.includes('--apply') };
}

async function existingTables(client: pg.Client, names: readonly string[]): Promise<string[]> {
  const found = await client.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [names],
  );
  const present = new Set(found.rows.map((row) => row.table_name));
  return names.filter((name) => present.has(name));
}

function settingsSum(tables: string[]): string {
  if (tables.length === 0) return '0';
  return tables
    .map((table) => `(SELECT count(*)::int FROM ${quoteIdent(table)} s WHERE s.tenant_id = t.id)`)
    .join(' + ');
}

async function loadCounts(client: pg.Client, where: string): Promise<TenantCounts[]> {
  const settings = await existingTables(client, SETTINGS_TABLES);
  const rateRules = settings.includes('rate_rules')
    ? `(SELECT count(*)::int FROM rate_rules r WHERE r.tenant_id = t.id)`
    : '0';
  const result = await client.query<TenantCounts>(
    `SELECT t.id::text AS id,
            (SELECT count(*)::int FROM users u WHERE u.tenant_id = t.id) AS users,
            (SELECT count(*)::int FROM clients c WHERE c.tenant_id = t.id) AS clients,
            (SELECT count(*)::int FROM deals d WHERE d.tenant_id = t.id) AS deals,
            (SELECT count(*)::int FROM client_assets a WHERE a.tenant_id = t.id) AS assets,
            (SELECT count(*)::int FROM client_asset_balances b WHERE b.tenant_id = t.id) AS balances,
            (SELECT count(*)::int FROM commission_lines l WHERE l.tenant_id = t.id) AS commission_lines,
            (SELECT count(*)::int FROM tasks k WHERE k.tenant_id = t.id) AS tasks,
            (${settingsSum(settings)})::int AS settings,
            ${rateRules}::int AS rate_rules
     FROM tenants t
     WHERE ${where}
     ORDER BY t.id`,
    [KEEP_TENANT],
  );
  return result.rows;
}

async function tenantTables(client: pg.Client): Promise<string[]> {
  const result = await client.query<{ name: string }>(
    `SELECT c.relname AS name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
       )
     ORDER BY c.relname`,
  );
  return result.rows.map((row) => row.name);
}

async function selfReferences(client: pg.Client): Promise<{ table: string; column: string }[]> {
  const result = await client.query<{ table: string; column: string }>(
    `SELECT child.relname AS table, attribute.attname AS column
     FROM pg_constraint con
     JOIN pg_class child ON child.oid = con.conrelid
     JOIN pg_namespace ns ON ns.oid = con.connamespace
     JOIN pg_attribute attribute
       ON attribute.attrelid = con.conrelid
      AND attribute.attnum = ANY (con.conkey)
      AND NOT attribute.attisdropped
     WHERE con.contype = 'f'
       AND ns.nspname = 'public'
       AND con.conrelid = con.confrelid
       AND NOT attribute.attnotnull
     ORDER BY child.relname, attribute.attname`,
  );
  return result.rows;
}

async function foreignKeys(client: pg.Client): Promise<ForeignKeyEdge[]> {
  const result = await client.query<ForeignKeyEdge>(
    `SELECT child.relname AS child, parent.relname AS parent
     FROM pg_constraint con
     JOIN pg_class child ON child.oid = con.conrelid
     JOIN pg_class parent ON parent.oid = con.confrelid
     JOIN pg_namespace ns ON ns.oid = con.connamespace
     WHERE con.contype = 'f' AND ns.nspname = 'public'`,
  );
  return result.rows;
}

type KeptDeal = {
  id: string;
  deal_date: string;
  kind: string | null;
  product: string | null;
  legacy_product: string;
  created_at: string;
  has_snapshot: boolean;
  client_id: string;
};

async function keptDeals(client: pg.Client): Promise<KeptDeal[]> {
  const result = await client.query<KeptDeal>(
    `SELECT d.id::text AS id,
            d.deal_date::text AS deal_date,
            k.name_he AS kind,
            p.name_he AS product,
            d.product_type AS legacy_product,
            d.created_at::text AS created_at,
            (d.calculation_snapshot IS NOT NULL) AS has_snapshot,
            d.client_id::text AS client_id
     FROM deals d
     LEFT JOIN deal_kinds k ON k.id = d.deal_kind_id
     LEFT JOIN products p ON p.id = d.product_id
     WHERE d.tenant_id = $1::uuid
     ORDER BY d.created_at, d.id`,
    [KEEP_TENANT],
  );
  return result.rows;
}

async function rateFingerprint(client: pg.Client): Promise<string> {
  const result = await client.query<{ fingerprint: string }>(
    `SELECT md5(concat_ws(';',
        (SELECT coalesce(string_agg(concat_ws('|', id::text, vat_rate::text, hq_overhead_rate::text, partner_split_rate::text, meeting_cost::text, vehicle_credit::text), ',' ORDER BY id), '')
         FROM agreement_versions WHERE tenant_id = $1::uuid),
        (SELECT coalesce(string_agg(concat_ws('|', rule.id::text, rule.kind, rule.rate_type, coalesce(rule.rate_value::text, ''), coalesce(rule.cap_shekels::text, '')), ',' ORDER BY rule.id), '')
         FROM rate_rules AS rule
         JOIN agreement_versions AS version ON version.id = rule.agreement_version_id
         WHERE rule.tenant_id = $1::uuid AND version.tenant_id = $1::uuid),
        (SELECT coalesce(string_agg(concat_ws('|', rule.id::text, coalesce(rule.product_id::text, ''), rule.rate::text), ',' ORDER BY rule.id), '')
         FROM partner_split_rules AS rule
         JOIN agreement_versions AS version ON version.id = rule.agreement_version_id
         WHERE rule.tenant_id = $1::uuid AND version.tenant_id = $1::uuid),
        (SELECT coalesce(string_agg(concat_ws('|', rule.id::text, rule.within_months::text, rule.percent::text), ',' ORDER BY rule.id), '')
         FROM clawback_rules AS rule
         JOIN agreement_versions AS version ON version.id = rule.agreement_version_id
         WHERE rule.tenant_id = $1::uuid AND version.tenant_id = $1::uuid),
        (SELECT coalesce(string_agg(concat_ws('|', rule.id::text, rule.decision_key, rule.status, coalesce(rule.value, '')), ',' ORDER BY rule.id), '')
         FROM rule_decisions AS rule
         JOIN agreement_versions AS version ON version.id = rule.agreement_version_id
         WHERE rule.tenant_id = $1::uuid AND version.tenant_id = $1::uuid)
     )) AS fingerprint`,
    [KEEP_TENANT],
  );
  return result.rows[0]?.fingerprint ?? '';
}

async function settingsCounts(client: pg.Client): Promise<Map<string, number>> {
  const tables = await existingTables(client, SETTINGS_TABLES);
  const counts = new Map<string, number>();
  const versionScoped = new Set<string>(VERSION_SCOPED);
  for (const table of tables) {
    const result = versionScoped.has(table)
      ? await client.query<{ count: number }>(
          `SELECT count(*)::int AS count
           FROM ${quoteIdent(table)} AS row
           JOIN agreement_versions AS version ON version.id = row.agreement_version_id
           WHERE row.tenant_id = $1::uuid AND version.tenant_id = $1::uuid`,
          [KEEP_TENANT],
        )
      : await client.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM ${quoteIdent(table)} WHERE tenant_id = $1::uuid`,
          [KEEP_TENANT],
        );
    counts.set(table, result.rows[0]?.count ?? 0);
  }
  return counts;
}

async function deleteKeptRowsOnForeignVersions(client: pg.Client): Promise<void> {
  const tables = await existingTables(client, VERSION_SCOPED);
  for (const table of tables) {
    const result = await client.query(
      `DELETE FROM ${quoteIdent(table)} AS row
       USING agreement_versions AS version
       WHERE row.agreement_version_id = version.id
         AND row.tenant_id = $1::uuid
         AND version.tenant_id <> $1::uuid`,
      [KEEP_TENANT],
    );
    console.log(`detached_from_test_version ${table}: ${result.rowCount ?? 0}`);
  }
}

function printCounts(row: TenantCounts): void {
  for (const field of COUNT_FIELDS) {
    console.log(`  ${field}: ${row[field]}`);
  }
}

function countsEqual(left: Map<string, number>, right: Map<string, number>): boolean {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) {
    if (right.get(key) !== value) return false;
  }
  return true;
}

async function assertDatabaseShape(client: pg.Client, beforeSettings: Map<string, number>, beforeRates: string, beforeDeals: string[]): Promise<void> {
  const tenants = await client.query<{ id: string; count: number }>(
    `SELECT count(*)::int AS count, coalesce(min(id::text), '') AS id FROM tenants`,
  );
  const users = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM users`);
  const clients = await client.query<{ count: number }>(`SELECT count(*)::int AS count FROM clients`);
  const tenantCount = tenants.rows[0]?.count ?? 0;
  const tenantId = tenants.rows[0]?.id ?? '';
  const userCount = users.rows[0]?.count ?? 0;
  const clientCount = clients.rows[0]?.count ?? 0;
  if (tenantCount !== 1 || tenantId !== KEEP_TENANT) {
    throw new Error(`Expected 1 tenant ${KEEP_TENANT}, found ${tenantCount} (${tenantId})`);
  }
  if (userCount !== EXPECTED_USERS) {
    throw new Error(`Expected ${EXPECTED_USERS} user, found ${userCount}`);
  }
  if (clientCount !== EXPECTED_CLIENTS) {
    throw new Error(`Expected ${EXPECTED_CLIENTS} clients, found ${clientCount}`);
  }
  const afterSettings = await settingsCounts(client);
  if (!countsEqual(beforeSettings, afterSettings)) {
    throw new Error('Kept tenant settings counts changed');
  }
  const afterRates = await rateFingerprint(client);
  if (afterRates !== beforeRates) {
    throw new Error('Kept tenant agreement or rate rows changed');
  }
  const afterDeals = (await keptDeals(client)).map((deal) => deal.id);
  if (afterDeals.join(',') !== beforeDeals.join(',')) {
    throw new Error('Kept tenant deals changed');
  }
  const tables = await tenantTables(client);
  for (const table of tables) {
    const leftover = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${quoteIdent(table)} WHERE tenant_id <> $1::uuid`,
      [KEEP_TENANT],
    );
    const count = leftover.rows[0]?.count ?? 0;
    if (count !== 0) {
      throw new Error(`${table} still has ${count} rows outside the kept tenant`);
    }
  }
}

async function verifyApp(): Promise<void> {
  const port = process.env.PORT?.trim() || '4000';
  const base = (process.env.CLEANUP_API_URL?.trim() || `http://127.0.0.1:${port}`).replace(/\/$/, '');
  const phone = process.env.PILOT_PHONE?.trim();
  const password = process.env.PILOT_PASSWORD?.trim();
  if (!phone || !password) {
    throw new Error('PILOT_PHONE and PILOT_PASSWORD are required to verify login');
  }
  const health = await fetch(`${base}/health`);
  if (!health.ok) {
    throw new Error(`API health failed: ${health.status}`);
  }
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, password }),
  });
  const session = login.headers.getSetCookie?.().find((cookie) => cookie.startsWith('sl_session='));
  if (!login.ok || !session) {
    throw new Error(`Login failed: ${login.status}`);
  }
  const cookie = session.split(';')[0] ?? '';
  const dashboard = await fetch(`${base}/api/dashboard`, { headers: { cookie } });
  const body = (await dashboard.json()) as { clientCount?: number };
  if (!dashboard.ok) {
    throw new Error(`Dashboard failed: ${dashboard.status}`);
  }
  if (body.clientCount !== EXPECTED_CLIENTS) {
    throw new Error(`Dashboard clientCount is ${body.clientCount ?? 'missing'}, expected ${EXPECTED_CLIENTS}`);
  }
  const logout = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { cookie } });
  if (!logout.ok) {
    throw new Error(`Logout failed: ${logout.status}`);
  }
  console.log(`app: login ok, dashboard ok, clientCount ${body.clientCount}, logout ok (${base})`);
}

async function main(): Promise<void> {
  const { apply } = parseArgs(process.argv);
  const client = new pg.Client({ connectionString: requireOwnerUrl() });
  await client.connect();
  try {
    await client.query(`SET statement_timeout = '120s'`);
    const role = await client.query<{ role_name: string; rolbypassrls: boolean }>(
      `SELECT current_user AS role_name, rolbypassrls
       FROM pg_roles
       WHERE rolname = current_user`,
    );
    const currentUser = role.rows[0]?.role_name ?? '';
    const bypass = role.rows[0]?.rolbypassrls === true;
    console.log(`mode: ${apply ? 'apply' : 'dry-run'}`);
    console.log(`role: ${currentUser}`);
    console.log(`bypass_rls: ${bypass ? 'yes' : 'no'}`);
    if (!bypass) {
      throw new Error('MIGRATION_DATABASE_URL role does not bypass row-level security. Counts would be incomplete.');
    }

    const others = await loadCounts(client, 't.id <> $1::uuid');
    const keptRows = await loadCounts(client, 't.id = $1::uuid');
    const kept = keptRows[0];
    if (!kept) {
      throw new Error(`Kept tenant ${KEEP_TENANT} was not found`);
    }
    const deals = await keptDeals(client);
    const tables = await tenantTables(client);
    const order = deletionOrder(tables, await foreignKeys(client));
    const selfRefs = await selfReferences(client);

    console.log(`kept_tenant: ${KEEP_TENANT}`);
    console.log(`test_tenants: ${others.length}`);
    for (const row of others) {
      console.log(`tenant: ${row.id}`);
      printCounts(row);
    }
    console.log('kept_tenant_counts:');
    printCounts(kept);
    console.log(`  rate_rules: ${kept.rate_rules}`);
    console.log(`kept_deals: ${deals.length}`);
    for (const deal of deals) {
      console.log('deal:');
      console.log(`  id: ${deal.id}`);
      console.log(`  deal_date: ${deal.deal_date}`);
      console.log(`  kind: ${deal.kind ?? '(none)'}`);
      console.log(`  product: ${deal.product ?? '(none)'}`);
      console.log(`  legacy_product: ${deal.legacy_product}`);
      console.log(`  created_at: ${deal.created_at}`);
      console.log(`  has_snapshot: ${deal.has_snapshot ? 'yes' : 'no'}`);
      console.log(`  client_id: ${deal.client_id}`);
    }
    console.log(`delete_order: ${order.join(', ')}`);
    console.log(
      `self_references_cleared_on_apply: ${
        selfRefs.length === 0 ? 'none' : selfRefs.map((ref) => `${ref.table}.${ref.column}`).join(', ')
      }`,
    );
    console.log('settings counts agreement, products, rates, rules, kinds, sources, statuses, manufacturers, task kinds, and review patterns.');

    if (!apply) {
      console.log('dry-run only. no rows deleted.');
      return;
    }

    if (kept.users !== EXPECTED_USERS || kept.clients !== EXPECTED_CLIENTS) {
      throw new Error(
        `Refusing to apply: kept tenant has ${kept.users} users and ${kept.clients} clients, expected ${EXPECTED_USERS} and ${EXPECTED_CLIENTS}`,
      );
    }

    const beforeSettings = await settingsCounts(client);
    const beforeRates = await rateFingerprint(client);
    const beforeDeals = deals.map((deal) => deal.id);
    const port = process.env.PORT?.trim() || '4000';
    const base = (process.env.CLEANUP_API_URL?.trim() || `http://127.0.0.1:${port}`).replace(/\/$/, '');
    const health = await fetch(`${base}/health`);
    if (!health.ok) {
      throw new Error(`Refusing to apply: API health failed (${health.status} ${base})`);
    }
    if (!process.env.PILOT_PHONE?.trim() || !process.env.PILOT_PASSWORD?.trim()) {
      throw new Error('Refusing to apply: PILOT_PHONE and PILOT_PASSWORD are required to verify login afterwards');
    }

    await client.query('BEGIN');
    try {
      await deleteKeptRowsOnForeignVersions(client);
      for (const ref of selfRefs) {
        await client.query(
          `UPDATE ${quoteIdent(ref.table)} SET ${quoteIdent(ref.column)} = NULL WHERE tenant_id <> $1::uuid`,
          [KEEP_TENANT],
        );
      }
      for (const table of order) {
        await client.query(`DELETE FROM ${quoteIdent(table)} WHERE tenant_id <> $1::uuid`, [KEEP_TENANT]);
      }
      await client.query(`DELETE FROM tenants WHERE id <> $1::uuid`, [KEEP_TENANT]);
      await assertDatabaseShape(client, beforeSettings, beforeRates, beforeDeals);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
    console.log('apply: committed');
    await verifyApp();
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
