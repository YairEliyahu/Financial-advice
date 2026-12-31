import { labels } from '../../shared/labels';

const RATE_VALUE = /(?:₪\s*)?[\d,]+(?:\.\d+)?\s*(?:₪\s*)?(?:למיליון|%)|^[\d,]+(?:\.\d+)?%$/;

function isRateLine(text: string): boolean {
  return RATE_VALUE.test(text) || text.includes(labels.perMillion);
}

export function visibleBreakdownLines(
  breakdown: Array<{ text: string }>,
  message?: string | null,
): Array<{ text: string }> {
  const seenRates = new Set<string>();
  const visible: Array<{ text: string }> = [];
  let previous = '';
  for (const line of breakdown) {
    const text = line.text.trim();
    if (!text || text === message) continue;
    if (text.startsWith(labels.unusedTypeRate)) continue;
    if (text === previous) continue;
    if (isRateLine(text)) {
      if (seenRates.has(text)) continue;
      seenRates.add(text);
    }
    visible.push({ text });
    previous = text;
  }
  return visible;
}
