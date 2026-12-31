import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { installTestDatabaseEnv } from '../db/testDatabase.js';

installTestDatabaseEnv();

// Tests never use a real ID_ENCRYPTION_KEY from .env. This synthetic 32-byte
// value matches the key GitHub Actions sets for the backend job.
process.env.ID_ENCRYPTION_KEY = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../db/migrations');
  const archiveSql = await readFile(path.join(migrationsDir, '010_client_archive.sql'), 'utf8');
  const expectedSql = await readFile(path.join(migrationsDir, '011_expected_deals.sql'), 'utf8');
  const targetsSql = await readFile(path.join(migrationsDir, '012_monthly_targets.sql'), 'utf8');
  const birthDateSql = await readFile(path.join(migrationsDir, '013_client_birth_date.sql'), 'utf8');
  const authSql = await readFile(path.join(migrationsDir, '014_auth_definer.sql'), 'utf8');
  const holdingOneTimeSql = await readFile(path.join(migrationsDir, '015_holding_one_time.sql'), 'utf8');
  const activitySql = await readFile(path.join(migrationsDir, '016_client_activity.sql'), 'utf8');
  const importSql = await readFile(path.join(migrationsDir, '018_client_import.sql'), 'utf8');
  const revenueSql = await readFile(path.join(migrationsDir, '019_dashboard_revenue.sql'), 'utf8');
  const quarterlySql = await readFile(path.join(migrationsDir, '020_quarterly_balances.sql'), 'utf8');
  const depositKindSql = await readFile(path.join(migrationsDir, '025_asset_deposit_kind.sql'), 'utf8');
  const splitGemelSql = await readFile(path.join(migrationsDir, '026_split_gemel_study.sql'), 'utf8');
  const outsideSystemSql = await readFile(path.join(migrationsDir, '027_outside_system_institution.sql'), 'utf8');
  const nextActionSql = await readFile(path.join(migrationsDir, '029_client_next_action.sql'), 'utf8');
  const contactSql = await readFile(path.join(migrationsDir, '030_client_contact_activity.sql'), 'utf8');
  const structuredSql = await readFile(path.join(migrationsDir, '031_structured_product_cleanup.sql'), 'utf8');
  const powerOfAttorneySql = await readFile(path.join(migrationsDir, '032_power_of_attorney.sql'), 'utf8');
  const appointmentKindsSql = await readFile(path.join(migrationsDir, '034_agent_appointment_kinds.sql'), 'utf8');
  const remindersSql = await readFile(path.join(migrationsDir, '036_task_reminders.sql'), 'utf8');
  const forgetMistakeSql = await readFile(path.join(migrationsDir, '037_forget_mistaken_asset.sql'), 'utf8');
  const followupProspectsSql = await readFile(path.join(migrationsDir, '038_followup_prospects.sql'), 'utf8');
  const trailingPartnerSplitSql = await readFile(path.join(migrationsDir, '039_trailing_partner_split.sql'), 'utf8');
  const fixPortfolioTrailingSql = await readFile(path.join(migrationsDir, '040_fix_portfolio_trailing.sql'), 'utf8');
  const niyudAsRaiseSql = await readFile(path.join(migrationsDir, '041_niyud_as_raise.sql'), 'utf8');
  const pool = new pg.Pool({ connectionString: testDatabaseUrl, connectionTimeoutMillis: 2000 });
  try {
    const client = await pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock(842010)');
      const existing = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'archived_at'
         ) AS ok`,
      );
      if (!existing.rows[0]?.ok) await client.query(archiveSql);
      const pipeline = await client.query<{ expected: boolean; targets: boolean }>(
        `SELECT to_regclass('public.expected_deals') IS NOT NULL AS expected,
                to_regclass('public.monthly_targets') IS NOT NULL AS targets`,
      );
      if (!pipeline.rows[0]?.expected) await client.query(expectedSql);
      if (!pipeline.rows[0]?.targets) await client.query(targetsSql);
      const birthDate = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'birth_date'
         ) AS ok`,
      );
      if (!birthDate.rows[0]?.ok) await client.query(birthDateSql);
      const oneTime = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'client_asset_balances' AND column_name = 'one_time_deposit_agorot'
         ) AS ok`,
      );
      if (!oneTime.rows[0]?.ok) await client.query(holdingOneTimeSql);
      const loginFn = await client.query<{ ok: boolean }>(
        `SELECT to_regprocedure('public.app_login_user(text)') IS NOT NULL AS ok`,
      );
      if (!loginFn.rows[0]?.ok) await client.query(authSql);
      const activity = await client.query<{ ok: boolean }>(
        `SELECT to_regclass('public.client_activity') IS NOT NULL AS ok`,
      );
      if (!activity.rows[0]?.ok) await client.query(activitySql);
      const imported = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'client_assets' AND column_name = 'policy_number'
         ) AS ok`,
      );
      if (!imported.rows[0]?.ok) await client.query(importSql);
      const revenue = await client.query<{ ok: boolean }>(
        `SELECT to_regclass('public.monthly_revenue_targets') IS NOT NULL AS ok`,
      );
      if (!revenue.rows[0]?.ok) await client.query(revenueSql);
      const balanceSource = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'client_asset_balances' AND column_name = 'source'
         ) AS ok`,
      );
      if (!balanceSource.rows[0]?.ok) await client.query(revenueSql);
      const quietDays = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'tenants' AND column_name = 'quiet_contact_days'
         ) AS ok`,
      );
      if (!quietDays.rows[0]?.ok) await client.query(revenueSql);
      const quarterly = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'portfolio_quarter'
         ) AS ok`,
      );
      const sourceCheck = await client.query<{ def: string | null }>(
        `SELECT pg_get_constraintdef(oid) AS def
         FROM pg_constraint
         WHERE conname = 'client_asset_balances_source_check'`,
      );
      if (!quarterly.rows[0]?.ok || !sourceCheck.rows[0]?.def?.includes('manual')) await client.query(quarterlySql);
      const depositKind = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'client_assets' AND column_name = 'deposit_kind'
         ) AS ok`,
      );
      if (!depositKind.rows[0]?.ok) await client.query(depositKindSql);
      const splitGemel = await client.query<{ ok: boolean }>(
        `SELECT to_regprocedure('public.seed_split_gemel_study_for_current_tenant()') IS NOT NULL AS ok`,
      );
      if (!splitGemel.rows[0]?.ok) await client.query(splitGemelSql);
      const outsideSystem = await client.query<{ ok: boolean }>(
        `SELECT to_regprocedure('public.seed_outside_system_institution_for_current_tenant()') IS NOT NULL AS ok`,
      );
      if (!outsideSystem.rows[0]?.ok) await client.query(outsideSystemSql);
      const nextAction = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'next_action_text'
         ) AS ok`,
      );
      if (!nextAction.rows[0]?.ok) await client.query(nextActionSql);
      const contactKind = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_constraint
           WHERE conname = 'client_activity_kind_check'
             AND pg_get_constraintdef(oid) LIKE '%contact%'
         ) AS ok`,
      );
      if (!contactKind.rows[0]?.ok) await client.query(contactSql);
      const issuanceFee = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'deals' AND column_name = 'issuance_fee_pct'
         ) AS ok`,
      );
      if (!issuanceFee.rows[0]?.ok) await client.query(structuredSql);
      const powerOfAttorney = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'client_assets' AND column_name = 'is_power_of_attorney'
         ) AS ok`,
      );
      if (!powerOfAttorney.rows[0]?.ok) await client.query(powerOfAttorneySql);
      const appointmentKinds = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'client_assets' AND column_name = 'deal_kind_id'
         ) AS ok`,
      );
      if (!appointmentKinds.rows[0]?.ok) await client.query(appointmentKindsSql);
      const reminders = await client.query<{ ok: boolean }>(
        `SELECT (
           EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'remind_on'
           )
           AND to_regclass('public.reminder_dismissals') IS NOT NULL
         ) AS ok`,
      );
      if (!reminders.rows[0]?.ok) await client.query(remindersSql);
      const forgetMistake = await client.query<{ ok: boolean }>(
        `SELECT to_regprocedure('public.forget_mistaken_client_asset(uuid)') IS NOT NULL AS ok`,
      );
      if (!forgetMistake.rows[0]?.ok) await client.query(forgetMistakeSql);
      const followupProspects = await client.query<{ ok: boolean }>(
        `SELECT (
           EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'sales_follow_ups' AND column_name = 'prospect_name'
           )
           AND EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = 'sales_follow_ups'
               AND column_name = 'client_id'
               AND is_nullable = 'YES'
           )
         ) AS ok`,
      );
      if (!followupProspects.rows[0]?.ok) await client.query(followupProspectsSql);
      const trailingPartnerSplit = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'rate_rules' AND column_name = 'trailing_partner_split'
         ) AS ok`,
      );
      if (!trailingPartnerSplit.rows[0]?.ok) await client.query(trailingPartnerSplitSql);
      // 040 drops its temporary fix_* helpers after running. Record presence via
      // schema_migrations so workers do not re-apply the data-fix DO block.
      const fixPortfolioTrailing = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM schema_migrations WHERE filename = '040_fix_portfolio_trailing.sql'
         ) AS ok`,
      );
      if (!fixPortfolioTrailing.rows[0]?.ok) {
        await client.query(fixPortfolioTrailingSql);
        await client.query(
          `INSERT INTO schema_migrations (filename) VALUES ('040_fix_portfolio_trailing.sql')
           ON CONFLICT DO NOTHING`,
        );
      }
      const niyudAsRaise = await client.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM schema_migrations WHERE filename = '041_niyud_as_raise.sql'
         ) AS ok`,
      );
      if (!niyudAsRaise.rows[0]?.ok) {
        await client.query(niyudAsRaiseSql);
        await client.query(
          `INSERT INTO schema_migrations (filename) VALUES ('041_niyud_as_raise.sql')
           ON CONFLICT DO NOTHING`,
        );
      }
      await client.query('SELECT pg_advisory_unlock(842010)');
    } catch (error) {
      await client.query('SELECT pg_advisory_unlock(842010)').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (!/ECONNREFUSED|ENOTFOUND|timeout|getaddrinfo|the database system is/i.test(message)) {
      throw error;
    }
  } finally {
    await pool.end().catch(() => undefined);
  }
}
