import { describe, expect, it } from 'vitest';
import { birthdayInWindow, observedBirthday, phoneLinks } from './birthdays.js';

describe('birthday window', () => {
  it('wraps from December into January and reports the age turned that year', () => {
    const hit = birthdayInWindow('1990-01-02', '2026-12-30');
    expect(hit).toEqual({ occursOn: '2027-01-02', ageTurning: 37 });
    expect(birthdayInWindow('1990-01-06', '2026-12-30')).toBeNull();
    expect(birthdayInWindow('1990-12-30', '2026-12-30')).toEqual({ occursOn: '2026-12-30', ageTurning: 36 });
  });

  it('shows 29 February on 28 February when the year is not a leap year', () => {
    expect(observedBirthday('1992-02-29', 2026)).toBe('2026-02-28');
    expect(birthdayInWindow('1992-02-29', '2026-02-27')).toEqual({ occursOn: '2026-02-28', ageTurning: 34 });
    expect(birthdayInWindow('1992-02-29', '2026-03-01')).toBeNull();
    expect(observedBirthday('1992-02-29', 2024)).toBe('2024-02-29');
    expect(birthdayInWindow('1992-02-29', '2024-02-27')).toEqual({ occursOn: '2024-02-29', ageTurning: 32 });
  });

  it('builds a tel link and a WhatsApp link for an Israeli mobile number', () => {
    expect(phoneLinks('050-3334455')).toEqual({
      telHref: 'tel:0503334455',
      whatsAppHref: 'https://wa.me/972503334455',
    });
    expect(phoneLinks(null)).toEqual({ telHref: null, whatsAppHref: null });
  });
});
