import pg from 'pg';
import { applyDatabase } from './apply.js';

const adminUrl = 'postgresql://yaireliyahu@127.0.0.1:5432/postgres';
const database = 'shadow_migrate_replay';
const databaseUrl = `postgresql://yaireliyahu@127.0.0.1:5432/${database}`;

const tenantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10';
const versionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11';
const clientId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12';
const followUpId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13';

async function catalog(pool: pg.Pool): Promise<string> {
  const constraints = await pool.query<{ line: string }>(`
    SELECT n.nspname || '|' || c.relname || '|' || con.conname || '|' || con.contype::text || '|' || pg_get_constraintdef(con.oid) AS line
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
    ORDER BY 1
  `);
  const policies = await pool.query<{ line: string }>(`
    SELECT schemaname || '|' || tablename || '|' || policyname || '|' || cmd || '|' || COALESCE(qual, '') || '|' || COALESCE(with_check, '') AS line
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY 1
  `);
  return [...constraints.rows.map((row) => row.line), '---', ...policies.rows.map((row) => row.line)].join('\n');
}

async function counts(pool: pg.Pool): Promise<{ tiers: number; followUps: number }> {
  const tiers = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM clawback_rules WHERE agreement_version_id = $1`,
    [versionId],
  );
  const followUps = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM sales_follow_ups WHERE id = $1`,
    [followUpId],
  );
  return { tiers: Number(tiers.rows[0]?.count ?? 0), followUps: Number(followUps.rows[0]?.count ?? 0) };
}

async function main(): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [database],
  );
  await admin.query(`DROP DATABASE IF EXISTS ${database}`);
  await admin.query(`CREATE DATABASE ${database}`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: databaseUrl });
  try {
    await applyDatabase(pool);
    await pool.query(
      `INSERT INTO tenants (id, name) VALUES ($1, 'שידור חוזר')`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO agreement_versions (
         id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate
       ) VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
      [versionId, tenantId],
    );
    await pool.query(
      `INSERT INTO clawback_rules (
         tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope
       ) VALUES
         ($1, $2, 12, 1, 0, 12, 'savings'),
         ($1, $2, 48, 0.1, 36, 48, 'savings')`,
      [tenantId, versionId],
    );
    await pool.query(
      `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
       VALUES ($1, $2, 'לקוח שידור', 'לקוח שידור', 'ACTIVE')`,
      [clientId, tenantId],
    );
    await pool.query(
      `INSERT INTO sales_follow_ups (id, tenant_id, client_id, meeting_on, potential_agorot)
       VALUES ($1, $2, $3, '2026-12-08', 100000)`,
      [followUpId, tenantId, clientId],
    );

    const before = await catalog(pool);
    const beforeCounts = await counts(pool);
    await applyDatabase(pool);
    await applyDatabase(pool);
    const after = await catalog(pool);
    const afterCounts = await counts(pool);
    if (before !== after) {
      throw new Error('constraints or policies changed when migrate ran again');
    }
    if (beforeCounts.tiers !== 2 || afterCounts.tiers !== 2 || afterCounts.followUps !== 1) {
      throw new Error(`row counts changed: ${JSON.stringify({ beforeCounts, afterCounts })}`);
    }
    const uniqueKey = await pool.query(
      `SELECT 1 FROM pg_constraint WHERE conname = 'clawback_rules_agreement_version_id_key'`,
    );
    if (uniqueKey.rowCount !== 0) {
      throw new Error('the one-row clawback key came back');
    }

    await pool.query(`DELETE FROM schema_migrations`);
    await applyDatabase(pool);
    const baselined = await counts(pool);
    const recorded = await pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM schema_migrations`);
    if (baselined.tiers !== 2 || baselined.followUps !== 1 || Number(recorded.rows[0]?.count) !== 24) {
      throw new Error(`baseline replay changed rows or missed files: ${JSON.stringify({ baselined, recorded: recorded.rows[0]?.count })}`);
    }
    const afterBaseline = await catalog(pool);
    if (afterBaseline !== before) {
      throw new Error('constraints or policies changed when the ledger was rebuilt from the schema');
    }

    await pool.query(`DELETE FROM schema_migrations`);
    await pool.query(`DROP TABLE IF EXISTS sales_follow_ups, target_group_members, target_groups`);
    await pool.query(`ALTER TABLE client_assets DROP COLUMN IF EXISTS investment_track_id`);
    await pool.query(`ALTER TABLE deals DROP COLUMN IF EXISTS investment_track_id`);
    await pool.query(`DROP TABLE IF EXISTS investment_tracks`);
    await pool.query(`DELETE FROM rule_decisions WHERE decision_key = 'pension_ongoing_base'`);
    await pool.query(`ALTER TABLE rule_decisions DROP CONSTRAINT IF EXISTS rule_decisions_decision_key_check`);
    await pool.query(`
      ALTER TABLE rule_decisions
        ADD CONSTRAINT rule_decisions_decision_key_check
        CHECK (decision_key IN (
          'scope_precedence', 'success_fee_base', 'annual_payment_month',
          'phoenix_entity', 'migdal_entity', 'clawback_base'
        ))
    `);
    await pool.query(`ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_subject_check`);
    await pool.query(`DROP INDEX IF EXISTS tasks_portfolio_quarter_uidx`);
    await pool.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS portfolio_quarter`);
    await pool.query(`ALTER TABLE client_asset_balances DROP CONSTRAINT IF EXISTS client_asset_balances_source_check`);
    await pool.query(`
      ALTER TABLE client_asset_balances
        ADD CONSTRAINT client_asset_balances_source_check
        CHECK (source IN ('reading', 'import', 'cancel', 'correction'))
    `);
    await applyDatabase(pool);
    const resumed = await counts(pool);
    const resumedFiles = await pool.query<{ filename: string }>(
      `SELECT filename FROM schema_migrations WHERE filename >= '020_quarterly_balances.sql' ORDER BY filename`,
    );
    if (resumed.tiers !== 2 || resumedFiles.rows.map((row) => row.filename).join(',') !== '020_quarterly_balances.sql,021_advisor_rates_catalog.sql,022_target_groups_followups.sql,023_pension_contribution.sql,024_institution_types.sql') {
      throw new Error(`resume from 019 did not keep tiers or apply 020-022: ${JSON.stringify({ resumed, files: resumedFiles.rows })}`);
    }
    const resumedCatalog = await catalog(pool);
    if (resumedCatalog !== before) {
      throw new Error('constraints or policies differed after resuming 020-022 on a 019-shaped database');
    }
    console.log('migrate replay ok: two extra runs, a schema baseline, and a 019-shaped resume left the tier rows and the catalog unchanged');
  } finally {
    await pool.end();
    const cleanup = new pg.Client({ connectionString: adminUrl });
    await cleanup.connect();
    await cleanup.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [database],
    );
    await cleanup.query(`DROP DATABASE IF EXISTS ${database}`);
    await cleanup.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'migrate replay failed';
  console.error(message);
  process.exit(1);
});
