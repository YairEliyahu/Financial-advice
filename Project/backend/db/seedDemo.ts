import 'dotenv/config';
import pg from 'pg';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';
import { hashPassword, normalizePhone } from '../src/modules/auth/password.js';
import { quarterContaining } from '../../shared/quarter.js';

const LIOR_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const DEMO_TENANT_ID = 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d0';
const DEMO_USER_ID = 'd0d0d0d0-d0d0-4d0d-8d0d-d0d0d0d0d0d1';
const DEMO_PHONE = '0502222222';
const DEMO_PASSWORD = 'Demo-local-1';

const INSTITUTIONS = ['מנורה', 'הפניקס', 'כלל', 'הראל', 'מגדל'] as const;
const NAMES = [
  'אבי דמו', 'בר דמו', 'גל דמו', 'דן דמו', 'הדר דמו', 'ורד דמו', 'זיו דמו', 'חן דמו', 'טל דמו',
  'יעל דמו', 'כליל דמו', 'ליאור דמו', 'מאיה דמו', 'נועם דמו', 'ספיר דמו', 'עומר דמו', 'פנינה דמו',
  'צור דמו', 'קשת דמו', 'רוני דמו', 'שחר דמו', 'תום דמו', 'אור דמו', 'בני דמו', 'גיא דמו',
];

function connectionString(): string {
  const fromFlag = process.argv.find((arg) => arg.startsWith('--database='))?.slice('--database='.length);
  const url = (fromFlag || process.env.DEMO_DATABASE_URL || process.env.DATABASE_URL || '').trim();
  if (!url) throw new Error('DEMO_DATABASE_URL or DATABASE_URL is required');
  return url;
}

function allowRemote(): boolean {
  return process.argv.includes('--allow-remote-demo');
}

function assertTarget(url: string): void {
  assertNotNeonHost(url, 'seed:demo');
  const parsed = new URL(url);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!local && !allowRemote()) {
    throw new Error(`seed:demo refuses ${host}. Pass --allow-remote-demo only for a non-production database.`);
  }
  if (DEMO_TENANT_ID === LIOR_TENANT_ID) {
    throw new Error('seed:demo refuses Lior\'s tenant id');
  }
}

async function wipeDemo(client: pg.Client): Promise<void> {
  const tables = [
    'commission_lines',
    'expected_deals',
    'tasks',
    'client_activity',
    'client_asset_balances',
    'client_assets',
    'deals',
    'monthly_revenue_targets',
    'monthly_targets',
    'clients',
    'sessions',
  ];
  for (const table of tables) {
    const exists = await client.query<{ name: string | null }>(`SELECT to_regclass($1) AS name`, [`public.${table}`]);
    if (!exists.rows[0]?.name) continue;
    await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [DEMO_TENANT_ID]);
  }
}

async function wipeDemoTenant(client: pg.Client): Promise<void> {
  const tables = await client.query<{ table_name: string }>(
    `SELECT c.table_name
     FROM information_schema.columns c
     JOIN information_schema.tables t
       ON t.table_schema = c.table_schema AND t.table_name = c.table_name
     WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'`,
  );
  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [DEMO_TENANT_ID]);
  await client.query('SET LOCAL session_replication_role = replica');
  for (const row of tables.rows) {
    if (!/^[a-z_][a-z0-9_]*$/.test(row.table_name)) throw new Error(`unexpected table ${row.table_name}`);
    await client.query(`DELETE FROM ${row.table_name} WHERE tenant_id = $1`, [DEMO_TENANT_ID]);
  }
  await client.query(`DELETE FROM tenants WHERE id = $1`, [DEMO_TENANT_ID]);
  await client.query('COMMIT');
}

async function main(): Promise<void> {
  const url = connectionString();
  assertTarget(url);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  if (process.argv.includes('--wipe')) {
    try {
      await wipeDemoTenant(client);
      console.log(JSON.stringify({ wiped: DEMO_TENANT_ID }));
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
    return;
  }
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [DEMO_TENANT_ID]);
    const lior = await client.query(`SELECT id FROM tenants WHERE id = $1`, [LIOR_TENANT_ID]);
    if (DEMO_TENANT_ID === lior.rows[0]?.id) throw new Error('seed:demo refuses Lior\'s tenant id');

    await client.query(
      `INSERT INTO tenants (id, name) VALUES ($1, 'הדגמה סינתטית')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [DEMO_TENANT_ID],
    );
    await wipeDemo(client);
    await client.query(
      `INSERT INTO agreement_versions (
         id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate, meeting_quota, meeting_cost, vehicle_credit
       )
       SELECT gen_random_uuid(), $1, '2020-01-01', 0.18, 0.10, 0.50, 10, 0, 0
       WHERE NOT EXISTS (SELECT 1 FROM agreement_versions WHERE tenant_id = $1 AND valid_to IS NULL)`,
      [DEMO_TENANT_ID],
    );
    await client.query(`SELECT seed_settings_phase1_for_current_tenant()`);
    await client.query(`SELECT seed_task_kinds_for_current_tenant()`);
    for (const name of INSTITUTIONS) {
      await client.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type)
         SELECT gen_random_uuid(), $1, $2, 'INSURANCE'
         WHERE NOT EXISTS (SELECT 1 FROM manufacturers WHERE tenant_id = $1 AND name_he = $2)`,
        [DEMO_TENANT_ID, name],
      );
    }

    const phone = normalizePhone(DEMO_PHONE);
    const taken = await client.query<{ tenant_id: string }>(`SELECT tenant_id FROM users WHERE phone = $1`, [phone]);
    if (taken.rows[0] && taken.rows[0].tenant_id !== DEMO_TENANT_ID) {
      throw new Error('seed:demo phone belongs to another tenant');
    }
    if (taken.rows[0]?.tenant_id === LIOR_TENANT_ID) throw new Error('seed:demo refuses Lior\'s tenant id');
    const passwordHash = await hashPassword(DEMO_PASSWORD);
    await client.query(
      `INSERT INTO users (id, tenant_id, phone, password_hash)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET phone = EXCLUDED.phone, password_hash = EXCLUDED.password_hash, tenant_id = EXCLUDED.tenant_id`,
      [DEMO_USER_ID, DEMO_TENANT_ID, phone, passwordHash],
    );

    const products = await client.query<{ id: string }>(
      `SELECT id FROM products WHERE tenant_id = $1 ORDER BY sort_order, name_he`,
      [DEMO_TENANT_ID],
    );
    const makers = await client.query<{ id: string }>(
      `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = ANY($2::text[]) ORDER BY name_he`,
      [DEMO_TENANT_ID, INSTITUTIONS],
    );
    if (products.rows.length < 5 || makers.rows.length < 5) {
      throw new Error('seed:demo catalog is missing products or institutions');
    }

    const clientIds: string[] = [];
    for (let index = 0; index < NAMES.length; index += 1) {
      const name = NAMES[index] ?? `דמו ${index + 1}`;
      const quiet = index < 2 ? null : '2026-06-01';
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO clients (tenant_id, full_name, normalized_name, status, phone, last_contact_on, joined_on)
         VALUES ($1, $2, $2, 'ACTIVE', $3, $4::date, '2024-01-15')
         RETURNING id`,
        [DEMO_TENANT_ID, name, `050200${String(index).padStart(4, '0')}`, quiet],
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error('seed:demo client insert failed');
      clientIds.push(id);
    }

    const todayRow = await client.query<{ today: string }>(
      `SELECT timezone('Asia/Jerusalem', now())::date::text AS today`,
    );
    const today = todayRow.rows[0]?.today ?? '2026-12-07';
    const quarter = quarterContaining(today);
    const updatedClientIds = new Set(clientIds.slice(0, 10));

    const assetIds: string[] = [];
    for (let index = 0; index < 60; index += 1) {
      const owner = clientIds[index % clientIds.length];
      const product = products.rows[index % products.rows.length]?.id;
      const maker = makers.rows[index % makers.rows.length]?.id;
      const variant = await client.query<{ id: string }>(
        `SELECT variant_id AS id FROM rate_rules
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing' AND variant_id IS NOT NULL
         LIMIT 1`,
        [DEMO_TENANT_ID, product],
      );
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO client_assets (tenant_id, client_id, product_id, variant_id, institution_id, managed_by_me, opened_on, status)
         VALUES ($1, $2, $3, $4, $5, true, '2025-01-01', 'active')
         RETURNING id`,
        [DEMO_TENANT_ID, owner, product, variant.rows[0]?.id ?? null, maker],
      );
      const id = inserted.rows[0]?.id;
      if (!id) throw new Error('seed:demo asset insert failed');
      assetIds.push(id);
      const base = (index === 0 ? 15_000 : 80_000 + index * 12_000) * 100;
      for (const [asOf, factor] of [['2026-03-31', 1], ['2026-06-30', 1.04], ['2026-09-30', 1.08]] as const) {
        if (asOf >= quarter.start) continue;
        await client.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
           VALUES ($1, $2, $3::date, $4, 'reading')`,
          [DEMO_TENANT_ID, id, asOf, Math.round(base * factor)],
        );
      }
      if (owner && updatedClientIds.has(owner)) {
        await client.query(
          `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot, source)
           VALUES ($1, $2, $3::date, $4, 'quarterly')`,
          [DEMO_TENANT_ID, id, today, Math.round(base * 1.12)],
        );
      }
    }

    const closedAsset = assetIds[0];
    if (closedAsset) {
      await client.query(
        `UPDATE client_assets SET status = 'closed', closed_on = date_trunc('month', timezone('Asia/Jerusalem', now()))::date
         WHERE id = $1`,
        [closedAsset],
      );
    }

    await client.query(
      `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on, portfolio_quarter)
       SELECT $1, NULL, id, $2, $3::date, $4
       FROM task_kinds
       WHERE tenant_id = $1 AND key = 'portfolio'
       ON CONFLICT (tenant_id, portfolio_quarter) WHERE portfolio_quarter IS NOT NULL DO NOTHING`,
      [DEMO_TENANT_ID, quarter.title, quarter.start, quarter.key],
    );

    const kind = await client.query<{ id: string }>(
      `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש' LIMIT 1`,
      [DEMO_TENANT_ID],
    );
    const kindId = kind.rows[0]?.id ?? null;
    const makerId = makers.rows[0]?.id;
    for (let index = 0; index < 11; index += 1) {
      const amount = 40_000 + index * 7_500;
      const inMonth = index < 4;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_kind_id, deal_date,
           expected_amount, actual_amount, recognized_net_scope, recognized_gross_scope,
           deal_status, reconciliation_status, absorbed_on
         ) VALUES (
           $1, $2, $3, 'SAVINGS', $4,
           CASE WHEN $5 THEN date_trunc('month', timezone('Asia/Jerusalem', now()))::date + $6::int
                ELSE timezone('Asia/Jerusalem', now())::date - (20 + $6::int * 18) END,
           $7, $7, $8, $9,
           'ABSORBED', 'MATCHED',
           CASE WHEN $5 THEN date_trunc('month', timezone('Asia/Jerusalem', now()))::date + $6::int
                ELSE timezone('Asia/Jerusalem', now())::date - (20 + $6::int * 18) END
         ) RETURNING id`,
        [
          DEMO_TENANT_ID,
          clientIds[index % clientIds.length],
          makerId,
          kindId,
          inMonth,
          index + 1,
          amount,
          Math.round(amount * 0.012 * 100) / 100,
          Math.round(amount * 0.02 * 100) / 100,
        ],
      );
      if (index === 0 && inserted.rows[0]) {
        const scope = await client.query<{ id: string }>(
          `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
           VALUES ($1, $2, 'scope', 18000, 14000) RETURNING id`,
          [DEMO_TENANT_ID, inserted.rows[0].id],
        );
        await client.query(
          `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot, source_line_id, left_on)
           VALUES ($1, $2, 'clawback', -18000, -14000, $3, date_trunc('month', timezone('Asia/Jerusalem', now()))::date)`,
          [DEMO_TENANT_ID, inserted.rows[0].id, scope.rows[0]?.id],
        );
      }
    }
    for (let index = 0; index < 4; index += 1) {
      await client.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, deal_kind_id, deal_date,
           expected_amount, deal_status, reconciliation_status
         ) VALUES (
           $1, $2, $3, 'PENSION_ONGOING', $4, timezone('Asia/Jerusalem', now())::date,
           $5, 'SUBMITTED', 'PENDING_INTAKE'
         )`,
        [DEMO_TENANT_ID, clientIds[index + 4], makers.rows[index % makers.rows.length]?.id, kindId, 25_000 + index * 5_000],
      );
    }
    const harel = await client.query<{ id: string }>(
      `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הראל' LIMIT 1`,
      [DEMO_TENANT_ID],
    );
    for (let index = 0; index < 3; index += 1) {
      await client.query(
        `INSERT INTO expected_deals (
           tenant_id, client_id, company_id, product_type, deposit_kind, expected_amount_agorot, expected_date, status
         ) VALUES (
           $1, $2, $3, 'PORTFOLIO_MANAGEMENT', 'one_time', $4,
           date_trunc('month', timezone('Asia/Jerusalem', now()))::date + $5::int, $6
         )`,
        [
          DEMO_TENANT_ID,
          clientIds[index + 3],
          harel.rows[0]?.id,
          (150_000 + index * 50_000) * 100,
          index + 1,
          index === 2 ? 'in_progress' : 'expected',
        ],
      );
    }

    const kinds = await client.query<{ id: string; key: string }>(
      `SELECT id, key FROM task_kinds WHERE tenant_id = $1`,
      [DEMO_TENANT_ID],
    );
    const kindOf = (key: string) => kinds.rows.find((row) => row.key === key)?.id;
    const todayTasks: Array<[string, string, number]> = [
      ['meeting', 'פגישת דמו בוקר', 0],
      ['call', 'שיחת דמו היום', 0],
      ['follow_up', 'מעקב דמו היום', 0],
      ['call', 'שיחה דמו באיחור', -4],
      ['follow_up', 'מעקב דמו באיחור', -2],
    ];
    for (const [key, title, offset] of todayTasks) {
      const taskKind = kindOf(key);
      if (!taskKind) continue;
      await client.query(
        `INSERT INTO tasks (tenant_id, client_id, task_kind_id, title, due_on)
         VALUES ($1, $2, $3, $4, timezone('Asia/Jerusalem', now())::date + $5::int)`,
        [DEMO_TENANT_ID, clientIds[0], taskKind, title, offset],
      );
    }

    await client.query(
      `INSERT INTO monthly_targets (tenant_id, month, one_time_target_agorot, monthly_target_agorot, commission_target_agorot)
       VALUES ($1, date_trunc('month', timezone('Asia/Jerusalem', now()))::date, 50000000, 0, 0)`,
      [DEMO_TENANT_ID],
    );
    await client.query(
      `INSERT INTO monthly_revenue_targets (tenant_id, month, target_agorot)
       VALUES ($1, date_trunc('month', timezone('Asia/Jerusalem', now()))::date, 800000)`,
      [DEMO_TENANT_ID],
    );

    await client.query('COMMIT');
    console.log(JSON.stringify({
      tenantId: DEMO_TENANT_ID,
      phone,
      clients: clientIds.length,
      assets: assetIds.length,
      institutions: INSTITUTIONS,
    }));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
