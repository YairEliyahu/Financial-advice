import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues } from './layout';
import { assertNoLegacyProductName } from './textGuard';

const api = '';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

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

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function openPortfolio(page: Page, onPhone: boolean): Promise<void> {
  if (onPhone) {
    await tap(page.getByRole('button', { name: 'עוד', exact: true }));
    await tap(page.locator('#more-nav').getByRole('link', { name: 'פילוח תיק' }));
  } else {
    await tap(page.locator('.side-nav').getByRole('link', { name: 'פילוח תיק' }));
  }
}

async function expectClean(page: Page, tapTargets: boolean): Promise<void> {
  await assertNoLegacyProductName(page);
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
  });
  const issues = await collectLayoutIssues(page, { tapTargets });
  const axe = await new AxeBuilder({ page }).exclude('nextjs-portal').analyze();
  const violations = axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
  const lines = [
    ...issues.map((issue) => `${issue.kind}: ${issue.selector} — ${issue.detail}`),
    ...violations.map((item) => `axe-${item.impact}: ${item.id} — ${item.help}`),
  ];
  expect(lines, formatLayoutIssues(issues)).toEqual([]);
}

test('portfolio tabs drill into clients, a new holding updates the breakdown, and this week has a birthday', async ({ page }, info) => {
  const onPhone = info.project.name === 'iphone';
  await runDatabaseScript('db/e2eReset.ts');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'ימי הולדת השבוע' })).toBeVisible();
  const birthday = page.locator('.birthday-card');
  await expect(birthday.getByRole('link', { name: 'יוסי יום הולדת' })).toBeVisible();
  await expect(birthday.getByText(/חוגג/)).toBeVisible();
  await expect(birthday.getByRole('link', { name: '0503334455' })).toHaveAttribute('href', 'tel:0503334455');
  await expect(birthday.getByRole('link', { name: 'וואטסאפ' })).toHaveAttribute('href', 'https://wa.me/972503334455');
  await page.screenshot({
    path: `test-results/phase-portfolio/${onPhone ? 'iphone' : 'desktop'}-birthdays.png`,
    fullPage: true,
  });

  const clients = await apiJson<{ clients: Array<{ id: string; fullName: string }> }>(page, '/api/clients?pageSize=100');
  const products = await apiJson<{ products: Array<{ id: string; nameHe: string }> }>(page, '/api/settings/products');
  const institutions = await apiJson<{ institutions: Array<{ id: string; nameHe: string }> }>(page, '/api/settings/institutions');
  const first = clients.clients.find((client) => client.fullName === 'לקוח בדיקה 1');
  const second = clients.clients.find((client) => client.fullName === 'לקוח בדיקה 2');
  const savings = products.products.find((product) => product.nameHe === 'חיסכון');
  const pension = products.products.find((product) => product.nameHe === 'פנסיה');
  const phoenix = institutions.institutions.find((item) => item.nameHe === 'הפניקס');
  const clal = institutions.institutions.find((item) => item.nameHe === 'כלל');
  if (!first || !second || !savings || !pension || !phoenix || !clal) throw new Error('missing portfolio fixtures');

  await apiJson(page, `/api/clients/${first.id}/assets`, {
    method: 'POST',
    body: JSON.stringify({
      productId: savings.id,
      institutionId: phoenix.id,
      managedByMe: true,
      openedOn: '2020-06-01',
      asOf: '2020-06-01',
      balanceAgorot: 100000,
    }),
  });
  await apiJson(page, `/api/clients/${second.id}/assets`, {
    method: 'POST',
    body: JSON.stringify({
      productId: pension.id,
      institutionId: clal.id,
      managedByMe: true,
      openedOn: '2020-06-01',
      asOf: '2020-06-01',
      balanceAgorot: 50000,
    }),
  });

  await expect(async () => {
    await page.goto('/portfolio');
    await expect(page.getByRole('heading', { name: 'פילוח תיק' })).toBeVisible();
  }).toPass();
  await expect(page.getByRole('tab', { name: 'לפי חברה' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('1,000 ₪').first()).toBeVisible();
  await expect(page.getByText('500 ₪').first()).toBeVisible();
  await tap(page.getByRole('button', { name: 'איך זה מחושב' }).first());
  await expect(page.getByRole('dialog', { name: 'איך זה מחושב' })).toContainText('הפניקס ואקסלנס');
  if (onPhone) await page.locator('.mobile-top').dispatchEvent('pointerdown');
  else await page.keyboard.press('Escape');

  await tap(page.getByRole('tab', { name: 'לפי מוצר' }));
  await expect(page.getByRole('link', { name: 'חיסכון' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'פנסיה' }).first()).toBeVisible();
  await tap(page.getByRole('link', { name: 'חיסכון' }).first());
  await expect(page).toHaveURL(/productId=/);
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 2' })).toHaveCount(0);

  await openPortfolio(page, onPhone);
  await tap(page.getByRole('tab', { name: 'לפי חברה' }));
  await tap(page.getByRole('link', { name: 'כלל' }).first());
  await expect(page).toHaveURL(/manufacturerId=/);
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 2' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toHaveCount(0);

  await page.goto('/clients');
  const row = page.locator('tr', { hasText: 'לקוח בדיקה 1' });
  await tap(row.getByRole('button', { name: 'פרטים' }));
  const drawer = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await tap(drawer.getByRole('button', { name: 'הוספת נכס' }));
  const form = drawer.locator('#new-asset-form');
  await form.locator('#product-new').selectOption({ label: 'חיסכון' });
  await form.locator('#company-new').selectOption({ label: 'כלל' });
  await form.locator('#asset-balance').fill('250');
  await tap(form.getByRole('button', { name: 'הוספת נכס' }));
  await expect(form).toBeHidden();
  await expect(drawer.getByText('250').first()).toBeVisible();
  await tap(drawer.getByRole('button', { name: 'סגירה', exact: true }));
  await expect(drawer).toBeHidden();

  await openPortfolio(page, onPhone);
  await expect(page).toHaveURL(/\/portfolio$/);
  await expect(page.getByText('750 ₪').first()).toBeVisible();
  await expectClean(page, onPhone);
  await page.screenshot({
    path: `test-results/phase-portfolio/${onPhone ? 'iphone' : 'desktop'}-breakdown.png`,
    fullPage: true,
  });
});
