import { describe, expect, it } from 'vitest';
import { labels } from '../../shared/labels';
import { visibleBreakdownLines } from './dealBreakdown';

describe('visible deal breakdown', () => {
  it('hides unused institution-type rates and keeps the chosen rate once', () => {
    const lines = visibleBreakdownLines([
      { text: 'גרסת הסכם מתאריך 01/01/2020' },
      { text: labels.companyRate },
      { text: '4,250.00 ₪ למיליון' },
      { text: `${labels.unusedTypeRate}: 3,000.00 ₪ למיליון` },
      { text: 'ברוטו כולל מע״מ: 3,801.98 ₪' },
      { text: '4,250.00 ₪ למיליון' },
    ]);
    expect(lines.map((line) => line.text)).toEqual([
      'גרסת הסכם מתאריך 01/01/2020',
      labels.companyRate,
      '4,250.00 ₪ למיליון',
      'ברוטו כולל מע״מ: 3,801.98 ₪',
    ]);
  });
});
