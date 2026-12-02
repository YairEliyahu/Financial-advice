export const BIRTHDAY_WINDOW_DAYS = 7;

export interface UpcomingBirthday {
  occursOn: string;
  ageTurning: number;
}

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
  return date.toISOString().slice(0, 10);
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function observedBirthday(birthDate: string, year: number): string {
  const month = birthDate.slice(5, 7);
  const day = birthDate.slice(8, 10);
  if (month === '02' && day === '29' && !isLeapYear(year)) {
    return `${year}-02-28`;
  }
  return `${year}-${month}-${day}`;
}

export function nextBirthday(birthDate: string, today: string): UpcomingBirthday | null {
  const birth = birthDate.slice(0, 10);
  const todayIso = today.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || !/^\d{4}-\d{2}-\d{2}$/.test(todayIso) || birth > todayIso) {
    return null;
  }
  const year = Number(todayIso.slice(0, 4));
  const thisYear = observedBirthday(birth, year);
  const occursOn = thisYear >= todayIso ? thisYear : observedBirthday(birth, year + 1);
  const ageTurning = Number(occursOn.slice(0, 4)) - Number(birth.slice(0, 4));
  if (ageTurning < 0) {
    return null;
  }
  return { occursOn, ageTurning };
}

export function birthdayInWindow(birthDate: string, today: string, days = BIRTHDAY_WINDOW_DAYS): UpcomingBirthday | null {
  const next = nextBirthday(birthDate, today);
  if (!next) {
    return null;
  }
  if (next.occursOn > addIsoDays(today.slice(0, 10), days - 1)) {
    return null;
  }
  return next;
}

export function sortByBirthday<T extends { occursOn: string; fullName: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((left, right) => left.occursOn.localeCompare(right.occursOn) || left.fullName.localeCompare(right.fullName, 'he'));
}

export function phoneLinks(phone: string | null): { telHref: string | null; whatsAppHref: string | null } {
  const trimmed = phone?.trim() ?? '';
  if (!trimmed) {
    return { telHref: null, whatsAppHref: null };
  }
  const tel = trimmed.replace(/[^\d+]/g, '');
  const digits = trimmed.replace(/\D/g, '');
  if (!tel || !digits) {
    return { telHref: null, whatsAppHref: null };
  }
  const international = digits.startsWith('0') ? `972${digits.slice(1)}` : digits;
  return { telHref: `tel:${tel}`, whatsAppHref: `https://wa.me/${international}` };
}
