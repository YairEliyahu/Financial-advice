import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues } from './layout';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

test.beforeAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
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

test('one-time deposit uses scope commission and monthly deposit counts as capped scope', async ({ page }, info) => {
  const onPhone = info.project.name === 'iphone';
  const date = onPhone ? '2024-08-02' : info.project.name === 'laptop' ? '2024-08-03' : '2024-08-01';
  await page.goto('/deals');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const form = page.locator('form.card');
  await fillDateById(page, 'dealDate', date);
  await form.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await tap(form.getByRole('button', { name: 'איך זה מחושב' }).first());
  const help = page.getByRole('dialog', { name: 'איך זה מחושב' });
  await expect(help).toContainText('ניוד');
  await expect(help).toContainText('למיליון');
  if (onPhone) {
    await page.locator('.mobile-top').dispatchEvent('pointerdown');
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(help).toBeHidden();

  await form.locator('#expectedAmount').fill('1000000');
  await expect(form.getByText('3,813.56').first()).toBeVisible();

  await form.locator('#expectedAmount').fill('');
  await form.locator('#monthlyDeposit').fill('1000');
  await expect(form.getByText('אין כלל עמלה להפקדה חודשית').first()).toBeVisible();
  await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeDisabled();

  await form.locator('#manufacturerId').selectOption({ label: 'הכשרה' });
  await form.locator('#monthlyDeposit').fill('10000');
  await expect(form.getByText('היקף על הפקדה חודשית').first()).toBeVisible();
  await expect(form.getByText('2,000.00').first()).toBeVisible();
  await expect(form.getByText('762.71').first()).toBeVisible();
  await expect(form.locator('.quote-preview')).not.toContainText('עמלת הפקדות');
  await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeEnabled();

  await form.locator('#monthlyDeposit').fill('');
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#expectedAmount').fill('1000000');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  const [year, month, day] = date.split('-');
  const card = page.locator('article.card', { hasText: `${day}/${month}/${year}` });
  await expect(card.getByText('הפקדה חד-פעמית').first()).toBeVisible();
  await expect(card.getByText('3,813.56').first()).toBeVisible();
  await expectClean(page, onPhone);
});

test('archiving a client hides the row and restore brings it back', async ({ page }, info) => {
  const onPhone = info.project.name === 'iphone';
  const name = onPhone ? 'לקוח ארכיון נייד' : info.project.name === 'laptop' ? 'לקוח ארכיון מחשב' : 'לקוח ארכיון';
  await page.goto('/clients');
  await tap(page.getByRole('button', { name: 'לקוח חדש' }));
  const drawer = page.getByRole('dialog', { name: 'לקוח חדש' });
  await drawer.locator('#fullName').fill(name);
  await drawer.locator('#idNumber').fill(onPhone ? '100000018' : info.project.name === 'laptop' ? '100000027' : '100000009');
  await tap(drawer.getByRole('button', { name: 'הוספת לקוח' }));
  await expect(drawer).toBeHidden();
  const row = page.locator('tr', { hasText: name });
  await expect(row).toBeVisible();
  await tap(row.getByRole('button', { name: 'עוד פעולות' }));
  await tap(page.getByRole('menuitem', { name: 'מחיקת לקוח' }));
  const confirm = page.getByRole('dialog', { name: 'מחיקת לקוח' });
  await expect(confirm).toContainText('מחיקה (הוזן בטעות) מוציאה את הלקוח מכל הסיכומים');
  await expectClean(page, onPhone);
  await tap(confirm.getByRole('button', { name: 'מחיקה' }));
  await expect(confirm).toBeHidden();
  await expect(page.locator('tr', { hasText: name })).toHaveCount(0);
  await page.locator('#client-search').fill(name);
  await expect(page.getByText('אין לקוחות שמתאימים לסינון')).toBeVisible();
  await page.locator('#client-search').fill('');
  await tap(page.getByRole('button', { name: 'לקוחות שנמחקו' }));
  await expect(page.getByRole('heading', { name: 'לקוחות שנמחקו' })).toBeVisible();
  const archivedRow = page.locator('tr', { hasText: name });
  await expect(archivedRow).toBeVisible();
  await tap(archivedRow.getByRole('button', { name: 'שחזור' }));
  await expect(archivedRow).toHaveCount(0);
  await tap(page.getByRole('button', { name: 'לקוחות שנמחקו' }));
  await expect(page.getByRole('heading', { name: 'לקוחות' })).toBeVisible();
  await expect(page.locator('tr', { hasText: name })).toBeVisible();
});
