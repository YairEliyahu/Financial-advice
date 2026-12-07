import dotenv from 'dotenv';
import { assertNotNeonHost, databaseEnvKeys } from '../../../shared/refuseNeon.js';

let loaded = false;

// DB tests connect only through TEST_DATABASE_URL. dotenv must not be able to
// refill DATABASE_URL or PGHOST from Project/backend/.env, which is Neon.
export function installTestDatabaseEnv(): void {
  if (!loaded) {
    dotenv.config();
    loaded = true;
  }

  const e2eUrl = process.env.E2E_DATABASE_URL?.trim();
  if (e2eUrl) assertNotNeonHost(e2eUrl, 'E2E_DATABASE_URL');

  const testUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
  if (testUrl) assertNotNeonHost(testUrl, 'TEST_DATABASE_URL');
  const appUrl = process.env.TEST_APP_DATABASE_URL?.trim() ?? '';
  if (appUrl) assertNotNeonHost(appUrl, 'TEST_APP_DATABASE_URL');

  // Owner migrates and cleans up. The app pool is the runtime role, matching
  // APP_DATABASE_URL in production.
  process.env.MIGRATION_DATABASE_URL = testUrl;
  if (appUrl) {
    process.env.APP_DATABASE_URL = appUrl;
    process.env.DATABASE_URL = appUrl;
  } else {
    process.env.DATABASE_URL = testUrl;
    delete process.env.APP_DATABASE_URL;
  }
  for (const key of databaseEnvKeys()) {
    if (key === 'DATABASE_URL' || key === 'MIGRATION_DATABASE_URL') continue;
    process.env[key] = '';
  }
}
