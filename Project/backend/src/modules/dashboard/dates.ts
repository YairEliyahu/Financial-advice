function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  const value = parts.find((item) => item.type === type)?.value;
  if (!value) {
    throw new Error('MISSING_DATE_PART');
  }
  return value;
}

export function jerusalemToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return `${part(parts, 'year')}-${part(parts, 'month')}-${part(parts, 'day')}`;
}

export function jerusalemYearMonth(now = new Date()): { year: number; month: number } {
  const today = jerusalemToday(now);
  return { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
}

export function monthBounds(year: number, month: number): { start: string; end: string } {
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  const end = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
  return { start, end };
}

export function yearBounds(year: number): { start: string; end: string } {
  return { start: `${year}-01-01`, end: `${year + 1}-01-01` };
}

export type DashboardRange = 'month' | 'previous' | 'quarter' | 'year' | 'ytd' | 'custom';

export function addMonths(year: number, month: number, delta: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function isoAddDays(iso: string, days: number): string {
  const cursor = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export function trailingMonthKeys(endExclusive: string, count = 12): string[] {
  const lastDay = isoAddDays(endExclusive, -1);
  const end = { year: Number(lastDay.slice(0, 4)), month: Number(lastDay.slice(5, 7)) };
  const start = addMonths(end.year, end.month, -(count - 1));
  return monthStarts(monthBounds(start.year, start.month).start, monthBounds(end.year, end.month).end);
}

export function monthStarts(start: string, end: string): string[] {
  const keys: string[] = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  while (`${year}-${String(month).padStart(2, '0')}-01` < end) {
    keys.push(`${year}-${String(month).padStart(2, '0')}-01`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

export function rangeBounds(
  range: DashboardRange,
  year: number,
  month: number,
  custom?: { from: string; to: string },
): { start: string; end: string } {
  if (range === 'custom') {
    if (!custom) throw new Error('CUSTOM_RANGE');
    return { start: custom.from, end: isoAddDays(custom.to, 1) };
  }
  if (range === 'year') {
    return yearBounds(year);
  }
  if (range === 'ytd') {
    return { start: `${year}-01-01`, end: monthBounds(year, month).end };
  }
  if (range === 'previous') {
    const prev = addMonths(year, month, -1);
    return monthBounds(prev.year, prev.month);
  }
  if (range === 'month') {
    return monthBounds(year, month);
  }
  const startMonth = Math.floor((month - 1) / 3) * 3 + 1;
  const start = monthBounds(year, startMonth).start;
  if (startMonth + 3 > 12) {
    return { start, end: `${year + 1}-01-01` };
  }
  return { start, end: monthBounds(year, startMonth + 3).start };
}

export function previousPeriod(
  range: DashboardRange,
  year: number,
  month: number,
  bounds: { start: string; end: string },
): { start: string; end: string } {
  if (range === 'year') return yearBounds(year - 1);
  if (range === 'ytd') return { start: `${year - 1}-01-01`, end: monthBounds(year - 1, month).end };
  if (range === 'quarter') {
    const startMonth = Math.floor((month - 1) / 3) * 3 + 1;
    const shifted = addMonths(year, startMonth, -3);
    return rangeBounds('quarter', shifted.year, shifted.month);
  }
  if (range === 'month' || range === 'previous') {
    const selected = range === 'previous' ? addMonths(year, month, -1) : { year, month };
    const prev = addMonths(selected.year, selected.month, -1);
    return monthBounds(prev.year, prev.month);
  }
  const length = Math.round(
    (Date.parse(`${bounds.end}T00:00:00Z`) - Date.parse(`${bounds.start}T00:00:00Z`)) / 86_400_000,
  );
  return { start: isoAddDays(bounds.start, -length), end: bounds.start };
}

export function rangeLabel(range: DashboardRange, year: number, month: number): string {
  if (range === 'year' || range === 'ytd') {
    return range === 'ytd' ? `מתחילת ${year}` : String(year);
  }
  if (range === 'month') {
    return hebrewMonthLabel(year, month);
  }
  if (range === 'previous') {
    const prev = addMonths(year, month, -1);
    return hebrewMonthLabel(prev.year, prev.month);
  }
  if (range === 'custom') {
    return 'טווח מותאם';
  }
  const quarter = Math.floor((month - 1) / 3) + 1;
  return `רבעון ${quarter} ${year}`;
}

export function hebrewMonthLabel(year: number, month: number): string {
  const date = new Date(Date.UTC(year, month - 1, 15));
  return new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}
