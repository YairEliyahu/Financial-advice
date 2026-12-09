import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test.afterAll(async () => {
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
});

async function realisticWideFile(): Promise<string> {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(path.join(tmpdir(), 'import-progress-'));
  const file = path.join(dir, 'synthetic-realistic.xlsx');
  await runDatabaseScript('src/test/writeRealisticWideBook.cli.ts', [file]);
  return file;
}

async function withHeaders(page: Page, extra: Record<string, string>): Promise<void> {
  await page.setExtraHTTPHeaders(extra);
}

test('wide import blocks the page, streams progress, and summarizes the book', async ({ page }, info) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
  await withHeaders(page, { 'x-import-pace-ms': '40' });
  await page.goto('/import');
  await page.locator('#workbook').setInputFiles(await realisticWideFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();

  const dialog = page.getByRole('dialog', { name: 'הייבוא רץ' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('progressbar')).toBeVisible();
  await expect(page.locator('.shell')).toHaveAttribute('inert', '');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'סגור' })).toHaveCount(0);
  await page.screenshot({ path: path.join('test-results', `import-progress-${info.project.name}.png`) });

  await expect(page.getByTestId('import-format')).toHaveText('זוהה: קובץ תיק לקוחות');
  const previewLog = (await page.getByTestId('import-progress-log').textContent()) ?? '';
  expect(previewLog.indexOf('קורא את הקובץ')).toBeGreaterThanOrEqual(0);
  expect(previewLog.indexOf('בודק שורות')).toBeGreaterThan(previewLog.indexOf('קורא את הקובץ'));

  await page.getByRole('button', { name: 'אשר ייבוא' }).click();
  const bar = page.getByRole('progressbar');
  await expect(bar).toBeVisible();
  await expect.poll(async () => bar.getAttribute('aria-valuenow')).not.toBe('0');
  await page.screenshot({ path: path.join('test-results', `import-progress-commit-${info.project.name}.png`) });
  const summary = page.getByRole('dialog', { name: 'סיכום ייבוא' });
  await expect(summary).toBeVisible();
  await expect(summary).toContainText('2,050,000');
  await expect(summary).toContainText('3,050.85');
  await expect(summary).toContainText('3,813.56');
  await expect(summary.getByRole('link', { name: 'לדאשבורד' })).toBeVisible();
  await expect(summary.getByRole('link', { name: 'ללקוחות' })).toBeVisible();
  await expect(summary.getByRole('button', { name: 'הורד סיכום (PDF)' })).toBeVisible();
  const commitLog = (await page.getByTestId('import-progress-log').textContent()) ?? '';
  const at = (label: string) => commitLog.indexOf(label);
  expect(at('קורא את הקובץ')).toBeGreaterThanOrEqual(0);
  expect(at('בודק שורות')).toBeGreaterThan(at('קורא את הקובץ'));
  expect(at('שומר לקוחות')).toBeGreaterThan(at('בודק שורות'));
  expect(at('שומר מוצרים')).toBeGreaterThan(at('שומר לקוחות'));
  expect(at('יוצר עסקאות גיוס חדש')).toBeGreaterThan(at('שומר מוצרים'));
  expect(at('מעדכן דאשבורד')).toBeGreaterThan(at('יוצר עסקאות גיוס חדש'));
  await page.screenshot({ path: path.join('test-results', `import-summary-${info.project.name}.png`) });

  const downloadPromise = page.waitForEvent('download');
  await summary.getByRole('button', { name: 'הורד סיכום (PDF)' }).click();
  expect((await downloadPromise).suggestedFilename()).toContain('.pdf');
});

test('a failure while saving products rolls the import back', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eDeleteWideImport.ts');
  await withHeaders(page, { 'x-import-fail-after': 'products:1' });
  await page.goto('/import');
  await page.locator('#workbook').setInputFiles(await realisticWideFile());
  await page.getByRole('button', { name: 'הצג תצוגה מקדימה' }).click();
  await expect(page.getByTestId('import-format')).toHaveText('זוהה: קובץ תיק לקוחות');
  await page.getByRole('button', { name: 'אשר ייבוא' }).click();
  const failed = page.getByRole('dialog');
  await expect(failed).toContainText('שום דבר לא נשמר, אפשר לנסות שוב');
  await expect(failed.getByRole('button', { name: 'נסו שוב' })).toBeVisible();
  await page.goto('/clients');
  await page.locator('#client-search').fill('סינתטי פניקס');
  await expect(page.getByRole('cell', { name: 'סינתטי פניקס' })).toHaveCount(0);
});
