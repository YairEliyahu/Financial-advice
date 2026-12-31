import { describe, expect, it } from 'vitest';
import { labels } from '../../shared/labels';
import { detailDealAmounts, remainingHelp, visibleDealAmounts, type DealAmountSource } from './dealCardAmounts';

const stored: DealAmountSource = {
  productLabel: 'ניהול תיקים',
  dealKindLabel: 'כסף חדש',
  scopeLabel: '3,801.98 ₪',
  trailingLabel: '260.92 ₪',
  trailingNetLabel: '99.50 ₪',
  trailingAnnualLabel: '3,131.04 ₪',
  ongoingAnnualLabel: null,
  agencyShareLabel: '1,710.89 ₪',
  myShareLabel: '1,449.91 ₪',
  receivedLabel: '0.00 ₪',
  remainingLabel: '3,801.98 ₪',
  receivedAgorot: '0',
  explanations: {
    scope: 'ברוטו 3,801.98 ₪ ואז נטו 1,449.91 ₪',
    trailingAnnual: 'שנתי',
    trailingMonthly: 'חודשי ברוטו',
    trailingNet: 'חודשי נטו 99.50 ₪',
    agencyShare: 'סוכנות',
    myShare: 'החלק שלי 1,449.91 ₪',
    received: 'התקבל 0',
    remaining: 'יתרה',
    ongoingAnnual: null,
  },
};

describe('deal card amounts', () => {
  it('shows the stored net figures and keeps gross figures in the details', () => {
    const visible = visibleDealAmounts(stored);
    expect(visible.map((row) => row.label)).toEqual([labels.clientCard.scopeNet, labels.clientCard.trailingNet]);
    expect(visible[0]?.value).toBe(stored.myShareLabel);
    expect(visible[1]?.value).toBe(stored.trailingNetLabel);
    expect(visible[0]?.explanation).toBe(stored.explanations.scope);
    expect(visible[1]?.explanation).toBe(stored.explanations.trailingNet);

    const details = detailDealAmounts(stored);
    expect(details.find((row) => row.key === 'scope-gross')?.value).toBe(stored.scopeLabel);
    expect(details.find((row) => row.key === 'trailing-gross')?.value).toBe(stored.trailingLabel);
    expect(details.find((row) => row.key === 'trailing-annual')?.value).toBe(stored.trailingAnnualLabel);
    expect(details.find((row) => row.key === 'agency')?.value).toBe(stored.agencyShareLabel);
    expect(details.find((row) => row.key === 'my-share')?.value).toBe(stored.myShareLabel);
  });

  it('hides received and remaining until a receipt is recorded', () => {
    expect(visibleDealAmounts(stored).some((row) => row.key === 'received' || row.key === 'remaining')).toBe(false);
    const paid = visibleDealAmounts({ ...stored, receivedAgorot: '150000', receivedLabel: '1,500.00 ₪', remainingLabel: '2,301.98 ₪' });
    expect(paid.find((row) => row.key === 'received')?.value).toBe('1,500.00 ₪');
    expect(paid.find((row) => row.key === 'remaining')?.value).toBe('2,301.98 ₪');
    expect(paid.find((row) => row.key === 'remaining')?.explanation).toContain('ברוטו');
  });

  it('shows a pension appointment as zero with the no-commission note', () => {
    const rows = visibleDealAmounts({
      ...stored,
      productLabel: 'פנסיה',
      dealKindLabel: 'מינוי סוכן',
      myShareLabel: '0.00 ₪',
      trailingNetLabel: '0.00 ₪',
    });
    expect(rows[0]?.value).toBe('₪0.00');
    expect(rows[1]?.value).toBe('₪0.00');
    expect(rows[0]?.note).toBe(labels.pensionAppointmentNote);
    expect(rows[1]?.note).toBe(labels.pensionAppointmentNote);
  });

  it('shows a dash and the missing trailing rule when no trailing amount is stored', () => {
    const rows = visibleDealAmounts({ ...stored, trailingNetLabel: null });
    expect(rows[1]?.value).toBe('—');
    expect(rows[1]?.note).toBe(labels.baseSalary.missing);
  });

  it('explains that remaining is measured against gross scope', () => {
    expect(remainingHelp('העמלה שמגיעה לך 10,000 ₪ פחות מה שכבר התקבל 1,500 ₪ = 8,500 ₪.')).toContain(
      labels.dealCard.remainingGrossHelp,
    );
  });
});
