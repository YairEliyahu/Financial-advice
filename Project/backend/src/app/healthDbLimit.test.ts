import { describe, expect, it } from 'vitest';
import { allowHealthDb } from './healthDbLimit.js';

describe('health database rate limit', () => {
  it('allows 30 checks in a minute and blocks the next one', () => {
    const ip = '203.0.113.8';
    for (let i = 0; i < 30; i += 1) expect(allowHealthDb(ip, 1_000)).toBe(true);
    expect(allowHealthDb(ip, 1_000)).toBe(false);
    expect(allowHealthDb(ip, 61_000)).toBe(true);
  });
});