import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues } from './layout';
import { assertNoLegacyProductName } from './textGuard';

test.beforeAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function sendNote(page: Page, text: string, kind: string): Promise<void> {
  await tap(page.getByRole('button', { name: 'הערה' }));
  const dialog = page.getByRole('dialog', { name: 'הערה' });
  await dialog.getByLabel('מה חסר או לא עובד?').fill(text);
  await dialog.getByLabel('סוג').selectOption({ label: kind });
  await tap(dialog.getByRole('button', { name: 'שלח' }));
  await expect(page.getByRole('status')).toHaveText('תודה, ההערה נשלחה');
}

async function expectClean(page: Page, tapTargets: boolean): Promise<void> {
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

test('notes keep the screen path and Hebrew title', async ({ page }, info) => {
  const onPhone = info.project.name === 'iphone';
  const dashText = onPhone ? 'חסר סינון בטלפון' : 'חסר סינון במחשב';
  const clientText = onPhone ? 'החיפוש לא מספיק בטלפון' : 'החיפוש לא מספיק במחשב';

  await page.goto('/dashboard?month=1999-01');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const advisor = (await page.locator('h1').first().innerText()).trim();
  await expect(page.getByRole('button', { name: 'הערה' })).toBeVisible();
  await sendNote(page, dashText, 'באג');

  await page.goto('/clients');
  await expect(page.getByText('לקוח בדיקה 1')).toBeVisible();
  await sendNote(page, clientText, 'שיפור');

  await page.goto('/settings');
  await tap(page.getByRole('button', { name: 'הערות ושיפורים' }));
  const table = page.locator('.feedback-notes');
  const dashRow = table.locator('tr', { hasText: dashText });
  const clientRow = table.locator('tr', { hasText: clientText });
  await expect(dashRow.getByRole('link', { name: 'דאשבורד' })).toHaveAttribute('href', '/dashboard?month=1999-01');
  await expect(clientRow.getByRole('link', { name: 'לקוחות' })).toHaveAttribute('href', '/clients');
  await expect(dashRow).toContainText('באג');
  await expect(clientRow).toContainText('שיפור');
  if (advisor && advisor !== 'דאשבורד') {
    await expect(table).not.toContainText(advisor);
  }
  await expect(table).not.toContainText('לקוח בדיקה 1');

  await tap(dashRow.getByRole('checkbox', { name: 'טופל' }));
  await expect(dashRow.getByRole('checkbox', { name: 'טופל' })).toBeChecked();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'הגדרות' })).toBeVisible();
  const notesTab = page.getByRole('button', { name: 'הערות ושיפורים' });
  await expect(notesTab).toBeVisible();
  await expect(async () => {
    await notesTab.click();
    await expect(notesTab).toHaveAttribute('aria-pressed', 'true');
  }).toPass();
  await expect(page.locator('.feedback-notes').locator('tr', { hasText: dashText }).getByRole('checkbox', { name: 'טופל' })).toBeChecked();

  if (onPhone) {
    await expectClean(page, true);
    await tap(page.getByRole('button', { name: 'הערה' }));
    await expect(page.getByRole('dialog', { name: 'הערה' })).toBeVisible();
    await expectClean(page, true);
    await page.keyboard.press('Escape');
    await assertNoLegacyProductName(page);
  }
});
