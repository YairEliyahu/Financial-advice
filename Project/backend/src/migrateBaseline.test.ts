import { describe, expect, it } from 'vitest';
import { verifiedBaselineFile } from '../db/apply.js';

const files = [
  '006_runtime_role.sql',
  '007_seed_idempotent.sql',
  '017_clawback_tiers.sql',
  '018_client_import.sql',
  '019_dashboard_revenue.sql',
  '020_quarterly_balances.sql',
  '021_advisor_rates_catalog.sql',
  '022_target_groups_followups.sql',
  '023_pension_contribution.sql',
  '024_institution_types.sql',
];

describe('migration baseline', () => {
  it('marks nothing until the tier replacement is present', () => {
    expect(verifiedBaselineFile(files, [false, false, false, false, false, false, false, false])).toBeNull();
  });

  it('stops at the last contiguous milestone after the tier shape', () => {
    expect(verifiedBaselineFile(files, [true, true, true, false, false, false, false, false])).toBe('019_dashboard_revenue.sql');
  });

  it('does not skip a gap to a later milestone', () => {
    expect(verifiedBaselineFile(files, [true, false, true, true, true, true, true, true])).toBe('017_clawback_tiers.sql');
  });

  it('stops at 022 when the pension contribution function is absent', () => {
    expect(verifiedBaselineFile(files, [true, true, true, true, true, true, false, false])).toBe('022_target_groups_followups.sql');
  });

  it('includes 023 only when that function is present', () => {
    expect(verifiedBaselineFile(files, [true, true, true, true, true, true, true, false])).toBe('023_pension_contribution.sql');
  });

  it('includes 024 only when the institution type function is present', () => {
    expect(verifiedBaselineFile(files, [true, true, true, true, true, true, true, true])).toBe('024_institution_types.sql');
  });
});
