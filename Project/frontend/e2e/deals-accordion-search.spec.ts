import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { collectLayoutIssues, formatLayoutIssues } from './layout';
import { openDealCard } from './openDeal';
import { assertNoLegacyProductName } from './textGuard';

const shots = path.join(process.cwd(), 'e2e/artifacts');

const viewports = [
  { name: 'desktop', width: 1440, height: 900, idBase: '920000301' },
  { name: 'iphone', width: 390, height: 844, idBase: '920000311' },
] as const;

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.evaluate((next) => {
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.style.colorScheme = next;
    try {
      localStorage.setItem('shadow-ledger-theme', next);
    } catch {
      /* ignore */
    }
  }, theme);
}

async function createSyntheticClient(page: Page, name: string, idNumber: string): Promise<void> {
  await page.goto('/clients');
  await page.getByRole('button', { name: 'לקוח חדש' }).click();
  const dialog = page.getByRole('dialog', { name: 'לקוח חדש' });
  await dialog.locator('#fullName').fill(name);
  await dialog.locator('#idNumber').fill(idNumber);
  await dialog.getByRole('button', { name: 'הוספת לקוח' }).click();
  await expect(dialog).toBeHidden();
}

async function saveDeal(page: Page, client: string, date: string, amount: string): Promise<void> {
  await page.goto('/deals');
  const form = page.locator('form.card');
  await form.locator('#clientId').selectOption({ label: client });
  await fillDateById(page, 'dealDate', date);
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await form.locator('#expectedAmount').fill(amount);
  await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeEnabled();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  const [year, month, day] = date.split('-');
  await expect(page.locator('article.deal-card', { hasText: client }).filter({ hasText: `${day}/${month}/${year}` }).first()).toBeVisible();
}

for (const viewport of viewports) {
  test(`deal accordion and client search at ${viewport.width}`, async ({ page }, info) => {
    test.skip(info.project.name !== viewport.name, 'each required viewport runs in its own project');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await runDatabaseScript('db/e2eReset.ts');
    await mkdir(shots, { recursive: true });

    const clients = [
      `לקוח אקורדיון אלף ${viewport.name}`,
      `לקוח אקורדיון בית ${viewport.name}`,
      `לקוח אקורדיון גימל ${viewport.name}`,
    ] as const;
    await createSyntheticClient(page, clients[0], viewport.idBase);
    await createSyntheticClient(page, clients[1], String(Number(viewport.idBase) + 1));
    await createSyntheticClient(page, clients[2], String(Number(viewport.idBase) + 2));

    await saveDeal(page, clients[0], '2026-11-01', '100000');
    await saveDeal(page, clients[0], '2026-11-02', '110000');
    await saveDeal(page, clients[1], '2026-11-03', '120000');
    await saveDeal(page, clients[1], '2026-11-04', '130000');
    await saveDeal(page, clients[2], '2026-11-05', '140000');

    await page.goto('/deals');
    const cards = page.locator('article.deal-card').filter({ hasText: 'לקוח אקורדיון' });
    await expect(cards).toHaveCount(5);
    for (let index = 0; index < 5; index += 1) {
      const card = cards.nth(index);
      await expect(card.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'false');
      await expect(card.locator('.deal-card-head strong')).toBeVisible();
      await expect(card.locator('.deal-card-head span')).toBeVisible();
      await expect(card.locator('.meta')).toContainText('הפניקס · חיסכון');
      await expect(card.locator('.meta')).toContainText('·');
      await expect(card.locator('.chips')).toBeVisible();
      await expect(card.locator('[data-amount="scope-net"]')).toBeVisible();
      await expect(card.locator('[data-amount="trailing-net"]')).toBeVisible();
      await expect(card.locator('.deal-card-body')).toBeHidden();
    }

    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);
      const issues = await collectLayoutIssues(page, { tapTargets: viewport.width < 500 });
      expect(issues, formatLayoutIssues(issues)).toEqual([]);
      await page.locator('.card-stack').screenshot({ path: path.join(shots, `deals-collapsed-${viewport.width}-${theme}.png`) });
    }

    const first = cards.nth(0);
    const second = cards.nth(1);
    await tap(first.locator('.deal-card-accordion'));
    await expect(first.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'true');
    await expect(first.locator('.deal-card-body')).toBeVisible();
    await expect(first.getByRole('button', { name: 'עריכה' })).toBeVisible();
    await tap(second.locator('.deal-card-accordion'));
    await expect(first.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'true');
    await expect(second.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'true');

    await first.locator('.deal-card-accordion').focus();
    await page.keyboard.press('Enter');
    await expect(first.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'false');
    await first.locator('.deal-card-accordion').focus();
    await page.keyboard.press(' ');
    await expect(first.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'true');

    await openDealCard(first);
    await first.locator('input[id^="received-"]').fill('100');
    await tap(first.getByRole('button', { name: 'שמירת סכום שהתקבל' }));
    await expect(first.locator('[data-amount="received"]')).toContainText('100.00');
    await expect(first.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'true');

    await tap(first.locator('.quote-breakdown-toggle'));
    await expect(first.locator('.quote-breakdown-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(first.locator('.quote-breakdown')).not.toContainText('תעריף סוג המוסד לא בשימוש');

    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);
      await first.screenshot({ path: path.join(shots, `deals-open-${viewport.width}-${theme}.png`) });
    }

    const search = page.locator('.deal-client-filter').getByRole('combobox', { name: 'חיפוש לקוח' });
    const suggestions = page.locator('.deal-client-suggestions');
    await search.fill('אקורדיון  אלף');
    await expect(suggestions.getByRole('option', { name: clients[0] })).toBeVisible();
    await tap(suggestions.getByRole('option', { name: clients[0] }));
    await expect(page.locator('.deal-client-chip')).toHaveCount(1);
    await search.fill('בית');
    await tap(suggestions.getByRole('option', { name: clients[1] }));
    await expect(page.locator('.deal-client-chip')).toHaveCount(2);
    await expect(page).toHaveURL(/clients=/);
    await expect(page.locator('article.deal-card').filter({ hasText: clients[0] })).toHaveCount(2);
    await expect(page.locator('article.deal-card').filter({ hasText: clients[1] })).toHaveCount(2);
    await expect(page.locator('article.deal-card').filter({ hasText: clients[2] })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /הכל/ })).toContainText('(4)');

    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);
      const issues = await collectLayoutIssues(page, { tapTargets: viewport.width < 500 });
      expect(issues, formatLayoutIssues(issues)).toEqual([]);
      await page.locator('.card-stack').screenshot({ path: path.join(shots, `deals-search-${viewport.width}-${theme}.png`) });
    }

    await page.reload();
    await expect(page.locator('.deal-client-chip')).toHaveCount(2);
    await expect(page.locator('article.deal-card').filter({ hasText: clients[2] })).toHaveCount(0);

    await tap(page.getByRole('button', { name: `הסרת הלקוח ${clients[1]}` }));
    await expect(page.locator('.deal-client-chip')).toHaveCount(1);
    await expect(page.locator('article.deal-card').filter({ hasText: clients[0] })).toHaveCount(2);
    await expect(page.locator('article.deal-card').filter({ hasText: clients[1] })).toHaveCount(0);

    await tap(page.getByRole('button', { name: 'נקה' }));
    await expect(page.locator('.deal-client-chip')).toHaveCount(0);
    await expect(page.locator('article.deal-card').filter({ hasText: 'לקוח אקורדיון' })).toHaveCount(5);
  });
}
