import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

function countDashboardGets(page: Page): { current: () => number } {
  let count = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && request.url().includes('/api/dashboard')) count += 1;
  });
  return { current: () => count };
}

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

test('dashboard stays cached across clients and refreshes after a saved deal', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  const dashboardGets = countDashboardGets(page);
  const firstDashboard = page.waitForResponse(
    (response) => response.request().method() === 'GET' && response.url().includes('/api/dashboard') && response.status() === 200,
  );
  await page.goto('/dashboard');
  const board = (await (await firstDashboard).json()) as {
    board?: { charts?: { income?: Array<{ trailing: number; scope: number }> }; kpis?: Array<{ tier: string }> };
  };
  const income = board.board?.charts?.income ?? [];
  expect(income).toHaveLength(12);
  expect(board.board?.kpis?.filter((item) => item.tier === 'primary')).toHaveLength(5);
  for (const label of ['נכסים בניהול', 'גיוס נטו החודש', 'צפי עמלות היקף', 'צפי תוספת נפרעים חודשית', 'סה״כ צפי תגמול שותף']) {
    await expect(page.getByText(label).first()).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'הכנסה חודשית איך זה מחושב' })).toBeVisible();
  const painted = income.some((point) => point.trailing !== 0 || point.scope !== 0);
  await expect(page.locator('.stack-chart .stack-col')).toHaveCount(painted ? 12 : 0);
  const cached = dashboardGets.current();
  expect(cached).toBeGreaterThan(0);

  await page.locator('a[href="/clients"]').locator('visible=true').first().click();
  await expect(page).toHaveURL(/\/clients/);
  await page.locator('a[href="/dashboard"]').locator('visible=true').first().click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByText('נכסים בניהול').first()).toBeVisible();
  expect(dashboardGets.current()).toBe(cached);

  await page.goto('/deals');
  const form = page.locator('form.card');
  await tap(form.getByRole('button', { name: 'הפקדה חד-פעמית (כולל ניוד)' }));
  await fillDateById(page, 'dealDate', '2026-12-02');
  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await form.locator('#expectedAmount').fill('1000000');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  await expect(page.locator('article.card', { hasText: '02/12/2026' }).getByText('3,813.56').first()).toBeVisible();

  await page.goto('/dashboard');
  await expect(page.getByText('נכסים בניהול').first()).toBeVisible();
  expect(dashboardGets.current()).toBeGreaterThan(cached);
});
