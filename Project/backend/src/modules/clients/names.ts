export type ReviewKind = 'contains' | 'single_token' | 'near_duplicate';

export interface ReviewPattern {
  key: string;
  kind: ReviewKind;
  value: string | null;
  reasonHe: string;
  active?: boolean;
}

export const defaultReviewPatterns: ReviewPattern[] = [
  { key: 'family', kind: 'contains', value: 'משפחה', reasonHe: 'השם מתאר משפחה ולא אדם בודד' },
  { key: 'single_token', kind: 'single_token', value: null, reasonHe: 'השם הוא מילה אחת בלבד' },
  {
    key: 'near_duplicate',
    kind: 'near_duplicate',
    value: null,
    reasonHe: 'השם דומה לשם אחר בהבדל של אות אחת ולא מוזג אוטומטית',
  },
];

export function normalizeClientName(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\u200e\u200f\u202a-\u202e]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function levenshtein(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    const leftChar = a[i - 1];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = leftChar === b[j - 1] ? 0 : 1;
      const deletion = (previous[j] ?? 0) + 1;
      const insertion = (current[j - 1] ?? 0) + 1;
      const substitution = (previous[j - 1] ?? 0) + cost;
      current[j] = Math.min(deletion, insertion, substitution);
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

export interface NameReview {
  needsReview: boolean;
  reviewReason: string | null;
}

export function reviewName(name: string, peers: readonly string[], patterns: readonly ReviewPattern[]): NameReview {
  const reasons: string[] = [];
  for (const pattern of patterns) {
    if (pattern.active === false) continue;
    if (pattern.kind === 'contains' && pattern.value && name.includes(pattern.value)) {
      reasons.push(pattern.reasonHe);
    }
    if (pattern.kind === 'single_token' && name.length > 0 && !name.includes(' ')) {
      reasons.push(pattern.reasonHe);
    }
    if (pattern.kind === 'near_duplicate') {
      const similar = peers.filter((peer) => peer !== name && levenshtein(name, peer) === 1);
      if (similar.length > 0) {
        const quoted = similar.map((item) => `«${item}»`).join(', ');
        reasons.push(`${pattern.reasonHe}: ${quoted}`);
      }
    }
  }
  if (reasons.length === 0) {
    return { needsReview: false, reviewReason: null };
  }
  return { needsReview: true, reviewReason: reasons.join('. ') };
}
