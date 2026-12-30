import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { assertNotNeonHost, databaseEnvKeys } from '../shared/refuseNeon';

const here = process.cwd();
const e2eDatabaseUrl = process.env.E2E_DATABASE_URL?.trim();
if (!e2eDatabaseUrl) {
  throw new Error('Set E2E_DATABASE_URL to a dedicated test database before running Playwright. It must not be the dev database.');
}
assertNotNeonHost(e2eDatabaseUrl, 'E2E_DATABASE_URL');

const frontendPort = process.env.E2E_FRONTEND_PORT?.trim() || '3100';
const apiPort = process.env.E2E_API_PORT?.trim() || '4100';
const frontendOrigin = `http://127.0.0.1:${frontendPort}`;
const apiOrigin = `http://127.0.0.1:${apiPort}`;
// Production server is the default so Fast Refresh cannot reload mid-test.
// E2E_DEV=1 keeps `next dev` for local debugging only.
const devFrontend = process.env.E2E_DEV === '1';
const storageState = path.join(here, 'e2e/.auth/state.json');
const testEncryptionKey = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';

function childEnv(port: string, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value === undefined ||
      key === 'PORT' ||
      key === 'DATABASE_URL' ||
      key === 'APP_DATABASE_URL' ||
      databaseEnvKeys().includes(key)
    ) {
      continue;
    }
    env[key] = value;
  }
  return {
    ...env,
    ...extra,
    PORT: port,
    DATABASE_URL: e2eDatabaseUrl!,
    ID_ENCRYPTION_KEY: testEncryptionKey,
  };
}

const desktopUse = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1440, height: 900 },
  locale: 'he-IL',
  timezoneId: 'Asia/Jerusalem',
  storageState,
  baseURL: frontendOrigin,
};

const laptopUse = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1280, height: 720 },
  locale: 'he-IL',
  timezoneId: 'Asia/Jerusalem',
  storageState,
  baseURL: frontendOrigin,
};

const iphoneUse = {
  ...devices['iPhone 13'],
  locale: 'he-IL',
  timezoneId: 'Asia/Jerusalem',
  storageState,
  baseURL: frontendOrigin,
};

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts/,
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: 'test-results',
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report' }],
  ],
  use: {
    baseURL: frontendOrigin,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'he-IL',
    timezoneId: 'Asia/Jerusalem',
    reducedMotion: 'reduce',
  },
  projects: [
    {
      name: 'desktop',
      use: desktopUse,
    },
    {
      name: 'laptop',
      dependencies: process.env.E2E_SKIP_PROJECT_DEPS ? [] : ['desktop'],
      use: laptopUse,
    },
    {
      name: 'iphone',
      dependencies: process.env.E2E_SKIP_PROJECT_DEPS ? [] : ['laptop'],
      use: iphoneUse,
    },
  ],
  webServer: [
    {
      command: 'npm run start',
      cwd: path.join(here, '../backend'),
      url: `${apiOrigin}/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      env: childEnv(apiPort, {
        HOST: '127.0.0.1',
        FRONTEND_ORIGIN: frontendOrigin,
        COOKIE_SECURE: 'false',
        COOKIE_SAMESITE: 'lax',
        // Runtime queries use shadow_app. Keep a password (CI uses shadow_app:shadow_app);
        // a username-only URL makes pg SCRAM fail with "password must be a string".
        APP_DATABASE_URL: (() => {
          const url = new URL(e2eDatabaseUrl);
          url.username = 'shadow_app';
          url.password = url.password || 'shadow_app';
          return url.toString();
        })(),
        E2E_IMPORT_FAIL: '1',
      }),
    },
    {
      command: devFrontend
        ? `npx next dev --hostname 127.0.0.1 --port ${frontendPort}`
        : `npx next build && npx next start --hostname 127.0.0.1 --port ${frontendPort}`,
      cwd: here,
      url: frontendOrigin,
      timeout: devFrontend ? 180_000 : 300_000,
      reuseExistingServer: false,
      env: childEnv(frontendPort, {
        NEXT_PUBLIC_API_URL: apiOrigin,
        BACKEND_API_URL: apiOrigin,
        PLAYWRIGHT: '1',
        NEXT_DIST_DIR: '.next-e2e',
      }),
    },
  ],
});
