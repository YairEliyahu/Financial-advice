import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertNoLegacyProductName } from './textGuard';

test.afterEach(async ({ page }) => {
  await assertNoLegacyProductName(page);
});

async function fillDate(scope: Locator, iso: string): Promise<void> {
  const [year, month, day] = iso.split('-');
  await scope.getByRole('textbox', { name: 'יום' }).fill(day ?? '');
  await scope.getByRole('textbox', { name: 'חודש' }).fill(month ?? '');
  await scope.getByRole('textbox', { name: 'שנה' }).fill(year ?? '');
  await scope.getByRole('textbox', { name: 'שנה' }).press('Tab');
}

async function fillDateById(page: Page, id: string, iso: string): Promise<void> {
  const root = page.locator(`[id="${id}"]`).locator('xpath=ancestor::*[contains(@class,"date-field")]');
  await fillDate(root, iso);
}

function holding(page: Page, label: 'בניהולי' | 'לא בניהולי'): Locator {
  const pattern = label === 'בניהולי' ? /^בניהולי$/ : /^לא בניהולי$/;
  return page.locator('.asset-total').filter({ has: page.locator('span', { hasText: pattern }) });
}

async function openClient(page: Page, name: string): Promise<void> {
  await page.goto('/clients');
  const row = page.locator('tr', { hasText: name });
  await row.getByRole('button', { name: 'פרטים' }).click();
  await expect(page.getByRole('dialog', { name: 'כרטיס לקוח' })).toBeVisible();
}

async function saveSavingsDeal(page: Page, date: string): Promise<Locator> {
  await page.goto('/deals');
  await page.locator('#dealDate').fill(date);
  await page.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await page.locator('#manufacturerId').selectOption({ label: 'הפניקס' });
  await page.locator('#productId').selectOption({ label: 'חיסכון' });
  await page.locator('#expectedAmount').fill('1000000');
  const form = page.locator('form.card');
  await expect(form.getByText('3,813.56').first()).toBeVisible();
  await form.getByRole('button', { name: 'שמירת עסקה' }).click();
  const [year, month, day] = date.split('-');
  const card = page.locator('article.card', { hasText: `${day}/${month}/${year}` });
  await expect(card.getByText('3,813.56').first()).toBeVisible();
  return card;
}

test('client assets update totals and exclude a closed asset', async ({ page }) => {
  await openClient(page, 'לקוח בדיקה 1');
  await page.getByRole('button', { name: 'הוספת נכס' }).click();
  const form = page.locator('form.asset-form');
  await form.locator('#product-new').selectOption({ label: 'חיסכון' });
  await form.locator('#company-new').selectOption({ label: 'הפניקס' });
  await fillDateById(page, 'opened-new', '2026-01-10');
  await fillDateById(page, 'asset-asof', '2026-01-10');
  await form.locator('#asset-balance').fill('100000');
  await form.getByRole('button', { name: 'הוספת נכס' }).click();
  await expect(holding(page, 'בניהולי')).toContainText('100,000.00');
  await expect(holding(page, 'לא בניהולי')).toContainText('0.00');

  const managed = page.locator('.asset-card', { hasText: '100,000.00' });
  await managed.getByRole('button', { name: 'עדכון יתרה' }).click();
  const balanceForm = managed.locator('form.asset-form');
  await fillDate(balanceForm.locator('.date-field'), '2026-06-10');
  await balanceForm.getByLabel('יתרה').fill('250000');
  await balanceForm.getByRole('button', { name: 'שמירת העדכון' }).click();
  await expect(holding(page, 'בניהולי')).toContainText('250,000.00');
  await expect(managed).toContainText('250,000.00');
  await expect(managed).toContainText('100,000.00');

  await page.getByRole('button', { name: 'הוספת נכס' }).click();
  const externalForm = page.locator('form.asset-form');
  await externalForm.locator('#product-new').selectOption({ label: 'גמל להשקעה' });
  await externalForm.locator('#company-new').selectOption({ label: 'כלל' });
  await externalForm.getByRole('checkbox', { name: 'בניהולי' }).uncheck();
  await fillDateById(page, 'opened-new', '2026-02-01');
  await fillDateById(page, 'asset-asof', '2026-02-01');
  await externalForm.locator('#asset-balance').fill('40000');
  await externalForm.getByRole('button', { name: 'הוספת נכס' }).click();
  await expect(holding(page, 'בניהולי')).toContainText('250,000.00');
  await expect(holding(page, 'לא בניהולי')).toContainText('40,000.00');

  const openManaged = page.locator('.asset-card', { hasText: '250,000.00' });
  await openManaged.getByRole('button', { name: 'סגירת נכס' }).click();
  await fillDate(openManaged.locator('form.asset-form .date-field'), '2026-11-01');
  await openManaged.getByRole('button', { name: 'סגירה' }).click();
  await expect(openManaged.getByText('סגור')).toBeVisible();
  await expect(holding(page, 'בניהולי')).toContainText('0.00');
  await expect(holding(page, 'לא בניהולי')).toContainText('40,000.00');
  await expect(holding(page, 'בניהולי')).not.toContainText('250,000.00');
});

test('savings scope deal shows the net and the waterfall explanation', async ({ page }, info) => {
  const card = await saveSavingsDeal(page, '2024-03-15');
  const net = card.locator('.preview p', { hasText: '3,813.56' }).filter({ has: page.getByRole('button', { name: 'איך זה מחושב' }) });
  await net.getByRole('button', { name: 'איך זה מחושב' }).click();
  const dialog = page.getByRole('dialog', { name: 'איך זה מחושב' });
  await expect(dialog).toBeVisible();
  const text = (await dialog.innerText()).replace(/\s+/g, ' ');
  for (const amount of ['10,000 ₪', '9,000 ₪', '4,500 ₪', '3,813.56 ₪']) {
    expect(text).toContain(amount);
  }
  expect(text).toMatch(/\d{2}\/\d{2}\/\d{4}/);
  if (info.project.name === 'iphone') {
    await page.getByRole('heading', { name: 'עסקאות והלימה' }).click();
  } else {
    await page.keyboard.press('Escape');
  }
  await expect(dialog).toBeHidden();
});

test('trailing net extracts VAT only and monthly is annual divided by 12', async ({ page }) => {
  const card = await saveSavingsDeal(page, '2024-03-16');
  const figures = card.locator('.preview').first();
  const annualRow = figures.locator('p').filter({ has: page.locator('span', { hasText: /^נפרעים לשנה$/ }) });
  const monthlyRow = figures.locator('p').filter({ has: page.locator('span', { hasText: /^נפרעים$/ }) });
  await expect(annualRow).toContainText('4,000.00');
  await expect(monthlyRow).toContainText('333.33');

  await annualRow.getByRole('button', { name: 'איך זה מחושב' }).click();
  const annual = page.getByRole('dialog', { name: 'איך זה מחושב' });
  await expect(annual).toContainText('הורדנו רק מע״מ');
  await expect(annual).toContainText('3,389.83 ₪');
  await expect(annual).toContainText('4,000 ₪');
  await expect(annual).not.toContainText('1,525.42');
  await page.keyboard.press('Escape');

  await monthlyRow.getByRole('button', { name: 'איך זה מחושב' }).click();
  const monthly = page.getByRole('dialog', { name: 'איך זה מחושב' });
  await expect(monthly).toContainText('4,000 ₪');
  await expect(monthly).toContainText('חלקי 12');
  await expect(monthly).toContainText('333.33');
});

test('entering a received amount updates the remaining balance', async ({ page }) => {
  const card = await saveSavingsDeal(page, '2024-04-02');
  const figures = card.locator('.preview').first();
  await expect(figures.locator('p', { hasText: 'יתרה' })).toContainText('10,000.00');
  await card.locator('input[id^="received-"]').fill('1500');
  await card.getByRole('button', { name: 'שמירת סכום שהתקבל' }).click();
  await expect(figures.locator('p', { hasText: 'יתרה' })).toContainText('8,500.00');
  await expect(figures.locator('p', { hasText: 'התקבל' })).toContainText('1,500.00');
});

test('client left claws back before 12 months and not on the 12th month', async ({ page }) => {
  const early = await saveSavingsDeal(page, '2024-05-01');
  await early.locator('input[id^="left-"]').fill('2025-04-01');
  await early.getByRole('button', { name: 'הלקוח עזב' }).click();
  await expect(early).toContainText('החזר עמלת היקף:');
  await expect(early).toContainText('-10,000.00');

  const later = await saveSavingsDeal(page, '2024-06-01');
  await later.locator('input[id^="left-"]').fill('2025-06-01');
  await later.getByRole('button', { name: 'הלקוח עזב' }).click();
  await expect(later).toContainText('אין החזר עמלת היקף. מועד העזיבה אינו לפני תום תקופת ההחזר');
  await expect(later).not.toContainText('החזר עמלת היקף:');
});

test('success fee with no base blocks save and shows the Hebrew reason', async ({ page }) => {
  await page.goto('/deals');
  await page.locator('#clientId').selectOption({ label: 'לקוח בדיקה 1' });
  await page.locator('#manufacturerId').selectOption({ label: 'איביאי' });
  await page.locator('#productId').selectOption({ label: 'ניהול תיקים' });
  await page.locator('#variantId').selectOption({ label: 'קרן גידור בנאמנות' });
  await page.locator('#dealDate').fill('2024-07-01');
  await page.locator('#expectedAmount').fill('1000000');
  const form = page.locator('form.card');
  await expect(form).toContainText('בסיס דמי הצלחה');
  await expect(form).toContainText('ממתין להחלטה');
  await expect(form.getByRole('button', { name: 'שמירת עסקה' })).toBeDisabled();
});

test('legacy deal without a snapshot shows the legacy help text', async ({ page }) => {
  await page.goto('/deals');
  const legacy = page.locator('article.card', { hasText: '1,234.56' });
  await legacy.getByRole('button', { name: 'עריכה' }).click();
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
  await page.getByRole('button', { name: 'משימה חדשה' }).click();
  const form = page.locator('form.task-form');
  await form.locator('#task-kind').selectOption({ label: 'שיחה' });
  await form.locator('#task-title').fill('שיחת בוקר');
  await fillDateById(page, 'task-due', today);
  await form.getByRole('button', { name: 'שמירת משימה' }).click();
  await expect(page.getByText('שיחת בוקר')).toBeVisible();

  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'היום', exact: true })).toBeVisible();
  const row = page.locator('article.task-row', { hasText: 'שיחת בוקר' });
  await expect(row).toBeVisible();
  await expect(row.getByRole('link', { name: 'לקוח בדיקה 1' })).toBeVisible();
  await row.getByRole('button', { name: 'בוצע' }).click();
  await expect(page.getByText('שיחת בוקר')).toHaveCount(0);

  await openClient(page, 'לקוח בדיקה 1');
  await expect(page.getByText(`קשר אחרון: ${shown}`)).toBeVisible();
});

test('dashboard cards open the filtered lists and an empty month is zero', async ({ page }) => {
  await page.goto('/dashboard?month=1999-01');
  for (const name of ['גיוסים החודש', 'גיוסים מתחילת השנה', 'גיוס נטו', 'עמלת היקף', 'נפרעים חודשיים']) {
    await expect(page.getByRole('link', { name })).toContainText('0');
  }
  const netCard = page.locator('article.kpi', { has: page.getByRole('link', { name: 'גיוס נטו' }) });
  await expect(netCard).toContainText('אין משיכות');

  const cards: Array<{ name: string; url: RegExp; proof: string }> = [
    { name: 'נכסים בניהול', url: /\/clients$/, proof: 'לקוח בדיקה 1' },
    { name: 'לקוחות', url: /\/clients$/, proof: 'לקוח בדיקה 1' },
    { name: 'גיוסים החודש', url: /\/deals\?month=1999-01$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'גיוסים מתחילת השנה', url: /\/deals\?year=1999$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'גיוס נטו', url: /\/deals\?month=1999-01$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'עמלת היקף', url: /\/deals\?month=1999-01$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'נפרעים חודשיים', url: /\/deals\?month=1999-01$/, proof: 'אין עסקאות בטווח הזה' },
    { name: 'משימות להיום', url: /\/tasks\?due=today$/, proof: 'משימות להיום' },
  ];
  for (const card of cards) {
    await page.goto('/dashboard?month=1999-01');
    await page.locator('.kpi-grid').getByRole('link', { name: card.name }).click();
    await expect(page).toHaveURL(card.url);
    await expect(page.getByText(card.proof).first()).toBeVisible();
  }
});

test('settings clawback base uses Hebrew labels', async ({ page }) => {
  await page.goto('/settings');
  const select = page.locator('#clawback-base');
  await expect(select).toBeVisible();
  await expect(select.locator('option[value="gross_incl_vat"]')).toHaveText('ברוטו כולל מע״מ');
  await expect(select.locator('option[value="agent_net"]')).toHaveText('נטו ליועץ');
  await expect(page.getByLabel('בסיס החזר עמלת היקף')).toBeVisible();
});
