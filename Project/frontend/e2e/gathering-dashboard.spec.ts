import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { formatDashboardIls } from '../lib/format';
import { runDatabaseScript } from './db';
import { viewportFor } from './layout';

test.beforeAll(async () => {
  await runDatabaseScript('db/e2eWideGathering.ts');
});

test('dashboard shows imported new-gathering scope and trailing', async ({ page }, info) => {
  const saved = JSON.parse(await readFile(path.join('e2e/.auth/gathering.json'), 'utf8')) as {
    scope: number;
    trailing: number;
    newDealsTrailing: number;
  };
  const viewport = viewportFor(info.project.name);
  const width = viewport.width;
  await page.setViewportSize(viewport);
  await page.goto('/dashboard?month=2026-12');
  const scopeTile = page.locator('article', { has: page.getByRole('heading', { name: 'עמלת היקף', exact: true }) });
  const trailingTile = page.locator('article', { has: page.getByRole('heading', { name: 'הכנסה חודשית מנפרעים', exact: true }) });
  const newTrailingTile = page.locator('article', { has: page.getByRole('heading', { name: 'עמלת נפרעים', exact: true }) });
  expect(saved.scope).toBeGreaterThan(0);
  expect(saved.trailing).toBeGreaterThan(0);
  expect(saved.newDealsTrailing).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: 'סך הכנסות החודש' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'סך הכנסות', exact: true })).toHaveCount(0);
  await expect(scopeTile).toContainText(formatDashboardIls(saved.scope));
  await expect(trailingTile).toContainText(formatDashboardIls(saved.trailing));
  await expect(newTrailingTile).toContainText(formatDashboardIls(saved.newDealsTrailing));
  await expect(newTrailingTile).toContainText('ממתין בעסקאות');
  await newTrailingTile.getByRole('button', { name: 'פירוט חישוב עמלת נפרעים' }).click();
  const breakdown = page.getByRole('dialog', { name: 'עמלת נפרעים' });
  await expect(breakdown).toContainText('נקלט החודש');
  await expect(breakdown).toContainText('סה״כ');
  await expect(breakdown).toContainText('הסכום בכרטיס הוא סכום השורות האלה');
  await expect(breakdown).toContainText('הסכום הזה לא נוסף לנקלט');
  await page.keyboard.press('Escape');
  await newTrailingTile.getByRole('button', { name: 'איך זה מחושב' }).first().click();
  await expect(page.getByRole('dialog')).toContainText(
    'עמלת הנפרעים החודשית נטו מגיוסים חדשים שנקלטו בתקופה הנבחרת. סכום זה כבר כלול אוטומטית גם ב\'הכנסה חודשית מנפרעים\'.',
  );
  await page.keyboard.press('Escape');
  await trailingTile.getByRole('button', { name: 'איך זה מחושב' }).first().click();
  await expect(page.getByRole('dialog')).toContainText('עמלת נפרעים מציגה רק את החלק של הגיוסים החדשים');
  await expect(page.getByRole('dialog')).toContainText('כבר כלול כאן');
  await page.keyboard.press('Escape');
  const shot = path.join('e2e/screenshots', `gathering-dashboard-${width}.png`);
  await page.screenshot({ path: shot, fullPage: true });
  await info.attach(`dashboard-${width}`, { path: shot, contentType: 'image/png' });
});
