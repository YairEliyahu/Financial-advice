import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type FullConfig } from '@playwright/test';
import { runDatabaseScript } from './db';

const authDir = path.join(process.cwd(), 'e2e/.auth');
const statePath = path.join(authDir, 'state.json');

async function waitFor(url: string): Promise<void> {
  const deadline = Date.now() + 180_000;
  let last = 'not started';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      last = `${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : 'fetch failed';
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${url} (${last})`);
}

export default async function globalSetup(config: FullConfig): Promise<void> {
  await runDatabaseScript('db/e2ePrepare.ts');
  const apiOrigin = `http://127.0.0.1:${process.env.E2E_API_PORT?.trim() || '4100'}`;
  const baseURL = config.projects[0]?.use.baseURL ?? `http://127.0.0.1:${process.env.E2E_FRONTEND_PORT?.trim() || '3100'}`;
  await waitFor(baseURL);
  await waitFor(`${apiOrigin}/health`);

  const seed = JSON.parse(await readFile(path.join(authDir, 'seed.json'), 'utf8')) as { phone: string; password: string };
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('request', (request) => {
    const url = request.url();
    const firstParty = url.startsWith(`${baseURL}/api/`);
    const apiHost = url.startsWith(`${apiOrigin}/`);
    if (url.includes('/api/') && !firstParty && !apiHost) {
      throw new Error(`Refusing an API call outside the e2e server: ${url}`);
    }
  });
  await page.goto(baseURL);
  await page.locator('#phone').fill(seed.phone);
  await page.locator('#password').fill(seed.password);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await page.waitForURL('**/dashboard');
  await page.context().storageState({ path: statePath });
  await browser.close();
}

export const storageStatePath = statePath;
