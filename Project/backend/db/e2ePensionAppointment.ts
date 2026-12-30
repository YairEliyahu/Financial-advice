import pg from 'pg';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) throw new Error('E2E_DATABASE_URL is required');
  assertNotNeonHost(connectionString, 'E2E_DATABASE_URL');
  const policyNumber = process.argv[2]?.trim();
  if (!policyNumber) throw new Error('Usage: e2ePensionAppointment.ts <policyNumber>');

  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    const updated = await client.query(
      `UPDATE client_assets a
       SET deal_kind_id = k.id
       FROM deal_kinds k
       WHERE a.policy_number = $1
         AND k.tenant_id = a.tenant_id
         AND k.name_he = 'מינוי סוכן'
       RETURNING a.id`,
      [policyNumber],
    );
    if (updated.rowCount !== 1) {
      throw new Error(`Expected one pension asset for ${policyNumber}, got ${updated.rowCount}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
