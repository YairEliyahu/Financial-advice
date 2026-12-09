import { shekelsToAgorot } from '../commission/money.js';
import { canonicalIsraeliId, israeliIdProblem } from './idNumber.js';
import { levenshtein, normalizeClientName } from './names.js';

/** A problem the advisor can see, and a fix we suggest only when the intent is clear. */
export interface CellIssue {
  key: string;
  header: string;
  severity: 'error' | 'warning';
  /** Plain Hebrew: what is wrong and how to fix it. */
  message: string;
  suggestion?: string;
}

export interface PreviewCell {
  key: string;
  header: string;
  value: string;
}

const UNIT = '\u001f';

export function cellKey(scope: 'client' | 'product', rowId: string, header: string): string {
  return `${scope}${UNIT}${rowId}${UNIT}${header}`;
}

export function parseCellKey(key: string): { scope: 'client' | 'product'; rowId: string; header: string } | null {
  const [scope, rowId, header] = key.split(UNIT);
  if ((scope !== 'client' && scope !== 'product') || !rowId || !header) return null;
  return { scope, rowId, header };
}

export function formatIsraeliDate(iso: string): string {
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

function validDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 2200) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return probe.toISOString().slice(0, 10);
}

/** Dates written as text, including a two-digit year. Does not decide whether to accept them. */
export function parseLooseDate(raw: string, today: string): string | null {
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  const full = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
  const short = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2})$/.exec(trimmed);
  let year: number;
  let month: number;
  let day: number;
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (full) {
    day = Number(full[1]);
    month = Number(full[2]);
    year = Number(full[3]);
  } else if (short) {
    day = Number(short[1]);
    month = Number(short[2]);
    const yy = Number(short[3]);
    const pivot = Number(today.slice(2, 4)) + 1;
    year = yy <= pivot ? 2000 + yy : 1900 + yy;
  } else {
    return null;
  }
  return validDate(year, month, day);
}

function cleanDateText(raw: string): boolean {
  const trimmed = raw.trim();
  return /^\d{2}\/\d{2}\/\d{4}$/.test(trimmed) || /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
}

export interface DateReview {
  iso: string | null;
  message: string | null;
  suggestion?: string;
}

/**
 * A future date suggests the same day and month last year, when that day is not itself in the future.
 * A date written as text suggests the parsed day/month/year. Nothing here is applied by itself.
 */
export function reviewDate(raw: string, today: string, label: string): DateReview {
  const trimmed = raw.trim();
  if (!trimmed) return { iso: null, message: null };
  const iso = parseLooseDate(trimmed, today);
  if (!iso) return { iso: null, message: `${label} לא ברור. כתבו אותו כך: 01/12/2026.` };
  const shown = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(trimmed) || /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : formatIsraeliDate(iso);
  if (iso > today) {
    const [year, month, day] = iso.split('-').map(Number);
    const previous = validDate((year ?? 0) - 1, month ?? 0, day ?? 0);
    if (previous && previous <= today) {
      return {
        iso: null,
        message: `התאריך ${shown} עתידי. כנראה התכוונת ל-${previous.slice(0, 4)}?`,
        suggestion: formatIsraeliDate(previous),
      };
    }
    return { iso: null, message: `התאריך ${shown} עתידי. כתבו תאריך שכבר עבר.` };
  }
  if (!cleanDateText(trimmed)) {
    const suggestion = formatIsraeliDate(iso);
    return { iso: null, message: `התאריך כתוב כטקסט. הערך המוצע הוא ${suggestion}.`, suggestion };
  }
  return { iso, message: null };
}

export interface AmountReview {
  agorot: number | null;
  message: string | null;
  suggestion?: string;
}

function canonicalAmount(agorot: bigint): string {
  const whole = agorot / 100n;
  const fraction = agorot % 100n;
  return fraction === 0n ? whole.toString() : `${whole}.${fraction.toString().padStart(2, '0')}`;
}

/** ₪, commas and spaces suggest the plain number. A negative amount is an error with no suggestion. */
export function reviewAmount(raw: string): AmountReview {
  const trimmed = raw.trim();
  if (!trimmed) return { agorot: null, message: null };
  const stripped = trimmed.replace(/[₪\s,\u00a0]/g, '');
  if (stripped.startsWith('-')) {
    return { agorot: null, message: 'הסכום שלילי. כתבו סכום של אפס או יותר, בלי סימן מינוס.' };
  }
  if (!/^\d+(\.\d+)?$/.test(stripped)) {
    return { agorot: null, message: 'הסכום לא ברור. כתבו מספר בלבד, למשל 120000.' };
  }
  let agorot: bigint;
  try {
    agorot = shekelsToAgorot(stripped);
  } catch {
    return { agorot: null, message: 'הסכום לא ברור. כתבו מספר בלבד, למשל 120000.' };
  }
  if (agorot > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { agorot: null, message: 'הסכום גדול מדי. פצלו אותו או בדקו אותו.' };
  }
  if (trimmed !== stripped) {
    const suggestion = canonicalAmount(agorot);
    return { agorot: null, message: `הסכום כולל סימן, פסיקים או רווחים. המספר עצמו הוא ${suggestion}.`, suggestion };
  }
  return { agorot: Number(agorot), message: null };
}

export interface IdReview {
  digits: string | null;
  message: string | null;
  suggestion?: string;
}

/** Fewer than 9 digits suggests the zero-padded number when the check digit fits. A wrong check digit asks him to look again. */
export function reviewIsraeliId(raw: string): IdReview {
  const trimmed = raw.trim();
  if (!trimmed) return { digits: null, message: null };
  const problem = israeliIdProblem(trimmed);
  const padded = canonicalIsraeliId(trimmed);
  if (problem == null && padded) {
    if (trimmed === padded) return { digits: padded, message: null };
    return {
      digits: null,
      message: `בת"ז יש רווחים או ספרות חסרות. המספר המלא הוא ${padded}.`,
      suggestion: padded,
    };
  }
  const compact = trimmed.replace(/[\s-]/g, '');
  if (/^\d{1,8}$/.test(compact)) {
    const candidate = compact.padStart(9, '0');
    if (israeliIdProblem(candidate) == null) {
      return {
        digits: null,
        message: `בת"ז יש ${compact.length} ספרות. אם חסרים אפסים בהתחלה, המספר המלא הוא ${candidate}.`,
        suggestion: candidate,
      };
    }
    return { digits: null, message: 'ספרת הביקורת בת"ז לא תואמת. בדקו את המספר מול תעודת הזהות.' };
  }
  if (problem === 'checksum') {
    return { digits: null, message: 'ספרת הביקורת בת"ז לא תואמת. בדקו את המספר מול תעודת הזהות.' };
  }
  return { digits: null, message: 'ת"ז יכולה להכיל ספרות בלבד, עד 9 ספרות.' };
}

function companyCore(name: string): string {
  return normalizeClientName(name)
    .replace(/[׳'"״\s]/g, '')
    .replace(/^ה(?=\S)/, '');
}

/**
 * A company written with the definite article missing, extra spaces, or a one-letter typo.
 * No suggestion when nothing is close, or when two companies are equally close.
 */
export function suggestCompanyName(raw: string, names: readonly string[]): string | null {
  const normalized = normalizeClientName(raw);
  if (!normalized) return null;
  if (names.some((name) => normalizeClientName(name) === normalized)) return null;
  const core = companyCore(normalized);
  if (core.length < 3) return null;
  const ranked = names
    .map((name) => ({ name, distance: levenshtein(core, companyCore(name)) }))
    .filter((item) => companyCore(item.name).length >= 3 && item.distance <= 1);
  if (ranked.length === 0) return null;
  const best = Math.min(...ranked.map((item) => item.distance));
  const winners = [...new Set(ranked.filter((item) => item.distance === best).map((item) => item.name))];
  return winners.length === 1 ? (winners[0] ?? null) : null;
}

/** True when the only difference is spaces or line-end marks, which are safe to collapse. */
export function whitespaceOnlyChange(raw: string): boolean {
  const next = normalizeClientName(raw);
  return raw !== next && raw.replace(/\s/g, '') === next.replace(/\s/g, '');
}
