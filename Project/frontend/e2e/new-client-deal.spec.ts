import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { fillDateById } from './fillDate';
import { assertNoLegacyProductName } from './textGuard';

function israeliId(seed: number): string {
  const body = String(Math.abs(seed) % 100_000_000).padStart(8, '0');
  let sum = 0;
  for (let index = 0; index < 8; index += 1) {
    let product = Number(body[index]) * ((index % 2) + 1);
    if (product > 9) product = Math.floor(product / 10) + (product % 10);
    sum += product;
  }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

async function tap(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  try {
    await target.click({ timeout: 3000 });
  } catch {
    await target.dispatchEvent('click');
  }
}

async function saveNewClientDeal(page: Page, name: string, idNumber: string, acquisition: 'גיוס אישי' | 'גיוס שותפות'): Promise<void> {
  const form = page.locator('form.card');
  const search = form.locator('#client-search-deal');
  await search.click();
  await search.pressSequentially(name, { delay: 15 });
  const shortcut = form.getByRole('button', { name: `+ צור לקוח חדש "${name}"` });
  await expect(shortcut).toBeVisible();
  await tap(shortcut);
  await expect(form.locator('#new-client-name')).toHaveValue(name);
  await form.locator('#new-client-id').fill(idNumber);
  await expect(form.locator('#new-client-phone')).toHaveValue('');
  await tap(form.getByRole('button', { name: acquisition, exact: true }));
  await fillDateById(page, 'dealDate', '2026-12-02');
  await form.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await form.locator('#productId').selectOption({ label: 'חיסכון' });
  await form.locator('#expectedAmount').fill('1000000');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeEnabled();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  await expect(page.locator('article.card', { hasText: name }).first()).toBeVisible();
}

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

test('a deal can create a client inline and a duplicate id offers the existing client', async ({ page }) => {
  test.setTimeout(150_000);
  await runDatabaseScript('db/e2eReset.ts');
  const personalId = israeliId(Date.now());
  const partnershipId = israeliId(Date.now() + 17);
  const personalName = `בדוי ${personalId.slice(-4)}`;
  const partnershipName = `בדוי ${partnershipId.slice(-4)}`;

  await page.goto('/deals');
  await saveNewClientDeal(page, personalName, personalId, 'גיוס אישי');

  await page.goto('/clients');
  await page.locator('#client-search').fill(personalName);
  const personalRow = page.locator('tr', { has: page.getByRole('button', { name: personalName, exact: true }) });
  await expect(personalRow).toContainText('גיוס אישי');
  await tap(personalRow.getByRole('button', { name: 'פרטים' }));
  const card = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(card).toContainText('תעודת זהות');
  await expect(card).toContainText(personalId.slice(-4));
  await page.keyboard.press('Escape');

  await page.goto('/deals');
  await saveNewClientDeal(page, partnershipName, partnershipId, 'גיוס שותפות');
  await page.goto('/clients');
  await page.locator('#client-search').fill(partnershipName);
  await expect(page.locator('tr', { has: page.getByRole('button', { name: partnershipName, exact: true }) })).toContainText('גיוס שותפות');

  await page.goto('/deals');
  const form = page.locator('form.card');
  await tap(form.getByRole('button', { name: '+ לקוח חדש', exact: true }));
  await form.locator('#new-client-name').fill('בדוי כפילות');
  await form.locator('#new-client-id').fill('123456782');
  const notice = form.getByTestId('duplicate-client-notice');
  await expect(notice).toContainText('כבר קיים לקוח עם תעודת זהות זו');
  await tap(notice.getByRole('button', { name: 'בחירת הלקוח הקיים' }));
  await expect(form.locator('#clientId option:checked')).toHaveText('רותי חיפוש');
});
