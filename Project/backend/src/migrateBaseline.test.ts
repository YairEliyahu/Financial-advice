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
];

describe('migration baseline', () => {
  it('marks nothing until the tier replacement is present', () => {
    expect(verifiedBaselineFile(files, [false, false, false, false, false, false])).toBeNull();
  });

  it('stops at the last contiguous milestone after the tier shape', () => {
    expect(verifiedBaselineFile(files, [true, true, true, false, false, false])).toBe('019_dashboard_revenue.sql');
  });

  it('does not skip a gap to a later milestone', () => {
    expect(verifiedBaselineFile(files, [true, false, true, true, true, true])).toBe('017_clawback_tiers.sql');
  });

  it('includes 022 only when that schema is present', () => {
    expect(verifiedBaselineFile(files, [true, true, true, true, true, true])).toBe('022_target_groups_followups.sql');
  });
});
