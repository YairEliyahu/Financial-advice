import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { formatDashboardIls } from '../lib/format';
import { runDatabaseScript } from './db';

test.beforeAll(async () => {
  await runDatabaseScript('db/e2eWideGathering.ts');
});

test('dashboard shows imported new-gathering scope and trailing', async ({ page }, info) => {
  const saved = JSON.parse(await readFile(path.join('e2e/.auth/gathering.json'), 'utf8')) as { scope: number; trailing: number };
  const width = info.project.name === 'iphone' ? 390 : 1440;
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.goto('/dashboard?month=2026-12');
  const scopeTile = page.locator('article', { has: page.getByRole('heading', { name: 'עמלת היקף', exact: true }) });
  const trailingTile = page.locator('article', { has: page.getByRole('heading', { name: 'הכנסה חודשית מנפרעים', exact: true }) });
  expect(saved.scope).toBeGreaterThan(0);
  expect(saved.trailing).toBeGreaterThan(0);
  await expect(scopeTile).toContainText(formatDashboardIls(saved.scope));
  await expect(trailingTile).toContainText(formatDashboardIls(saved.trailing));
  const shot = path.join('e2e/screenshots', `gathering-dashboard-${width}.png`);
  await page.screenshot({ path: shot, fullPage: true });
  await info.attach(`dashboard-${width}`, { path: shot, contentType: 'image/png' });
});
