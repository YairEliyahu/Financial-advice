/** Up to 4 decimal places, trailing zeros removed. */
export function formatPercentPoints(value: string): string {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return trimmed;
  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [whole, fraction = ''] = unsigned.split('.');
  const digits = `${fraction}00000`.slice(0, 5);
  let rounded = BigInt(`${whole || '0'}${digits.slice(0, 4)}`);
  if ((digits[4] ?? '0') >= '5') rounded += BigInt(1);
  const text = rounded.toString().padStart(5, '0');
  const head = text.slice(0, -4).replace(/^0+(?=\d)/, '');
  const tail = text.slice(-4).replace(/0+$/, '');
  const body = tail ? `${head}.${tail}` : head;
  return `${negative ? '-' : ''}${body}`;
}

export function percentPoints(decimal: number | string | null | undefined): string {
  if (decimal == null || decimal === '') return '';
  const value = typeof decimal === 'number' ? decimal : Number(decimal);
  if (!Number.isFinite(value)) return '';
  const points = Math.round(value * 10000) / 100;
  return String(points);
}

export function percentPointsToDecimal(input: string): string {
  const cleaned = input.trim().replace('%', '').replace(/,/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error('BAD_PERCENT');
  }
  const [whole, fraction = ''] = cleaned.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '') || '0';
  const scale = 10 ** fraction.length;
  const points = Number(digits) / scale;
  const decimal = points / 100;
  return decimal.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

export function rateTypeLabel(rateType: string): string {
  if (rateType === 'per_million') return '₪ למיליון';
  if (rateType === 'percent') return 'אחוז';
  if (rateType === 'fixed') return '₪ קבוע';
  return 'ללא תעריף';
}

export function showRate(rateType: string, rateValue: string | null): string {
  if (rateValue == null || rateValue === '' || rateType === 'none') return '—';
  if (rateType === 'percent') return `${percentPoints(rateValue)}%`;
  if (rateType === 'per_million') return `${Number(rateValue).toLocaleString('he-IL')} ₪ למיליון`;
  if (rateType === 'fixed') return `${Number(rateValue).toLocaleString('he-IL')} ₪ קבוע`;
  return rateValue;
}

export function rateInputToStored(rateType: string, input: string): string | null {
  const cleaned = input.trim().replace(/,/g, '');
  if (rateType === 'none' || cleaned === '') return null;
  if (rateType === 'percent') return percentPointsToDecimal(cleaned);
  if (!/^\d+(\.\d+)?$/.test(cleaned)) throw new Error('BAD_RATE');
  return cleaned;
}
