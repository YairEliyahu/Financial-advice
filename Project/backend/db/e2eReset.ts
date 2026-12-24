import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';

const here = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('E2E_DATABASE_URL is required');
  }
  assertNotNeonHost(connectionString, 'E2E_DATABASE_URL');
  const databaseName = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (!/e2e|test/i.test(databaseName)) {
    throw new Error('Refusing to reset a database whose name does not include e2e or test');
  }
  process.env.DATABASE_URL = connectionString;

  const seed = JSON.parse(readFileSync(path.resolve(here, '../../frontend/e2e/.auth/seed.json'), 'utf8')) as {
    legacyDealId: string;
    tenantId: string;
  };
  const { closePool } = await import('../src/db/pool.js');
  const { withTenantTransaction } = await import('../src/db/transaction.js');

  await withTenantTransaction(seed.tenantId, async (db) => {
    await db.query(`DELETE FROM feedback_notes`);
    await db.query(`DELETE FROM expected_deals`);
    await db.query(`DELETE FROM sales_follow_ups`);
    await db.query(`DELETE FROM monthly_targets`);
    await db.query(`DELETE FROM commission_lines WHERE kind = 'clawback'`);
    await db.query(`DELETE FROM commission_lines`);
    await db.query(`DELETE FROM financial_events`);
    await db.query(`DELETE FROM deals WHERE id <> $1`, [seed.legacyDealId]);
    await db.query(`DELETE FROM tasks`);
    await db.query(`DELETE FROM client_asset_balances`);
    await db.query(`DELETE FROM client_assets`);
    await db.query(`DELETE FROM client_import_lines WHERE client_id IN (SELECT id FROM clients WHERE full_name NOT IN ('לקוח בדיקה 1', 'לקוח בדיקה 2', 'רותי חיפוש', 'יוסי יום הולדת'))`);
    await db.query(`DELETE FROM client_activity WHERE client_id IN (SELECT id FROM clients WHERE full_name NOT IN ('לקוח בדיקה 1', 'לקוח בדיקה 2', 'רותי חיפוש', 'יוסי יום הולדת'))`);
    await db.query(`DELETE FROM clients WHERE full_name NOT IN ('לקוח בדיקה 1', 'לקוח בדיקה 2', 'רותי חיפוש', 'יוסי יום הולדת')`);
    await db.query(`DELETE FROM client_activity`);
    await db.query(
      `UPDATE clients
       SET last_contact_on = NULL,
           next_contact_on = NULL,
           next_action_text = NULL,
           next_action_date = NULL,
           archived_at = NULL,
           archive_reason = NULL,
           left_on = NULL,
           needs_review = false,
           review_reason = NULL,
           status = 'ACTIVE'
       WHERE full_name IN ('לקוח בדיקה 1', 'לקוח בדיקה 2', 'רותי חיפוש', 'יוסי יום הולדת')`,
    );
    await db.query(
      `UPDATE deals
       SET deal_status = 'SUBMITTED', reconciliation_status = 'PENDING_INTAKE'
       WHERE id = $1`,
      [seed.legacyDealId],
    );
  });

  console.log('E2E fixture data reset. Session and legacy deal kept.');
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
