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
  { name: 'desktop', width: 1440, height: 900, date: '2026-12-18', pensionDate: '2026-12-19', pendingDate: '2026-12-20', idNumber: '920000201' },
  { name: 'iphone', width: 390, height: 844, date: '2026-12-21', pensionDate: '2026-12-22', pendingDate: '2026-12-23', idNumber: '920000202' },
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

async function saveDeal(
  page: Page,
  input: {
    client: string;
    date: string;
    manufacturer: string;
    product: string;
    amount: string;
    kind?: string;
    absorb?: boolean;
  },
): Promise<Locator> {
  await page.goto('/deals');
  const form = page.locator('form.card');
  await form.locator('#clientId').selectOption({ label: input.client });
  await fillDateById(page, 'dealDate', input.date);
  await form.locator('#manufacturerId').selectOption({ label: input.manufacturer });
  await form.locator('#productId').selectOption({ label: input.product });
  if (input.kind) await form.locator('#dealKind').selectOption({ label: input.kind });
  await form.locator('#expectedAmount').fill(input.amount);
  await expect(form.locator('.quote-preview .deal-card-amounts')).toBeVisible();
  if (input.absorb) {
    await tap(form.getByTestId('intake-toggle').getByRole('button', { name: 'כבר נקלט' }));
  }
  await expect(form.getByRole('button', { name: input.absorb ? /שמירה וקליטה|שמירת עסקה/ : 'שמירת עסקה' })).toBeEnabled();
  await tap(form.getByRole('button', { name: input.absorb ? 'שמירה וקליטה' : 'שמירת עסקה' }));
  const [year, month, day] = input.date.split('-');
  const card = page.locator('article.deal-card', { hasText: input.client }).filter({ hasText: `${day}/${month}/${year}` }).first();
  await expect(card).toBeVisible();
  return card;
}

for (const viewport of viewports) {
  test(`deal card shows two net amounts at ${viewport.width}`, async ({ page }, info) => {
    test.skip(info.project.name !== viewport.name, 'each required viewport runs in its own project');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await runDatabaseScript('db/e2eReset.ts');
    await mkdir(shots, { recursive: true });

    const client = `לקוח כרטיס עסקה ${viewport.name}`;
    await createSyntheticClient(page, client, viewport.idNumber);

    const card = await saveDeal(page, {
      client,
      date: viewport.date,
      manufacturer: 'אלטשולר שחם',
      product: 'ניהול תיקים',
      amount: '894583',
      absorb: true,
    });

    const amounts = card.locator('.deal-card-amounts');
    await expect(amounts.locator('p')).toHaveCount(2);
    await expect(amounts.locator('[data-amount="scope-net"]')).toContainText('עמלת היקף חד-פעמית (נטו)');
    await expect(amounts.locator('[data-amount="scope-net"]')).toContainText('1,449.91');
    await expect(amounts.locator('[data-amount="trailing-net"]')).toContainText('עמלת נפרעים לחודש (נטו)');
    await expect(amounts.locator('[data-amount="trailing-net"]')).toContainText('99.50');
    await expect(amounts.locator('[data-amount="scope-net"]').getByRole('button', { name: 'איך זה מחושב' })).toBeVisible();
    await expect(amounts.locator('[data-amount="trailing-net"]').getByRole('button', { name: 'איך זה מחושב' })).toBeVisible();
    await expect(amounts.getByText('התקבל')).toHaveCount(0);
    await expect(amounts.getByText('יתרה לתשלום')).toHaveCount(0);
    await openDealCard(card);
    await expect(card.locator('.quote-breakdown-toggle')).toHaveAttribute('aria-expanded', 'false');

    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);
      await card.scrollIntoViewIfNeeded();
      const issues = await collectLayoutIssues(page, { tapTargets: viewport.width < 500 });
      expect(issues, formatLayoutIssues(issues)).toEqual([]);
      await card.screenshot({ path: path.join(shots, `deal-card-closed-${viewport.width}-${theme}.png`) });
    }

    await tap(card.locator('.quote-breakdown-toggle'));
    await expect(card.locator('.quote-breakdown-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(card.locator('[data-amount="scope-gross"]')).toContainText('3,801.98');
    await expect(card.locator('[data-amount="trailing-gross"]')).toContainText('260.92');
    await expect(card.locator('[data-amount="trailing-annual"]')).toContainText('3,131.04');
    for (const theme of ['dark', 'light'] as const) {
      await setTheme(page, theme);
      await card.screenshot({ path: path.join(shots, `deal-card-open-${viewport.width}-${theme}.png`) });
    }

    await card.locator('input[id^="received-"]').fill('1500');
    await tap(card.getByRole('button', { name: 'שמירת סכום שהתקבל' }));
    await expect(amounts.locator('[data-amount="received"]')).toContainText('1,500.00');
    await expect(amounts.locator('[data-amount="remaining"]')).toContainText('2,301.98');
    await tap(amounts.locator('[data-amount="remaining"]').getByRole('button', { name: 'איך זה מחושב' }));
    await expect(page.getByRole('dialog', { name: 'איך זה מחושב' })).toContainText('ברוטו');
    await page.keyboard.press('Escape');

    const pending = await saveDeal(page, {
      client,
      date: viewport.pendingDate,
      manufacturer: 'הפניקס',
      product: 'חיסכון',
      amount: '1000000',
    });
    await expect(pending.locator('.chip.review')).toHaveText('ממתין לביצוע');
    await expect(pending.locator('[data-amount="scope-net"]')).toContainText('3,813.56');
    await expect(pending.locator('.deal-card-amounts p')).toHaveCount(2);
    await expect(pending.locator('.deal-card-accordion')).toHaveAttribute('aria-expanded', 'false');

    await page.goto('/deals');
    const form = page.locator('form.card');
    await form.locator('#clientId').selectOption({ label: client });
    await fillDateById(page, 'dealDate', viewport.pensionDate);
    await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
    await form.locator('#productId').selectOption({ label: 'פנסיה' });
    await form.locator('#dealKind').selectOption({ label: 'מינוי סוכן' });
    await form.locator('#expectedAmount').fill('500000');
    const preview = form.locator('.quote-preview');
    if (await form.locator('#variantId').count()) {
      const variant = form.locator('#variantId');
      if (await variant.locator('option', { hasText: 'קרן פנסיה מקיפה' }).count()) {
        await variant.selectOption({ label: 'קרן פנסיה מקיפה' });
      }
    }
    await expect(preview.locator('.deal-card-amounts p')).toHaveCount(2);
    await expect(preview.getByText('₪0.00').first()).toBeVisible();
    await expect(preview.getByText('מינוי סוכן על פנסיה: אין עמלה').first()).toBeVisible();
    await tap(form.getByTestId('intake-toggle').getByRole('button', { name: 'כבר נקלט' }));
    await tap(form.getByRole('button', { name: 'שמירה וקליטה' }));
    const pension = page.locator('article.deal-card', { hasText: client }).filter({ hasText: 'פנסיה' }).first();
    await expect(pension.locator('[data-amount="scope-net"]')).toContainText('₪0.00');
    await expect(pension.getByText('מינוי סוכן על פנסיה: אין עמלה').first()).toBeVisible();
    await expect(pension.locator('.meta')).toContainText('מינוי סוכן ·');
  });
}
