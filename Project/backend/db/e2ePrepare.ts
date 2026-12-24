import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const LEGACY_DEAL_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
const PHONE = '0501111111';
const PASSWORD = 'E2e-test-pass';

const here = path.dirname(fileURLToPath(import.meta.url));

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days)).toISOString().slice(0, 10);
}

function assertSafeDatabase(connectionString: string): void {
  assertNotNeonHost(connectionString, 'E2E_DATABASE_URL');
  const envPath = path.join(here, '../.env');
  let devUrl = '';
  try {
    const envFile = readFileSync(envPath, 'utf8');
    const match = envFile.match(/^DATABASE_URL=(.*)$/m);
    devUrl = match?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '';
  } catch {
    devUrl = '';
  }
  if (devUrl && devUrl === connectionString.trim()) {
    throw new Error('E2E_DATABASE_URL must not be the Project/backend/.env database');
  }
  const databaseName = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (!/e2e|test/i.test(databaseName)) {
    throw new Error('E2E_DATABASE_URL database name must include "e2e" or "test"');
  }
}

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('E2E_DATABASE_URL is required');
  }
  assertSafeDatabase(connectionString);
  process.env.DATABASE_URL = connectionString;

  const [{ applyDatabase }, { hashPassword, normalizePhone }, { closePool }, { withTenantTransaction }] = await Promise.all([
    import('./apply.js'),
    import('../src/modules/auth/password.js'),
    import('../src/db/pool.js'),
    import('../src/db/transaction.js'),
  ]);

  const admin = new pg.Client({ connectionString });
  await admin.connect();
  await admin.query('DROP SCHEMA IF EXISTS public CASCADE');
  await admin.query('CREATE SCHEMA public');
  await admin.query('GRANT ALL ON SCHEMA public TO public');
  await admin.end();

  const { getPool } = await import('../src/db/pool.js');
  await applyDatabase(getPool());

  const passwordHash = await hashPassword(PASSWORD);
  const phone = normalizePhone(PHONE);

  await withTenantTransaction(TENANT_ID, async (db) => {
    await db.query(
      `INSERT INTO tenants (id, name, monthly_recruitment_target, annual_recruitment_target)
       VALUES ($1, $2, 0, 0)`,
      [TENANT_ID, 'בדיקות אוטומטיות'],
    );
    await db.query(
      `INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`,
      [USER_ID, TENANT_ID, phone, passwordHash],
    );
    await db.query(
      `INSERT INTO agreement_versions (
         id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate,
         meeting_quota, meeting_cost, vehicle_credit
       ) VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50, 10, 0, 0)`,
      [crypto.randomUUID(), TENANT_ID],
    );
    const makers = [
      ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
      ['הפניקס', 'INSURANCE'],
      ['כלל', 'INSURANCE'],
      ['הכשרה', 'INSURANCE'],
    ];
    for (const [name, type] of makers) {
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`,
        [crypto.randomUUID(), TENANT_ID, name, type],
      );
    }
    await db.query(`SELECT seed_settings_for_current_tenant()`);
    await db.query(`SELECT seed_target_groups_for_current_tenant()`);
    await db.query(`SELECT seed_client_review_patterns_for_current_tenant()`);
    await db.query(`SELECT seed_task_kinds_for_current_tenant()`);

    const clientIds: string[] = [];
    for (const name of ['לקוח בדיקה 1', 'לקוח בדיקה 2']) {
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO clients (tenant_id, full_name, normalized_name, status, needs_review)
         VALUES ($1, $2, $2, 'ACTIVE', false)
         RETURNING id`,
        [TENANT_ID, name],
      );
      clientIds.push(inserted.rows[0]!.id);
    }

    const phoenix = await db.query<{ id: string }>(
      `SELECT id FROM manufacturers WHERE name_he = 'הפניקס' AND tenant_id = $1 LIMIT 1`,
      [TENANT_ID],
    );
    await db.query(
      `INSERT INTO deals (
         id, tenant_id, client_id, manufacturer_id, product_type, deal_date,
         expected_amount, expected_gross_scope, expected_net_scope, expected_gross_monthly_ongoing,
         deal_status, reconciliation_status, calculation_snapshot
       ) VALUES (
         $1, $2, $3, $4, 'SAVINGS', '2020-06-01',
         1234.56, 100.00, 38.14, 10.00,
         'SUBMITTED', 'PENDING_INTAKE', NULL
       )`,
      [LEGACY_DEAL_ID, TENANT_ID, clientIds[0], phoenix.rows[0]!.id],
    );
  });

  process.env.ID_ENCRYPTION_KEY = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';
  const [{ applyLiorAnswers }, { copySplitGemelStudy, copyInvestmentGemelScope }, { jerusalemToday }, { encryptIdNumber, idNumberBlindIndex }] = await Promise.all([
    import('../src/modules/settings/liorAnswers.ts'),
    import('../src/modules/settings/advisorRates.ts'),
    import('../src/modules/dashboard/dates.ts'),
    import('../src/modules/clients/idNumber.ts'),
  ]);
  await withTenantTransaction(TENANT_ID, async (db) => {
    await applyLiorAnswers(db, TENANT_ID, jerusalemToday());
    await copySplitGemelStudy(db, null);
    await copyInvestmentGemelScope(db, null);
    const encrypted = encryptIdNumber('123456782');
    const hash = idNumberBlindIndex('123456782');
    await db.query(
      `INSERT INTO clients (
         tenant_id, full_name, normalized_name, status,
         id_number_iv, id_number_ciphertext, id_number_auth_tag, id_number_hash
       ) VALUES ($1, 'רותי חיפוש', 'רותי חיפוש', 'ACTIVE', $2, $3, $4, $5)`,
      [TENANT_ID, encrypted.iv, encrypted.ciphertext, encrypted.authTag, hash],
    );
    const product = await db.query<{ id: string }>(`SELECT id FROM products WHERE name_he = 'חיסכון' AND tenant_id = $1 LIMIT 1`, [TENANT_ID]);
    const phoenixRow = await db.query<{ id: string }>(`SELECT id FROM manufacturers WHERE name_he = 'הפניקס' AND tenant_id = $1 LIMIT 1`, [TENANT_ID]);
    const clal = await db.query<{ id: string }>(`SELECT id FROM manufacturers WHERE name_he = 'כלל' AND tenant_id = $1 LIMIT 1`, [TENANT_ID]);
    const ruth = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name = 'רותי חיפוש' LIMIT 1`);
    const first = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name = 'לקוח בדיקה 1' LIMIT 1`);
    const second = await db.query<{ id: string }>(`SELECT id FROM clients WHERE full_name = 'לקוח בדיקה 2' LIMIT 1`);
    const productId = product.rows[0]?.id;
    const phoenixId = phoenixRow.rows[0]?.id;
    if (!productId || !phoenixId || !clal.rows[0] || !ruth.rows[0] || !first.rows[0] || !second.rows[0]) {
      throw new Error('E2E_CATALOG');
    }
    await db.query(
      `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
       VALUES ($1, $2, $3, $4, true, '2026-01-01'),
              ($1, $5, $3, $4, true, '2026-01-01'),
              ($1, $6, $3, $7, true, '2026-01-01')`,
      [TENANT_ID, first.rows[0].id, productId, phoenixId, ruth.rows[0].id, second.rows[0].id, clal.rows[0].id],
    );
    const occurs = addDays(jerusalemToday(), 2);
    await db.query(
      `INSERT INTO clients (tenant_id, full_name, normalized_name, status, phone, birth_date, needs_review)
       VALUES ($1, 'יוסי יום הולדת', 'יוסי יום הולדת', 'ACTIVE', '0503334455', $2, false)`,
      [TENANT_ID, `1984-${occurs.slice(5)}`],
    );
  });

  const authDir = path.resolve(here, '../../frontend/e2e/.auth');
  mkdirSync(authDir, { recursive: true });
  writeFileSync(
    path.join(authDir, 'seed.json'),
    JSON.stringify({ phone: PHONE, password: PASSWORD, legacyDealId: LEGACY_DEAL_ID, tenantId: TENANT_ID }, null, 2),
  );
  console.log('E2E database migrated and seeded with synthetic tenant data.');
  await closePool();
}

main().catch(async (error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
