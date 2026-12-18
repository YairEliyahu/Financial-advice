import { describe, expect, it } from 'vitest';
import { formatPercentPoints, percentPoints, percentPointsToDecimal, rateInputToStored, showRate } from './humanRates';

describe('human rates', () => {
  it('shows partner share and VAT as percents and converts the input back', () => {
    expect(percentPoints('0.5000')).toBe('50');
    expect(percentPoints(0.18)).toBe('18');
    expect(percentPointsToDecimal('50')).toBe('0.5');
    expect(percentPointsToDecimal('18%')).toBe('0.18');
    expect(percentPointsToDecimal('0.3')).toBe('0.003');
    expect(showRate('per_million', '9000')).toContain('₪ למיליון');
    expect(showRate('fixed', '100')).toContain('₪ קבוע');
    expect(showRate('percent', '0.07')).toBe('7%');
    expect(showRate('percent', '0.5000')).toBe('50%');
    expect(showRate('percent', '0.0040')).toBe('0.4%');
    expect(percentPoints('0.0040')).toBe('0.4');
    expect(rateInputToStored('percent', '7')).toBe('0.07');
    expect(rateInputToStored('per_million', '7,000')).toBe('7000');
    expect(formatPercentPoints('0.022245762712')).toBe('0.0222');
    expect(formatPercentPoints('0.35')).toBe('0.35');
  });
});
