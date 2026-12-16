import { expect, type Page } from '@playwright/test';

const columnNames = [
  'tenant_id',
  'full_name',
  'normalized_name',
  'id_number',
  'id_number_iv',
  'id_number_ciphertext',
  'password_hash',
  'calculation_snapshot',
  'received_agorot',
  'product_type',
  'manufacturer_type',
  'manufacturer_id',
  'product_id',
  'variant_id',
  'deal_kind_id',
  'asset_id',
  'client_id',
  'agreement_version_id',
  'rule_snapshot',
  'deal_status',
  'reconciliation_status',
  'expected_amount',
  'expected_gross_scope',
  'expected_net_scope',
  'managed_by_me',
  'closed_on',
  'opened_on',
  'birth_date',
  'next_action_text',
  'next_action_date',
  'created_at',
  'updated_at',
  'scope_rate_type',
  'scope_rate_value',
  'decision_key',
  'clawback_snapshot',
  'company_wins',
  'gross_incl_vat',
  'agent_net',
  'per_million',
  'success_fee',
  'ongoing_deposits',
  'calculation_base',
];

const legacyProductNames = ['Shadow', 'יומן הצל'] as const;

export async function assertNoLegacyProductName(page: Page): Promise<void> {
  const visible = `${await page.title()}\n${await page.locator('body').innerText()}`;
  for (const name of legacyProductNames) {
    expect(visible, `screen still shows the old product name “${name}”`).not.toContain(name);
  }
}

export async function findRawKeys(page: Page): Promise<string[]> {
  const text = await page.locator('body').innerText();
  const found = new Set<string>();
  for (const match of text.match(/[A-Z_]{3,}/g) ?? []) {
    found.add(match);
  }
  const haystack = text.toLowerCase();
  for (const name of columnNames) {
    const pattern = new RegExp(`(^|[^a-z0-9_])${name}([^a-z0-9_]|$)`, 'i');
    if (pattern.test(haystack)) found.add(name);
  }
  return [...found];
}
