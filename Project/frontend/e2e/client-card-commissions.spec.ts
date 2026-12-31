import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { runDatabaseScript } from './db';

test.afterAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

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

async function waitQuiet(page: Page): Promise<void> {
  await page.waitForTimeout(800);
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 8_000 }).catch(() => undefined);
  await page.locator('[data-sonner-toast]').waitFor({ state: 'detached', timeout: 8_000 }).catch(() => undefined);
}

/** The drawer scrolls, so lift its height cap to show every product in one image at the same width. */
async function captureFull(page: Page, drawer: Locator, target: Locator, file: string): Promise<void> {
  const size = page.viewportSize()!;
  const style = await page.addStyleTag({ content: '.drawer { max-height: none !important; }' });
  const content = await drawer.locator('.drawer-body').evaluate((el) => el.scrollHeight);
  await page.setViewportSize({ width: size.width, height: content + 400 });
  await page.waitForTimeout(400);
  await target.screenshot({ path: file });
  await style.evaluate((el) => (el as Element).remove());
  await page.setViewportSize(size);
}

async function createMixedClient(page: Page, name: string, idNumber: string): Promise<void> {
  await page.goto('/clients');
  await page.getByRole('button', { name: 'לקוח חדש' }).click();
  const dialog = page.getByRole('dialog', { name: 'לקוח חדש' });
  await dialog.locator('#fullName').fill(name);
  await dialog.locator('#idNumber').fill(idNumber);
  await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
  await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
  await dialog.getByRole('button', { name: '+ הוסף מוצר' }).click();
  const rows = dialog.locator('article.product-row');
  await expect(rows).toHaveCount(3);

  const existing = rows.nth(0);
  await existing.getByLabel('חברה').selectOption({ label: 'הפניקס' });
  await existing.getByLabel('סוג מוצר').selectOption({ label: 'חיסכון' });
  await existing.getByLabel('מספר פוליסה/חשבון').fill('CARD-E');
  await existing.getByLabel('יתרה צבורה').fill('100000');
  await fillDate(existing.locator('.date-field'), '2024-01-15');

  const gathering = rows.nth(1);
  await gathering.getByLabel('חברה').selectOption({ label: 'הפניקס' });
  await gathering.getByLabel('סוג מוצר').selectOption({ label: 'חיסכון' });
  await gathering.getByLabel('מספר פוליסה/חשבון').fill('CARD-G');
  await gathering.getByLabel('יתרה צבורה').fill('1000000');
  await gathering.getByLabel('הפקדה חד-פעמית (כולל ניוד)').fill('1000000');
  await fillDate(gathering.locator('.date-field'), '2024-06-01');
  await gathering.getByRole('switch', { name: 'גיוס חדש (מייצר עמלת היקף)' }).click();
  await expect(gathering.getByText('3,813.56')).toBeVisible();

  const pension = rows.nth(2);
  await pension.getByLabel('חברה').selectOption({ label: 'הפניקס' });
  await pension.getByLabel('סוג מוצר').selectOption({ label: 'פנסיה' });
  await pension.getByLabel('מספר פוליסה/חשבון').fill('CARD-P');
  await pension.getByLabel('יתרה צבורה').fill('500000');
  await fillDate(pension.locator('.date-field'), '2024-03-01');

  await dialog.getByRole('button', { name: 'הוספת לקוח' }).click();
  await expect(dialog).toBeHidden();
  await waitQuiet(page);
}

test('client card shows commission tabs at desktop and phone and keeps product editing', async ({ page }, info) => {
  test.setTimeout(420_000);
  await runDatabaseScript('db/e2eReset.ts');
  const mark = info.project.name === 'iphone' ? 'נייד' : 'מסך';
  const name = `לקוח כרטיס עמלות ${mark}`;
  const idNumber = info.project.name === 'iphone' ? '920000012' : '920000002';
  await createMixedClient(page, name, idNumber);

  await page.goto('/deals');
  const dealCard = page.locator('article.card', { hasText: name }).first();
  await expect(dealCard).toBeVisible({ timeout: 30_000 });
  const accordion = dealCard.locator('.deal-card-accordion');
  if ((await accordion.getAttribute('aria-expanded')) !== 'true') await accordion.click();
  const absorb = dealCard.getByRole('button', { name: 'נקלט', exact: true });
  if (await absorb.count()) {
    await absorb.click();
    await expect(dealCard.locator('.chip.ok')).toHaveText('נקלט');
  }
  await waitQuiet(page);

  await runDatabaseScript('db/e2ePensionAppointment.ts', ['CARD-P']);

  await page.goto('/clients');
  await page.locator('#client-search').fill(name);
  await page.locator('tr', { hasText: name }).getByRole('button', { name: 'פרטים' }).click();
  const reopened = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(reopened).toBeVisible();
  await waitQuiet(page);

  const mainTab = reopened.getByRole('tab', { name: 'כרטיס' });
  const detailsTab = reopened.getByRole('tab', { name: 'פירוט עמלות' });
  await expect(mainTab).toHaveAttribute('aria-selected', 'true');
  await expect(reopened.getByTestId('client-commission-summary')).toBeVisible();
  await expect(reopened.getByText('שתי עמודות העמלה מוצגות נטו.')).toBeVisible();
  await expect(reopened.getByText(/עמלת ההיקף כאן היא סכום כל העסקאות שנקלטו/)).toBeVisible();

  if (info.project.name === 'iphone') {
    await expect(reopened.getByTestId('commission-mobile-list')).toBeVisible();
    await expect(reopened.locator('.commission-mobile-card')).toHaveCount(4);
  } else {
    await expect(reopened.getByRole('columnheader', { name: 'עמלת היקף חד-פעמית (נטו)' })).toBeVisible();
    await expect(reopened.getByRole('columnheader', { name: 'עמלת נפרעים לחודש (נטו)' })).toBeVisible();
  }

  await mainTab.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(detailsTab).toHaveAttribute('aria-selected', 'true');
  await expect(reopened.getByTestId('client-commission-details')).toBeVisible();
  await expect(reopened.getByRole('heading', { name: 'עמלת היקף' }).first()).toBeVisible();
  await expect(reopened.getByRole('heading', { name: 'עמלת נפרעים' }).first()).toBeVisible();
  await expect(reopened.getByRole('heading', { name: 'פרטי המוצר' }).first()).toBeVisible();
  await expect(reopened.getByRole('heading', { name: 'היסטוריית יתרות' }).first()).toBeVisible();
  await expect(reopened.getByText('תעריף שנתי').first()).toBeVisible();
  await expect(reopened.getByText('ברוטו חודשי').first()).toBeVisible();
  await expect(reopened.getByTestId('client-commission-details').getByText('מינוי סוכן על פנסיה: אין עמלה').first()).toBeVisible();

  await detailsTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(mainTab).toHaveAttribute('aria-selected', 'true');
  const pensionNote = reopened.locator('.commission-amount-note, .commission-detail-section').filter({ hasText: 'מינוי סוכן על פנסיה: אין עמלה' });
  await expect(pensionNote.filter({ visible: true }).first()).toBeVisible();

  const dir = path.join(process.cwd(), 'e2e/artifacts');
  await mkdir(dir, { recursive: true });
  await waitQuiet(page);
  await reopened.screenshot({ path: path.join(dir, `client-card-commissions-main-${info.project.name}.png`) });
  await captureFull(page, reopened, reopened.getByTestId('client-commission-summary'), path.join(dir, `client-card-commissions-main-full-${info.project.name}.png`));

  const helpButton = reopened.getByTestId('client-commission-summary').getByRole('button', { name: 'איך זה מחושב' }).first();
  await helpButton.click();
  const helpPop = page.locator('.help-tip-pop');
  await expect(helpPop).toBeVisible();
  await expect(helpPop).toContainText('3,813.56');
  await expect(helpPop).not.toContainText('כל העסקאות');
  await waitQuiet(page);
  // Help tip is portaled to document.body — capture the page so the explanation is visible.
  await page.screenshot({ path: path.join(dir, `client-card-commissions-help-${info.project.name}.png`) });
  await helpButton.click();
  await expect(helpPop).toHaveCount(0);

  await reopened.getByRole('tab', { name: 'פירוט עמלות' }).click();
  await expect(reopened.getByTestId('client-commission-details')).toBeVisible();
  await waitQuiet(page);
  await reopened.screenshot({ path: path.join(dir, `client-card-commissions-details-${info.project.name}.png`) });
  await captureFull(page, reopened, reopened, path.join(dir, `client-card-commissions-details-full-${info.project.name}.png`));

  await reopened.getByRole('tab', { name: 'כרטיס' }).click();
  const productRow = reopened.locator('article.product-row').first();
  await productRow.getByRole('button', { name: /פתיחת מוצר/ }).click();
  await expect(productRow.getByLabel('יתרה צבורה')).toBeVisible();
  await productRow.getByLabel('יתרה צבורה').fill('120000');
  await reopened.getByRole('button', { name: 'שמירה' }).click();
  await expect(reopened).toBeHidden({ timeout: 30_000 });
  await waitQuiet(page);
});
