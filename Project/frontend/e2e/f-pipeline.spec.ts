import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues } from './layout';
import { assertNoLegacyProductName } from './textGuard';

test.beforeAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

async function tap(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.click();
}

async function fillDate(scope: Locator, iso: string): Promise<void> {
  const [year, month, day] = iso.split('-');
  const fields: Array<[string, string]> = [
    ['יום', day ?? ''],
    ['חודש', month ?? ''],
    ['שנה', year ?? ''],
  ];
  for (const [name, value] of fields) {
    await scope.getByRole('textbox', { name }).evaluate((el, next) => {
      if (!(el instanceof HTMLInputElement)) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, next);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  }
}

function jerusalemToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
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

test('expected deal shows the estimate, is absorbed into the portfolio, and targets move the dashboard', async ({ page }, info) => {
  const onPhone = info.project.name === 'iphone';
  const today = jerusalemToday();
  await page.goto('/expected');
  await expect(page.getByRole('heading', { name: 'עסקאות בדרך' })).toBeVisible();
  await tap(page.getByRole('button', { name: 'הוסף עסקה צפויה' }));
  const form = page.getByRole('dialog', { name: 'הוסף עסקה צפויה' });
  await expect(form).toBeVisible();
  await form.locator('#expected-client').selectOption({ label: 'לקוח בדיקה 1' });
  await fillDate(form.locator('#expected-date').locator('xpath=ancestor::*[contains(@class,"date-field")]'), today);
  await form.locator('#expected-company').selectOption({ label: 'הכשרה' });
  await form.locator('#expected-product').selectOption({ label: 'חיסכון' });
  await form.locator('#expected-deposit').selectOption({ label: 'הפקדה חד-פעמית' });
  await form.locator('#expected-amount').fill('1000000');
  await expect(form.getByText('3,050.85').first()).toBeVisible();
  await expectClean(page, onPhone);
  await tap(form.getByRole('button', { name: 'שמירת עסקה צפויה' }));
  await expect(form).toBeHidden();
  const row = page.locator('tr', { hasText: 'לקוח בדיקה 1' });
  await expect(row.getByText('3,050.85').first()).toBeVisible();
  await expect(page).toHaveScreenshot('expected-deals.png', {
    fullPage: true,
    animations: 'disabled',
    caret: 'hide',
    mask: [page.locator('.expected-date')],
  });

  await tap(row.getByRole('button', { name: 'בוצע ונקלט' }));
  const execute = page.getByRole('dialog', { name: 'קליטת העסקה' });
  await expect(execute).toBeVisible();
  await tap(execute.getByRole('button', { name: 'קליטה' }));
  await expect(execute).toBeHidden();
  await expect(row.getByText('העסקה נקלטה ואי אפשר לערוך אותה')).toBeVisible();

  await expect(async () => {
    await page.goto('/clients');
    await expect(page.getByRole('heading', { name: 'לקוחות' })).toBeVisible();
  }).toPass();
  await tap(page.locator('tr', { hasText: 'לקוח בדיקה 1' }).getByRole('button', { name: 'פרטים' }));
  const client = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(client).toBeVisible();
  await expect(client.getByText('1,000,000.00').first()).toBeVisible();

  await expect(async () => {
    await page.goto('/targets');
    await expect(page.getByRole('heading', { name: 'יעדים חודשיים' })).toBeVisible();
  }).toPass();
  await page.locator('#target-one-time').fill('1000000');
  await page.locator('#target-monthly').fill('0');
  await page.locator('#target-commission').fill('0');
  await tap(page.getByRole('button', { name: 'שמירת יעדים' }));
  await expect(page.getByText('100%').first()).toBeVisible();
  await expectClean(page, onPhone);
  await expect(page).toHaveScreenshot('monthly-targets.png', {
    fullPage: true,
    animations: 'disabled',
    caret: 'hide',
    mask: [page.locator('.month-label')],
  });

  await page.goto('/dashboard');
  const card = page.locator('article.kpi', { has: page.getByRole('link', { name: 'יעדים חודשיים' }) });
  await expect(card).toContainText('100%');
  await expect(card).toContainText('1,000,000');
});
