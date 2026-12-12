import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNotNeonHost } from '../../shared/refuseNeon.js';

const TENANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const CLIENT = 'בדוי גיוס דצמבר';

function assertSafe(connectionString: string): void {
  assertNotNeonHost(connectionString, 'E2E_DATABASE_URL');
  const databaseName = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  if (!/e2e|test/i.test(databaseName)) {
    throw new Error('E2E_DATABASE_URL database name must include "e2e" or "test"');
  }
  if (databaseName === 'shadow_test') {
    throw new Error('This Playwright fixture must not reset or write the shadow_test database');
  }
}

async function main(): Promise<void> {
  const connectionString = process.env.E2E_DATABASE_URL?.trim();
  if (!connectionString) throw new Error('E2E_DATABASE_URL is required');
  assertSafe(connectionString);
  process.env.DATABASE_URL = connectionString;
  process.env.APP_DATABASE_URL = connectionString;
  process.env.MIGRATION_DATABASE_URL = connectionString;
  process.env.TEST_DATABASE_URL = connectionString;

  const [{ wideBook }, { commitWorkbook, previewWorkbook }, { dashboard }, { closePool }] =
    await Promise.all([
      import('../src/test/wideBook.js'),
      import('../src/modules/clients/bookImport.service.js'),
      import('../src/modules/dashboard/dashboard.service.js'),
      import('../src/db/pool.js'),
    ]);

  const file = await wideBook(
    [
      {
        name: CLIENT,
        signedOn: '05/12/2026',
        gathering: 'כן',
        products: {
          'ניהול תיקים': { company: 'אנליסט', amount: 400000 },
          'פוליסת חיסכון': { company: 'הפניקס', amount: 250000 },
        },
      },
    ],
    { withGatheringColumn: true },
  );

  const preview = await previewWorkbook(TENANT_ID, file);
  if (!preview.canCommit) throw new Error('E2E gathering workbook cannot commit');
  await commitWorkbook(TENANT_ID, file);

  const view = await dashboard(TENANT_ID, 2026, 12, 'month');
  const scope = view.board.kpis.find((kpi) => kpi.id === 'scope')?.value ?? null;
  const trailing = view.board.kpis.find((kpi) => kpi.id === 'trailing')?.value ?? null;
  const newDealsTrailing = view.board.kpis.find((kpi) => kpi.id === 'newDealsTrailing')?.value ?? null;
  const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/e2e/.auth/gathering.json');
  writeFileSync(out, JSON.stringify({ scope, trailing, newDealsTrailing }, null, 2));
  console.log(`gathering dashboard scope=${scope} trailing=${trailing} newDealsTrailing=${newDealsTrailing}`);
  await closePool();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
