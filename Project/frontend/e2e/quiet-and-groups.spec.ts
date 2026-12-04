import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';
import { runDatabaseScript } from './db';

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

test('no-contact chips and grouped holdings', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  await runDatabaseScript('db/e2eQuietContacts.ts');
  await page.goto('/clients');
  await expect(page.getByRole('button', { name: 'ללא קשר 3 חודשים' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'ללא קשר חצי שנה' })).toBeVisible();

  await tap(page.getByRole('button', { name: 'ללא קשר 3 חודשים' }));
  await expect(page.getByText('לקוח בדיקה 2')).toBeVisible();
  await expect(page.getByText('לקוח בדיקה 1')).toHaveCount(0);

  await tap(page.getByRole('button', { name: 'ללא קשר חצי שנה' }));
  await expect(page.getByText('לקוח בדיקה 2')).toBeVisible();
  await expect(page.getByText('לקוח בדיקה 1')).toHaveCount(0);

  const row = page.locator('tr', { hasText: 'לקוח בדיקה 2' });
  await tap(row.getByRole('button', { name: 'פרטים' }));
  const dialog = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  const company = dialog.locator('section.holding-company');
  await expect(company.locator('h4').first()).toContainText('כלל');
  await expect(company.locator('h4').first()).toContainText('50,000.00');
  await expect(company.locator('h4').first()).toContainText('100%');
  await expect(company.getByText('חיסכון').first()).toBeVisible();

  const axe = await new AxeBuilder({ page }).include('.drawer').exclude('nextjs-portal').analyze();
  const violations = axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
  expect(violations.map((item) => item.id)).toEqual([]);
});
