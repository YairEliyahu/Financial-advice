const TENTHS = 1000;

/** Percents with one decimal that sum to 100 when the portfolio total is positive. */
export function percentTenths(amounts: readonly number[]): number[] {
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  if (total <= 0) {
    return amounts.map(() => 0);
  }
  const tenths = amounts.map((amount) => Math.floor((amount * TENTHS) / total));
  let leftover = TENTHS - tenths.reduce((sum, value) => sum + value, 0);
  const order = amounts
    .map((amount, index) => ({ amount, index }))
    .sort((left, right) => right.amount - left.amount || left.index - right.index);
  for (const item of order) {
    if (leftover <= 0) {
      break;
    }
    tenths[item.index] = (tenths[item.index] ?? 0) + 1;
    leftover -= 1;
  }
  return tenths.map((value) => value / 10);
}
