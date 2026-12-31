import { expect, type Locator } from '@playwright/test';

export async function openDealCard(card: Locator): Promise<void> {
  const toggle = card.locator('.deal-card-accordion');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await toggle.click({ force: true });
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.deal-card-body')).toBeVisible();
}
