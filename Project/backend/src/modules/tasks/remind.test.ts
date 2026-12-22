import { describe, expect, it } from 'vitest';
import { remindOnFromLead } from './remind.js';

describe('task reminder lead', () => {
  it('defaults to the due date and can fire earlier or not at all', () => {
    expect(remindOnFromLead('2026-12-22', undefined)).toBe('2026-12-22');
    expect(remindOnFromLead('2026-12-22', 'due')).toBe('2026-12-22');
    expect(remindOnFromLead('2026-12-22', '1')).toBe('2026-12-21');
    expect(remindOnFromLead('2026-12-22', '3')).toBe('2026-12-19');
    expect(remindOnFromLead('2026-12-22', '7')).toBe('2026-12-15');
    expect(remindOnFromLead('2026-12-22', 'none')).toBeNull();
  });
});
