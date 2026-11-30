import { describe, expect, it } from 'vitest';
import { normalizePhone } from './password.js';

describe('normalizePhone', () => {
  it('maps local, international, and trunkless Israeli mobiles to one value', () => {
    expect(normalizePhone('0527078528')).toBe('0527078528');
    expect(normalizePhone('052-707-8528')).toBe('0527078528');
    expect(normalizePhone('+972527078528')).toBe('0527078528');
    expect(normalizePhone('972527078528')).toBe('0527078528');
    expect(normalizePhone('+972 52 707 8528')).toBe('0527078528');
    expect(normalizePhone('527078528')).toBe('0527078528');
  });
});