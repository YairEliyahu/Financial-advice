import { jerusalemToday } from '../dashboard/dates.js';

export function ageInJerusalem(birthDate: string, now = new Date()): number | null {
  return ageOnDate(birthDate, jerusalemToday(now));
}

export function ageOnDate(birthDate: string, todayIso: string): number | null {
  const birth = birthDate.slice(0, 10);
  const today = todayIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    return null;
  }
  let age = Number(today.slice(0, 4)) - Number(birth.slice(0, 4));
  const birthdayThisYear = `${today.slice(0, 4)}-${birth.slice(5)}`;
  if (today < birthdayThisYear) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}
