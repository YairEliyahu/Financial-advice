import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

const api = '';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function rename(page: Page, from: string, to: string): Promise<void> {
  await page.locator('tr', { hasText: from }).getByRole('button', { name: from }).click({ timeout: 8000 });
  const name = page.getByRole('textbox', { name: 'עריכת שם' });
  await name.evaluate((el, value) => {
    if (!(el instanceof HTMLInputElement)) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.blur();
  }, to, { timeout: 8000 });
}

async function apiJson<T>(page: Page, path: string, init?: RequestInit): Promise<T> {
  return page.evaluate(
    async ({ url, init: request }) => {
      const response = await fetch(url, {
        ...request,
        credentials: 'include',
        headers: { 'content-type': 'application/json', ...(request?.headers ?? {}) },
      });
      if (!response.ok) throw new Error(await response.text());
      return response.json() as Promise<T>;
    },
    { url: `${api}${path}`, init: init ?? null },
  );
}

test('edited and archived clients show up on the list and the dashboard without a reload', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  await page.goto('/dashboard');
  const listed = await apiJson<{ clients: Array<{ id: string; fullName: string }> }>(page, '/api/clients?pageSize=100');
  const first = listed.clients.find((client) => client.fullName === 'לקוח בדיקה 1');
  const second = listed.clients.find((client) => client.fullName === 'לקוח בדיקה 2');
  if (!first || !second) throw new Error('seed clients are missing');
  try {
  await page.goto('/clients');
  await rename(page, 'לקוח בדיקה 1', 'לקוח עודכן');
  await expect(page.getByRole('button', { name: 'לקוח עודכן' })).toBeVisible();

  await page.goto('/dashboard');
  await expect(page.getByText('לקוח עודכן').first()).toBeVisible();

  await page.goto('/clients');
  await rename(page, 'לקוח עודכן', 'לקוח בדיקה 1');
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toBeVisible();

  const summary = page.locator('.summary');
  const before = Number((await summary.innerText()).match(/(\d+)/)?.[1] ?? '0');
  const secondRow = page.getByRole('button', { name: 'לקוח בדיקה 2', exact: true }).locator('xpath=ancestor::tr[1]');
  await secondRow.getByRole('button', { name: 'עוד פעולות', exact: true }).click();
  await secondRow.getByRole('menuitem', { name: 'מחיקת לקוח' }).click();
  await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 2', exact: true })).toHaveCount(0);
  await expect(summary).toContainText(`${before - 1} לקוחות`);

  await page.getByRole('button', { name: 'לקוחות שנמחקו' }).click();
  const archived = page.getByRole('button', { name: 'לקוח בדיקה 2', exact: true }).locator('xpath=ancestor::tr[1]');
  await archived.getByRole('button', { name: 'שחזור' }).first().click();
  await page.getByRole('button', { name: 'לקוחות שנמחקו' }).click();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 2', exact: true })).toBeVisible();
  await expect(summary).toContainText(`${before} לקוחות`);
  } finally {
    await page.evaluate(
      async ({ firstId, secondId, origin }) => {
        await fetch(`${origin}/api/clients/${firstId}/restore`, { method: 'POST', credentials: 'include' });
        await fetch(`${origin}/api/clients/${secondId}/restore`, { method: 'POST', credentials: 'include' });
        await fetch(`${origin}/api/clients/${firstId}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ fullName: 'לקוח בדיקה 1', needsReview: false }),
        });
        await fetch(`${origin}/api/clients/${secondId}`, {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ needsReview: false }),
        });
      },
      { firstId: first.id, secondId: second.id, origin: api },
    );
  }
});

test('clients page through next and previous', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  try {
    await page.goto('/dashboard');
    for (let index = 1; index <= 23; index += 1) {
      await apiJson(page, '/api/clients', {
        method: 'POST',
        body: JSON.stringify({ fullName: `לקוח עמוד ${String(index).padStart(2, '0')}` }),
      });
    }
    await page.goto('/clients');
    const summary = page.locator('.summary');
    await expect(summary).toContainText('לקוחות ברשימה');
    const total = Number((await summary.innerText()).match(/(\d+)/)?.[1] ?? '0');
    expect(total).toBeGreaterThan(25);
    const last = total - 25;
    await expect(page.getByText(`מציג 1–25 מתוך ${total}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'הקודם' })).toBeDisabled();
    await page.getByRole('button', { name: 'הבא', exact: true }).click();
    await expect(page.getByText(`מציג 26–${25 + last} מתוך ${total}`)).toBeVisible();
    await page.getByRole('button', { name: 'הקודם' }).click();
    await expect(page.getByText(`מציג 1–25 מתוך ${total}`)).toBeVisible();
  } finally {
    await runDatabaseScript('db/e2eDeletePagingClients.ts');
  }
});

test('a slow clients response shows a status loading indicator and stays accessible', async ({ page }) => {
  await page.route('**/api/clients**', async (route) => {
    if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.continue();
  });
  await page.goto('/clients');
  const status = page.getByRole('status').filter({ hasText: 'טוען' });
  await expect(status.first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toBeVisible();
  await page.unroute('**/api/clients**');
  const axe = await new AxeBuilder({ page }).exclude('nextjs-portal').analyze();
  const violations = axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
  expect(violations.map((item) => `${item.impact}: ${item.id}`)).toEqual([]);
});
