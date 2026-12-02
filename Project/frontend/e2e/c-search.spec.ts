import { expect, test } from '@playwright/test';
import { runDatabaseScript } from './db';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test('client search, manufacturer chips, and the annual forecast', async ({ page }, info) => {
  await runDatabaseScript('db/e2eSearchFixtures.ts');
  await page.goto('/clients');
  const chips = page.locator('.scroll-chips');
  await expect(chips.getByRole('button', { name: /הכל/ })).toBeVisible();
  const phoenix = chips.getByRole('button', { name: /הפניקס/ });
  await expect(phoenix).toContainText('2');
  await expect(chips.getByRole('button', { name: /כלל/ })).toContainText('1');

  await page.locator('#client-search').fill('רותי');
  await expect(page.getByRole('button', { name: 'רותי חיפוש' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toHaveCount(0);

  await page.locator('#client-search').fill('123456782');
  await expect(page.getByRole('button', { name: 'רותי חיפוש' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toHaveCount(0);

  await page.locator('#client-search').fill('');
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toBeVisible();
  await phoenix.evaluate((el) => {
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    if (el instanceof HTMLElement) el.click();
  });
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'רותי חיפוש' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'לקוח בדיקה 2' })).toHaveCount(0);

  if (info.project.name === 'iphone') {
    const overflow = await chips.evaluate((node) => node.scrollWidth > node.clientWidth || getComputedStyle(node).overflowX === 'auto');
    expect(overflow).toBe(true);
  }

  await page.goto('/forecast');
  await expect(page.getByRole('heading', { name: 'תחזית שנתית לחשבונית' })).toBeVisible();
  await page.getByRole('button', { name: 'איך זה מחושב' }).evaluate((el) => {
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    if (el instanceof HTMLElement) el.click();
  });
  await expect(page.getByRole('dialog')).toContainText('בלי פירוק לחודש תשלום');
  if (info.project.name === 'iphone') {
    await page.locator('.mobile-top').dispatchEvent('pointerdown');
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(page.getByRole('button', { name: 'ייצוא לאקסל' })).toBeVisible();
});
