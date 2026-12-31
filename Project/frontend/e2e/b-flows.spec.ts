import { expect, test, type Locator, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { openDealCard } from './openDeal';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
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

async function fillDateById(page: Page, id: string, iso: string): Promise<void> {
  const root = page.locator(`[id="${id}"]`).locator('xpath=ancestor::*[contains(@class,"date-field")]');
  await fillDate(root, iso);
}

function holding(page: Page, label: 'בניהולי' | 'לא בניהולי'): Locator {
  const pattern = label === 'בניהולי' ? /^בניהולי$/ : /^לא בניהולי$/;
  return page.locator('.asset-total').filter({ has: page.locator('span', { hasText: pattern }) });
}

async function tap(target: Locator): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await target.click({ force: true });
}

async function openClient(page: Page, name: string): Promise<void> {
  await page.goto('/clients');
  const row = page.locator('tr', { hasText: name });
  await tap(row.getByRole('button', { name: 'פרטים' }));
  await expect(page.getByRole('dialog', { name: 'כרטיס לקוח' })).toBeVisible();
}

async function openClientForm(page: Page, buttonName: string, formSelector: string): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'כרטיס לקוח' });
  await expect(dialog).toBeVisible();
  const button = dialog.locator('.asset-head').getByRole('button', { name: buttonName, exact: true });
  await expect(button).toBeEnabled();
  await button.click();
  const form = dialog.locator(formSelector);
  await expect(form).toBeVisible();
  return form;
}

async function saveSavingsDeal(page: Page, date: string): Promise<Locator> {
  await page.goto('/deals');
  await page.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await page.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await page.locator('#productId').selectOption({ label: 'חיסכון' });
  await page.locator('#expectedAmount').fill('1000000');
  // Filled last: the form sets its default date once its settings load.
  await fillDateById(page, 'dealDate', date);
  const [year, month, day] = date.split('-');
  await expect(page.locator('#dealDate')).toHaveValue(day ?? '');
  await expect(page.locator('#dealDate').locator('xpath=ancestor::*[contains(@class,"date-field")]').getByRole('textbox', { name: 'חודש' })).toHaveValue(month ?? '');
  await expect(page.locator('#dealDate').locator('xpath=ancestor::*[contains(@class,"date-field")]').getByRole('textbox', { name: 'שנה' })).toHaveValue(year ?? '');
  const form = page.locator('form.card');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await tap(form.getByRole('button', { name: 'שמירת עסקה' }));
  const card = page.locator('article.card', { hasText: `${day}/${month}/${year}` });
  await expect(card.getByText('3,813.56').first()).toBeVisible();
  await openDealCard(card);
  return card;
}

test('client assets update totals and exclude a closed asset', async ({ page }) => {
  await runDatabaseScript('db/e2eReset.ts');
  await openClient(page, 'לקוח בדיקה 1');
  const form = await openClientForm(page, 'הוספת נכס', '#new-asset-form');
  await form.locator('#product-new').selectOption({ label: 'חיסכון' });
  await form.locator('#company-new').selectOption({ label: 'הפניקס' });
  await fillDateById(page, 'opened-new', '2026-01-10');
  await fillDateById(page, 'asset-asof', '2026-01-10');
  await form.locator('#asset-balance').fill('100000');
  await tap(form.getByRole('button', { name: 'הוספת נכס' }));
  await expect(holding(page, 'בניהולי')).toContainText('100,000.00');
  await expect(holding(page, 'לא בניהולי')).toContainText('0.00');

  const managed = page.locator('.asset-card', { hasText: '100,000.00' });
  await tap(managed.getByRole('button', { name: 'עדכון יתרה' }));
  const balanceForm = managed.locator('form.asset-form');
  await fillDate(balanceForm.locator('.date-field'), '2026-06-10');
  await balanceForm.getByLabel('יתרה').fill('250000');
  await tap(balanceForm.getByRole('button', { name: 'שמירת העדכון' }));
  await expect(holding(page, 'בניהולי')).toContainText('250,000.00');
  await expect(managed).toContainText('250,000.00');
  await expect(managed).toContainText('100,000.00');

  const externalForm = await openClientForm(page, 'הוספת נכס', '#new-asset-form');
  await externalForm.locator('#product-new').selectOption({ label: 'גמל להשקעה' });
  await externalForm.locator('#company-new').selectOption({ label: 'כלל' });
  const managedBox = externalForm.getByRole('checkbox', { name: 'בניהולי' });
  await managedBox.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  await managedBox.uncheck({ force: true });
  await fillDateById(page, 'opened-new', '2026-02-01');
  await fillDateById(page, 'asset-asof', '2026-02-01');
  await externalForm.locator('#asset-balance').fill('40000');
  await tap(externalForm.getByRole('button', { name: 'הוספת נכס' }));
  await expect(holding(page, 'בניהולי')).toContainText('250,000.00');
  await expect(holding(page, 'לא בניהולי')).toContainText('40,000.00');

  const openManaged = page.locator('.asset-card', { hasText: '250,000.00' });
  await tap(openManaged.getByRole('button', { name: 'פדיון / סגירה' }));
  await fillDate(openManaged.locator('form.asset-form .date-field'), '2026-11-01');
  await tap(openManaged.getByRole('button', { name: 'אישור פדיון' }));
  await expect(openManaged.getByText('סגור')).toBeVisible();
  await expect(holding(page, 'בניהולי')).toContainText('0.00');
  await expect(holding(page, 'לא בניהולי')).toContainText('40,000.00');
  await expect(holding(page, 'בניהולי')).not.toContainText('250,000.00');
});

test('savings scope deal shows the net and the waterfall explanation', async ({ page }, info) => {
  const card = await saveSavingsDeal(page, '2024-03-15');
  const net = card.locator('.preview p', { hasText: '3,813.56' }).filter({ has: page.getByRole('button', { name: 'איך זה מחושב' }) });
  await tap(net.getByRole('button', { name: 'איך זה מחושב' }));
  const dialog = page.getByRole('dialog', { name: 'איך זה מחושב' });
  await expect(dialog).toBeVisible();
  const text = (await dialog.innerText()).replace(/\s+/g, ' ');
  for (const amount of ['10,000 ₪', '9,000 ₪', '4,500 ₪', '3,813.56 ₪']) {
    expect(text).toContain(amount);
  }
  expect(text).toMatch(/\d{2}\/\d{2}\/\d{4}/);
  if (info.project.name === 'iphone') {
    await page.locator('.mobile-top').dispatchEvent('pointerdown');
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(dialog).toBeHidden();
});

test('trailing net extracts VAT only and is shown as an annual amount', async ({ page }) => {
  const card = await saveSavingsDeal(page, '2024-03-16');
  await tap(card.locator('.quote-breakdown-toggle'));
  const figures = card.locator('.quote-breakdown .preview').first();
  const annualRow = figures.locator('p').filter({ has: page.locator('span', { hasText: /^שכר בסיס \(נפרעים\) לשנה$/ }) });
  await expect(annualRow).toContainText('4,000.00');
  await expect(figures).not.toContainText('חלקי 12');

  await tap(annualRow.getByRole('button', { name: 'איך זה מחושב' }));
  const annual = page.getByRole('dialog', { name: 'איך זה מחושב' });
  await expect(annual).toContainText('הורדנו 10% הוצאות מטה ואז מע״מ 18%');
  await expect(annual).toContainText('3,050.85 ₪');
  await expect(annual).toContainText('4,000 ₪');
  await expect(annual).not.toContainText('1,525.42');
  await expect(annual).not.toContainText('חלקי 12');
  await page.keyboard.press('Escape');
});

test('entering a received amount updates the remaining balance', async ({ page }) => {
  const card = await saveSavingsDeal(page, '2024-04-02');
  const figures = card.locator('.deal-card-amounts');
  await expect(figures.locator('p', { hasText: 'התקבל' })).toHaveCount(0);
  await expect(figures.locator('p', { hasText: 'יתרה לתשלום' })).toHaveCount(0);
  await card.locator('input[id^="received-"]').fill('1500');
  await tap(card.getByRole('button', { name: 'שמירת סכום שהתקבל' }));
  await expect(figures.locator('p', { hasText: 'יתרה לתשלום' })).toContainText('8,500.00');
  await expect(figures.locator('p', { hasText: 'התקבל' })).toContainText('1,500.00');
});

test('client left stays hidden while clawback is switched off', async ({ page }) => {
  const card = await saveSavingsDeal(page, '2024-05-01');
  await expect(card.getByRole('button', { name: 'הלקוח עזב' })).toHaveCount(0);
  await expect(card.locator('input[id^="left-"]')).toHaveCount(0);
});

test('hedge fund variant is hidden from the deal form', async ({ page }) => {
  await page.goto('/deals');
  await page.locator('#productId').selectOption({ label: 'ניהול תיקים' });
  await expect(page.locator('#variantId option', { hasText: 'קרן גידור בנאמנות' })).toHaveCount(0);
});

test('legacy deal without a snapshot shows the legacy help text', async ({ page }) => {
  await page.goto('/deals');
  const legacy = page.locator('article.card', { hasText: '1,234.56' });
  await openDealCard(legacy);
  await tap(legacy.getByRole('button', { name: 'עריכה' }));
  await expect(page.getByRole('dialog')).toContainText('עסקה ישנה – החישוב נשמר לפני מנגנון ההסבר');
});

function jerusalemToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

test('a call due today appears on the today list and marks last contact', async ({ page }) => {
  const today = jerusalemToday();
  const [year, month, day] = today.split('-');
  const shown = `${day}/${month}/${year}`;
  await openClient(page, 'לקוח בדיקה 1');
  const form = await openClientForm(page, 'משימה חדשה', '#new-task-form');
  await expect(form.locator('#task-kind option', { hasText: 'שיחה' })).toHaveCount(1);
  await form.locator('#task-kind').selectOption({ label: 'שיחה' });
  await form.locator('#task-title').fill('שיחת בוקר');
  await fillDateById(page, 'task-due', today);
  await tap(form.getByRole('button', { name: 'שמירת משימה' }));
  await expect(page.getByText('שיחת בוקר')).toBeVisible();

  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'היום', exact: true })).toBeVisible();
  const row = page.locator('article.task-row', { hasText: 'שיחת בוקר' });
  await expect(row).toBeVisible();
  await expect(row.getByRole('link', { name: 'לקוח בדיקה 1' })).toBeVisible();
  await tap(row.getByRole('button', { name: 'בוצע' }));
  await expect(page.getByText('שיחת בוקר')).toHaveCount(0);

  await openClient(page, 'לקוח בדיקה 1');
  await expect(page.getByText(`קשר אחרון: ${shown}`)).toBeVisible();
});

test('dashboard cards open the filtered lists and an empty month is zero', async ({ page }) => {
  await page.goto('/dashboard?month=1999-01');
  for (const name of ['גיוסים מתחילת השנה', 'גיוס נטו', 'עמלת היקף']) {
    await expect(page.getByRole('link', { name })).toContainText('0');
  }
  const netCard = page.locator('article.kpi', { has: page.getByRole('link', { name: 'גיוס נטו' }) });
  await expect(netCard).toContainText('אין פדיונות');

  const cards: Array<{ name: string; url: RegExp; proof: string }> = [
    { name: 'נכסים בניהול', url: /\/clients$/, proof: 'לקוח בדיקה 1' },
    { name: 'לקוחות', url: /\/clients$/, proof: 'לקוח בדיקה 1' },
    { name: 'גיוסים מתחילת השנה', url: /\/deals\?year=1999$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'גיוס נטו', url: /\/deals\?month=1999-01$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'עמלת היקף', url: /\/deals\?month=1999-01$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'משימות להיום', url: /\/tasks\?due=today$/, proof: 'משימות להיום' },
  ];
  for (const card of cards) {
    await page.goto('/dashboard?month=1999-01');
    await tap(page.locator('.kpi-grid').getByRole('link', { name: card.name }));
    await expect(page).toHaveURL(card.url);
    await expect(page.getByText(card.proof).first()).toBeVisible();
  }
});

test('settings hides clawback while the feature is off', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.locator('#clawback-base')).toHaveCount(0);
  await expect(page.getByText('בסיס החזר עמלת היקף')).toHaveCount(0);
});
