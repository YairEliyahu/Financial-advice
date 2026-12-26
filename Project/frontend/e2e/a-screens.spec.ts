import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { runDatabaseScript } from './db';
import { collectLayoutIssues, formatLayoutIssues, type LayoutIssue } from './layout';
import { assertNoLegacyProductName, findRawKeys } from './textGuard';

const widths = [360, 390, 768, 1024, 1280, 1440] as const;

test.beforeAll(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

test.beforeEach(async () => {
  await runDatabaseScript('db/e2eReset.ts');
});

async function openScreen(page: Page, route: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: width < 500 ? 844 : width === 1280 ? 720 : 900 });
  await page.goto(route);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('h1').first()).toBeVisible();
}

async function audit(page: Page, tapTargets: boolean): Promise<void> {
  await assertNoLegacyProductName(page);
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
  });
  await page.evaluate(() => window.scrollTo(0, 0));
  const top = await collectLayoutIssues(page, { tapTargets });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const bottom = await collectLayoutIssues(page, { tapTargets });
  const issues: LayoutIssue[] = [...top, ...bottom];
  const raw = await findRawKeys(page);
  const axe = await new AxeBuilder({ page }).exclude('nextjs-portal').analyze();
  const violations = axe.violations.filter((item) => item.impact === 'serious' || item.impact === 'critical');
  const lines = [
    ...issues.map((issue) => `${issue.kind}: ${issue.selector} — ${issue.detail}`),
    ...raw.map((key) => `raw-key: body — ${key}`),
    ...violations.map((item) => {
      const nodes = item.nodes
        .slice(0, 3)
        .map((node) => node.target.join(' '))
        .join('; ');
      return `axe-${item.impact}: ${item.id} — ${item.help} (${nodes})`;
    }),
  ];
  expect(lines, formatLayoutIssues(issues)).toEqual([]);
}

function masks(page: Page) {
  return [
    page.locator('.period'),
    page.locator('input[type="date"]'),
    page.locator('.date-control'),
    page.locator('.kpi-value'),
    page.locator('.kpi-sub'),
    page.locator('.birthday-card'),
  ];
}

/** audit() ends scrolled to the bottom; finish that scroll so the sticky sidebar is captured in one place. */
async function settleAtBottom(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
}

async function seedDashboardHoldings(): Promise<void> {
  await runDatabaseScript('db/e2eDashboardHoldings.ts');
}

async function seedForecastBook(): Promise<void> {
  await runDatabaseScript('db/e2eForecastBook.ts');
}

test.describe('responsive screens', () => {
  for (const width of widths) {
    test(`dashboard ${width}`, async ({ page }, info) => {
      await seedDashboardHoldings();
      await openScreen(page, '/dashboard', width);
      await expect(page.getByRole('link', { name: 'גיוסים מתחילת השנה' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'נכסים לפי מוסד' })).toBeVisible();
      if (width === 1440 || width === 390) {
        const tile = page.locator('article.metric-tile', { has: page.getByRole('heading', { name: 'עמלת היקף' }) });
        const help = tile.getByRole('button', { name: 'איך זה מחושב' });
        if (info.project.name === 'iphone') {
          await help.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
          await help.dispatchEvent('click');
        } else {
          await help.click();
        }
        await expect(page.getByRole('dialog')).toContainText('בפועל');
        await expect(page.getByRole('dialog')).toContainText('קלאוובק');
        const value = tile.locator('.metric-value');
        await expect(value).toBeVisible();
        const wrapped = await value.evaluate((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const tops = [...range.getClientRects()].map((rect) => Math.round(rect.top));
          return new Set(tops).size > 1;
        });
        expect(wrapped).toBe(false);
        if (info.project.name === 'iphone') {
          await page.locator('.mobile-top').dispatchEvent('pointerdown');
        } else {
          await page.keyboard.press('Escape');
        }
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      await audit(page, info.project.name === 'iphone');
      if (info.project.name === 'desktop' && width === 1440) {
        const fold = await page.locator('.targets-card').evaluate((el) => el.getBoundingClientRect().bottom + window.scrollY);
        const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
        expect(fold, 'charts, primary row, strip, and the product-group targets stay reachable').toBeLessThanOrEqual(1800);
        expect(pageHeight, 'dashboard stays within about two and a half screens').toBeLessThanOrEqual(3200);
      }
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await page.screenshot({ path: `e2e/screenshots/dashboard-${info.project.name}-${width}.png`, fullPage: true, animations: 'disabled' });
        await expect(page).toHaveScreenshot('dashboard.png', {
          fullPage: true,
          mask: [...masks(page), page.locator('.page-head .summary')],
          animations: 'disabled',
          caret: 'hide',
          maxDiffPixels: 4000,
        });
      }
      const trailingCard = page.locator('article', { has: page.getByRole('heading', { name: 'הכנסה חודשית מנפרעים', exact: true }) });
      if (await trailingCard.getByRole('button', { name: 'פירוט חישוב' }).count()) {
        await trailingCard.getByRole('button', { name: 'פירוט חישוב' }).click();
        await expect(page.getByRole('dialog', { name: 'הכנסה חודשית מנפרעים' })).toContainText(
          'סך הנפרעים החודשיים הצפויים מכל המוצרים הפעילים, נטו אחרי מטה ומע״מ. בניהול תיקים יורד גם חלק השותף.',
        );
        await page.keyboard.press('Escape');
      }
    });

    test(`dashboard empty month ${width}`, async ({ page }, info) => {
      await seedDashboardHoldings();
      await openScreen(page, '/dashboard?month=1999-01', width);
      await expect(page.getByRole('link', { name: 'גיוסים מתחילת השנה' })).toContainText('0');
      await expect(page.getByRole('link', { name: 'גיוס נטו' })).toContainText('0');
      await expect(page.getByRole('link', { name: 'עמלת היקף' })).toContainText('0');
      await expect(page.getByRole('heading', { name: 'נכסים לפי מוסד' })).toBeVisible();
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await expect(page).toHaveScreenshot('dashboard-empty.png', {
          fullPage: true,
          mask: [...masks(page), page.locator('.page-head .summary')],
          animations: 'disabled',
          caret: 'hide',
          maxDiffPixels: 4000,
        });
      }
    });

    test(`clients list ${width}`, async ({ page }, info) => {
      await runDatabaseScript('db/e2eSearchFixtures.ts');
      await openScreen(page, '/clients', width);
      await expect(page.getByText('לקוח בדיקה 1')).toBeVisible();
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await expect(page).toHaveScreenshot('clients.png', { fullPage: true, mask: masks(page), animations: 'disabled', caret: 'hide', maxDiffPixels: 300 });
      }
    });

    test(`client card ${width}`, async ({ page }, info) => {
      await runDatabaseScript('db/e2eSearchFixtures.ts');
      await openScreen(page, '/clients', width);
      const row = page.locator('tr', { hasText: 'לקוח בדיקה 2' });
      const details = row.getByRole('button', { name: 'פרטים' });
      await details.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
      await details.dispatchEvent('click');
      await expect(page.getByRole('dialog', { name: 'כרטיס לקוח' })).toBeVisible();
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        // Other specs archive and restore this client; the timeline shows those dates.
        await expect(page.locator('.drawer')).toHaveScreenshot('client-card.png', {
          mask: [...masks(page), page.locator('.drawer .activity')],
          animations: 'disabled',
          caret: 'hide',
        });
      }
    });

    test(`deals list ${width}`, async ({ page }, info) => {
      await openScreen(page, '/deals', width);
      const legacy = page.locator('article.card', { hasText: '1,234.56' });
      await expect(legacy).toBeVisible();
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await expect(legacy).toHaveScreenshot('deals-list.png', { mask: masks(page), animations: 'disabled', caret: 'hide', maxDiffPixels: 500 });
      }
    });

    test(`deal form ${width}`, async ({ page }, info) => {
      await openScreen(page, '/deals', width);
      const form = page.locator('form.card');
      await expect(form.getByRole('heading', { name: 'עסקה חדשה' })).toBeVisible();
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await expect(form).toHaveScreenshot('deal-form.png', { mask: masks(page), animations: 'disabled', caret: 'hide' });
      }
    });

    test(`today ${width}`, async ({ page }, info) => {
      await runDatabaseScript('db/e2eSearchFixtures.ts');
      await openScreen(page, '/today', width);
      await expect(page.getByRole('heading', { name: 'היום', exact: true })).toBeVisible();
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await settleAtBottom(page);
        // The quarterly update task names the current quarter and its start date.
        await expect(page).toHaveScreenshot('today.png', {
          fullPage: true,
          mask: [...masks(page), page.locator('.task-group .task-list')],
          animations: 'disabled',
          caret: 'hide',
          maxDiffPixels: 200,
        });
      }
    });

    test(`forecast ${width}`, async ({ page }, info) => {
      await seedForecastBook();
      await openScreen(page, '/forecast', width);
      await expect(page.getByRole('heading', { name: 'תחזית שנתית לחשבונית' })).toBeVisible();
      const table = page.locator('table.forecast-table');
      await expect(table).toBeVisible();
      for (const name of ['הפניקס', 'כלל', 'אלטשולר שחם']) {
        await expect(table.getByText(name, { exact: true })).toBeVisible();
      }
      await expect(table.getByText('סה״כ', { exact: true })).toBeVisible();
      await expect(page.getByText('הפקדות')).toHaveCount(0);
      if (width >= 1024) {
        await expect(table.getByRole('columnheader', { name: 'היקף נטו (לפני מע״מ)' })).toBeVisible();
        await expect(table.getByRole('columnheader', { name: 'סה״כ לחשבונית (כולל מע״מ)' })).toBeVisible();
      }
      const wrapped = await table.locator('.ils').evaluateAll((nodes) =>
        nodes.some((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          const tops = [...range.getClientRects()].map((rect) => Math.round(rect.top));
          return new Set(tops).size > 1;
        }),
      );
      expect(wrapped).toBe(false);
      const legend = page.getByRole('group', { name: 'בסיס העמודות' });
      await expect(legend.getByText('היקף', { exact: true })).toBeVisible();
      await expect(legend.getByText('נפרעים', { exact: true })).toBeVisible();
      await expect(legend.getByText('חשבונית', { exact: true })).toBeVisible();
      const help = page.getByRole('banner').getByRole('button', { name: 'איך זה מחושב' });
      if (width >= 1024) {
        await expect(table.getByRole('columnheader', { name: /היקף נטו/ }).getByRole('button', { name: 'איך זה מחושב' })).toBeVisible();
        await expect(table.getByRole('columnheader', { name: /נפרעים שנתי נטו/ }).getByRole('button', { name: 'איך זה מחושב' })).toBeVisible();
        await expect(table.getByRole('columnheader', { name: /סה״כ לחשבונית/ }).getByRole('button', { name: 'איך זה מחושב' })).toBeVisible();
      }
      if (info.project.name === 'iphone') {
        await help.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
        await help.dispatchEvent('click');
      } else {
        await help.click();
      }
      await expect(page.getByRole('dialog')).toContainText('התיק המנוהל');
      await expect(page.getByRole('dialog')).toContainText('1.18');
      if (info.project.name === 'iphone') {
        await page.locator('.mobile-top').dispatchEvent('pointerdown');
      } else {
        await page.keyboard.press('Escape');
      }
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await page.screenshot({ path: `e2e/screenshots/forecast-${info.project.name}-${width}.png`, fullPage: true, animations: 'disabled' });
        await expect(page).toHaveScreenshot('forecast.png', {
          fullPage: true,
          mask: masks(page),
          animations: 'disabled',
          caret: 'hide',
        });
      }
    });

    test(`settings ${width}`, async ({ page }, info) => {
      await openScreen(page, '/settings', width);
      await expect(page.getByRole('heading', { name: 'הגדרות' })).toBeVisible();
      await audit(page, info.project.name === 'iphone');
      if ((info.project.name === 'desktop' && width === 1440) || (info.project.name === 'iphone' && width === 390)) {
        await settleAtBottom(page);
        await expect(page).toHaveScreenshot('settings.png', {
          fullPage: true,
          mask: masks(page),
          animations: 'disabled',
          caret: 'hide',
          maxDiffPixels: 4000,
        });
      }
      await page.getByRole('button', { name: 'תעריפים' }).click();
      await expect(page.getByText('0.35% שנתי ברוטו, לפני מטה, חלק שותף ומע״מ').first()).toBeVisible();
    });
  }
});

test('signed-out login does not show the old product name', async ({ browser }, testInfo) => {
  const context = await browser.newContext({
    ...testInfo.project.use,
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'כניסה' })).toBeVisible();
  await expect(page.locator('.brand-name')).toHaveText('Advisor360');
  await expect(page.locator('.brand-tagline')).toHaveText('מערכת ניהול ליועצים פיננסים');
  await assertNoLegacyProductName(page);
  await context.close();
});
