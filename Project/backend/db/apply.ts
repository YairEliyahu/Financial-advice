import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));

// A later file in this list is recorded only when every milestone up through it
// is present, and only when 017's tier shape is present. That is the proof the
// one-row clawback key is already gone. Files are then skipped, so 017's tier
// rows are not deleted and re-seeded.
const MILESTONES: Array<{ file: string; probe: string }> = [
  {
    file: '017_clawback_tiers.sql',
    probe: `SELECT (
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'clawback_rules_tier_idx')
      AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clawback_rules_agreement_version_id_key')
      AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'clawback_rules' AND column_name = 'from_month'
      )
    ) AS ok`,
  },
  {
    file: '018_client_import.sql',
    probe: `SELECT (
      EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_assets_policy_number_len')
      AND EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'client_activity_kind_check'
          AND pg_get_constraintdef(oid) LIKE '%imported%'
      )
    ) AS ok`,
  },
  {
    file: '019_dashboard_revenue.sql',
    probe: `SELECT (
      to_regclass('public.monthly_revenue_targets') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = 'quiet_contact_days'
      )
    ) AS ok`,
  },
  {
    file: '020_quarterly_balances.sql',
    probe: `SELECT (
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'portfolio_quarter'
      )
      AND EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'client_asset_balances_source_check'
          AND pg_get_constraintdef(oid) LIKE '%quarterly%'
      )
    ) AS ok`,
  },
  {
    file: '021_advisor_rates_catalog.sql',
    probe: `SELECT (
      to_regclass('public.investment_tracks') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'rule_decisions_decision_key_check'
          AND pg_get_constraintdef(oid) LIKE '%pension_ongoing_base%'
      )
    ) AS ok`,
  },
  {
    file: '022_target_groups_followups.sql',
    probe: `SELECT (
      to_regclass('public.target_groups') IS NOT NULL
      AND to_regclass('public.sales_follow_ups') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM pg_class relation
        JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = 'sales_follow_ups'
          AND relation.relrowsecurity
          AND relation.relforcerowsecurity
      )
    ) AS ok`,
  },
  {
    file: '023_pension_contribution.sql',
    probe: `SELECT (
      to_regprocedure('public.seed_pension_contribution_for_current_tenant()') IS NOT NULL
      AND to_regprocedure('public.seed_pension_variants_for_current_tenant()') IS NOT NULL
    ) AS ok`,
  },
  {
    file: '024_institution_types.sql',
    probe: `SELECT (
      to_regprocedure('public.seed_institution_types_for_current_tenant()') IS NOT NULL
    ) AS ok`,
  },
];

export function verifiedBaselineFile(files: string[], passed: boolean[]): string | null {
  if (passed.length !== MILESTONES.length || !passed[0]) return null;
  let end = 0;
  for (let index = 1; index < passed.length; index += 1) {
    if (!passed[index]) break;
    end = index;
  }
  const file = MILESTONES[end]?.file;
  if (!file || !files.includes(file)) return null;
  return file;
}

export async function applyDatabase(pool: pg.Pool): Promise<void> {
  const schema = await readFile(path.join(here, 'schema.sql'), 'utf8');
  await pool.query(schema);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const migrationsDir = path.join(here, 'migrations');
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
  await baselineVerifiedPrefix(pool, files);
  const recorded = new Set(
    (await pool.query<{ filename: string }>(`SELECT filename FROM schema_migrations`)).rows.map((row) => row.filename),
  );
  for (const file of files) {
    if (recorded.has(file)) {
      console.log(`Already applied ${file}`);
      continue;
    }
    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query(`INSERT INTO schema_migrations (filename) VALUES ($1)`, [file]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    console.log(`Applied ${file}`);
  }
  const grants = await pool.query<{ ok: boolean }>(
    `SELECT to_regprocedure('grant_shadow_app_privileges()') IS NOT NULL AS ok`,
  );
  if (grants.rows[0]?.ok) {
    await pool.query(`SELECT grant_shadow_app_privileges()`);
    await pool.query(`
      REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM shadow_app;
      GRANT SELECT ON schema_migrations TO shadow_app
    `);
  }
}

async function baselineVerifiedPrefix(pool: pg.Pool, files: string[]): Promise<void> {
  const existing = await pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM schema_migrations`);
  if (Number(existing.rows[0]?.count ?? 0) > 0) return;
  const passed: boolean[] = [];
  for (const milestone of MILESTONES) {
    const result = await pool.query<{ ok: boolean }>(milestone.probe);
    passed.push(result.rows[0]?.ok === true);
  }
  const endFile = verifiedBaselineFile(files, passed);
  if (!endFile) return;
  const end = files.indexOf(endFile);
  const prefix = files.slice(0, end + 1);
  for (const file of prefix) {
    await pool.query(`INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING`, [file]);
  }
  console.log(`Baselined ${prefix.length} migrations through ${endFile}; the schema already has that prefix.`);
}
