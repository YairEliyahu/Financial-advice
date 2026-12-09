import { mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues } from './layout';
import { assertNoLegacyProductName } from './textGuard';

const require = createRequire(path.join(process.cwd(), '../backend/package.json'));
const ExcelJS = require('exceljs') as typeof import('exceljs');

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test.beforeAll(async () => {
  await runDatabaseScript('db/e2eQuarterlyCleanup.ts');
});

test.afterAll(async () => {
  await runDatabaseScript('db/e2eQuarterlyCleanup.ts');
});

async function apiJson<T>(page: Page, url: string, init?: RequestInit): Promise<T> {
  return page.evaluate(
    async ({ url: target, init: request }) => {
      const response = await fetch(target, {
        ...request,
        credentials: 'include',
        headers: { 'content-type': 'application/json', ...(request?.headers ?? {}) },
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json() as Promise<T>;
    },
    { url, init: init ?? null },
  );
}

async function seedPair(page: Page, project: string): Promise<{ updated: string; stale: string }> {
  const updated = `רבעון סינתטי ${project} א`;
  const stale = `רבעון סינתטי ${project} ב`;
  const products = await apiJson<{ products: Array<{ id: string; nameHe: string }> }>(page, '/api/settings/products');
  const institutions = await apiJson<{ institutions: Array<{ id: string; nameHe: string }> }>(page, '/api/settings/institutions');
  const product = products.products.find((item) => item.nameHe === 'חיסכון');
  const institution = institutions.institutions.find((item) => item.nameHe === 'הפניקס');
  if (!product || !institution) throw new Error('חסר מוצר חיסכון או הפניקס בנתוני הבדיקה');

  async function clientWithReadings(name: string, current: boolean): Promise<void> {
    const created = await apiJson<{ client: { id: string } }>(page, '/api/clients', {
      method: 'POST',
      body: JSON.stringify({ fullName: name }),
    });
    const asset = await apiJson<{ asset: { id: string } }>(page, `/api/clients/${created.client.id}/assets`, {
      method: 'POST',
      body: JSON.stringify({
        productId: product!.id,
        institutionId: institution!.id,
        openedOn: '2026-01-01',
        asOf: '2026-06-30',
        balanceAgorot: 1_000_000,
      }),
    });
    await apiJson(page, `/api/assets/${asset.asset.id}/balances`, {
      method: 'POST',
      body: JSON.stringify({ asOf: '2026-09-30', balanceAgorot: 1_080_000 }),
    });
    if (current) {
      await apiJson(page, `/api/assets/${asset.asset.id}/balances`, {
        method: 'POST',
        body: JSON.stringify({ asOf: '2026-10-15', balanceAgorot: 1_120_000 }),
      });
    }
  }

  await clientWithReadings(updated, true);
  await clientWithReadings(stale, false);
  return { updated, stale };
}

test('quarterly task, client chart, and balance import', async ({ page }, info) => {
  await page.goto('/clients');
  const names = await seedPair(page, info.project.name);
  await page.goto('/tasks?due=today');
  const task = page.getByRole('link', { name: /עדכון תיקים – רבעון/ });
  await expect(task).toBeVisible();
  await expect(page.getByText(/עודכנו \d+ מתוך \d+ לקוחות/).first()).toBeVisible();
  await page.screenshot({ path: path.join('test-results', `quarterly-task-${info.project.name}.png`), fullPage: true });
  await task.click();
  await expect(page).toHaveURL(/\/import/);
  await expect(page.getByRole('heading', { name: 'ייבוא לקוחות' })).toBeVisible();

  await page.goto('/clients');
  await page.locator('#client-search').fill(names.stale);
  const staleRow = page.locator('tr', { hasText: names.stale });
  await expect(staleRow.getByText('לא עודכן ברבעון')).toBeVisible();
  await page.locator('#client-search').fill(names.updated);
  const updatedRow = page.locator('tr', { hasText: names.updated });
  await expect(updatedRow.getByText('לא עודכן ברבעון')).toHaveCount(0);
  await page.getByRole('button', { name: 'לא עודכן ברבעון', exact: true }).click();
  await page.locator('#client-search').fill(`רבעון סינתטי ${info.project.name}`);
  await expect(page.getByRole('button', { name: names.stale })).toBeVisible();
  await expect(page.getByRole('button', { name: names.updated })).toHaveCount(0);
  await page.screenshot({ path: path.join('test-results', `quarterly-clients-${info.project.name}.png`), fullPage: true });

  await page.getByRole('button', { name: 'לא עודכן ברבעון', exact: true }).click();
  await page.locator('#client-search').fill(names.updated);
  await updatedRow.getByRole('button', { name: 'פרטים' }).first().click();
  const card = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(card.getByText('יתרה לאורך זמן')).toBeVisible();
  await expect(card.getByText(/שינוי מהרבעון הקודם/)).toBeVisible();
  await card.getByRole('button', { name: 'עדכן יתרות' }).click();
  await expect(card.getByText('שדה ריק נשאר בלי שינוי')).toBeVisible();
  await page.screenshot({ path: path.join('test-results', `quarterly-card-${info.project.name}.png`), fullPage: true });
  const issues = await collectLayoutIssues(page, { tapTargets: info.project.name === 'iphone' });
  expect(formatLayoutIssues(issues), formatLayoutIssues(issues)).toBe('');

  await page.goto('/import');
  await expect(page.getByRole('heading', { name: 'ייבוא לקוחות' })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ייצא יתרות נוכחיות' }).click();
  const download = await downloadPromise;
  const dir = await mkdtemp(path.join(tmpdir(), 'balances-'));
  const exported = path.join(dir, 'balances.xlsx');
  await download.saveAs(exported);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(exported);
  const sheet = workbook.worksheets[0];
  expect(sheet?.views[0]).toMatchObject({ rightToLeft: true });
  let target = 0;
  sheet?.eachRow((row, rowNumber) => {
    if (row.getCell(1).text === names.stale) target = rowNumber;
  });
  expect(target).toBeGreaterThan(1);
  if (!sheet) throw new Error('missing sheet');
  sheet.getRow(target).getCell(8).value = 20000;
  const changed = path.join(dir, 'changed.xlsx');
  await writeFile(changed, Buffer.from(await workbook.xlsx.writeBuffer()));
  await page.locator('#workbook').setInputFiles(changed);
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();
  await expect(page.getByText('שינוי של יותר מ-30%')).toBeVisible();
  await expect(page.getByRole('button', { name: 'אשר ייבוא' })).toBeEnabled();
  await page.screenshot({ path: path.join('test-results', `quarterly-import-${info.project.name}.png`), fullPage: true });
  await page.getByRole('button', { name: 'אשר ייבוא' }).click();
  await expect(page.getByRole('heading', { name: 'היתרות עודכנו' })).toBeVisible();
  await expect(page.getByText(/עודכנו \d+ מתוך \d+ לקוחות/)).toBeVisible();
});
