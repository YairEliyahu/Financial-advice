import { describe, expect, it } from 'vitest';
import { legacyExplanation, legacyExplanations } from '../../../../shared/explanations.js';
import { labels } from '../../../../shared/labels.js';
import { toCanonicalAnnualGross } from '../../../../shared/rateBasis.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { calculateNetCommission } from '../commission/commission.rules.js';
import { formatAgorot, scopeNetAgorot, shekelsToAgorot, trailingPocketAgorot, parseDecimal } from '../commission/money.js';
import type { SettingsRateRule, SettingsVersion } from '../commission/settings.resolver.js';
import {
  addMonths,
  buildDealQuote,
  clawbackLineAmounts,
  explainStoredClawback,
  intakeQuoteDate,
  legacyBreakdown,
  planClientLeft,
  remainingAgorot,
  scopeWaterfallLines,
  snapshotFrom,
  type DealQuoteRequest,
} from './deals.quote.js';

const early: SettingsVersion = {
  id: 'version-early',
  validFrom: '2020-01-01',
  validTo: '2025-12-31',
  vatRate: '0.18',
  hqOverheadRate: '0.10',
};
const later: SettingsVersion = {
  id: 'version-later',
  validFrom: '2026-01-01',
  validTo: null,
  vatRate: '0.18',
  hqOverheadRate: '0.10',
};

const study = 'study';
const savings = 'savings';
const pension = 'pension';
const portfolio = 'portfolio';
const risks = 'risks';
const investment = 'investment';
const house = 'house';
const insurance = 'insurance';
const altshuler = 'altshuler';
const phoenix = 'phoenix';
const clal = 'clal';
const hachshara = 'hachshara';
const analyst = 'analyst';
const otherHouse = 'other-house';
const ibi = 'ibi';
const ongoing = 'ongoing';
const transfer = 'transfer';
const hedge = 'hedge';

function rule(partial: SettingsRateRule): SettingsRateRule {
  return partial;
}

function perMillion(
  id: string,
  productId: string,
  rate: string,
  extra: Partial<SettingsRateRule> = {},
): SettingsRateRule {
  return rule({
    id,
    versionId: early.id,
    productId,
    variantId: null,
    institutionTypeId: house,
    institutionId: null,
    kind: 'scope',
    rateType: 'per_million',
    rateValue: rate,
    capShekels: null,
    calculationBase: 'aum',
    paymentFrequency: 'one_time',
    isException: false,
    requiresManualAmount: false,
    pendingConfirmation: false,
    ...extra,
  });
}

const rules: SettingsRateRule[] = [
  perMillion('study-house', study, '7000'),
  perMillion('study-insurance', study, '9000', { institutionTypeId: insurance }),
  perMillion('savings-insurance', savings, '10000', { institutionTypeId: insurance }),
  perMillion('savings-hachshara', savings, '9000', {
    institutionTypeId: null,
    institutionId: hachshara,
    pendingConfirmation: true,
  }),
  perMillion('portfolio-house', portfolio, '3000'),
  perMillion('portfolio-insurance', portfolio, '3500', { institutionTypeId: insurance }),
  perMillion('portfolio-analyst', portfolio, '2500', { institutionTypeId: null, institutionId: analyst }),
  perMillion('pension-house', pension, '3000', { variantId: transfer }),
  perMillion('pension-insurance', pension, '3000', { variantId: transfer, institutionTypeId: insurance }),
  perMillion('pension-phoenix', pension, '0', {
    variantId: transfer,
    institutionTypeId: null,
    institutionId: phoenix,
    rateType: 'none',
    rateValue: null,
    requiresManualAmount: true,
    isException: true,
  }),
  perMillion('pension-clal', pension, '0', {
    variantId: transfer,
    institutionTypeId: null,
    institutionId: clal,
    rateType: 'none',
    rateValue: null,
    requiresManualAmount: true,
    isException: true,
  }),
  rule({
    id: 'hedge-scope',
    versionId: early.id,
    productId: portfolio,
    variantId: hedge,
    institutionTypeId: null,
    institutionId: null,
    kind: 'scope',
    rateType: 'none',
    rateValue: '0',
    capShekels: null,
    calculationBase: 'aum',
    paymentFrequency: 'one_time',
    isException: true,
    requiresManualAmount: false,
    pendingConfirmation: false,
  }),
  rule({
    id: 'success-ibi',
    versionId: early.id,
    productId: portfolio,
    variantId: hedge,
    institutionTypeId: null,
    institutionId: ibi,
    kind: 'success_fee',
    rateType: 'percent',
    rateValue: '0.30',
    capShekels: null,
    calculationBase: null,
    paymentFrequency: 'annual',
    isException: true,
    requiresManualAmount: false,
    pendingConfirmation: false,
  }),
  rule({
    id: 'invest-5',
    versionId: early.id,
    productId: investment,
    variantId: ongoing,
    institutionTypeId: null,
    institutionId: altshuler,
    kind: 'ongoing_deposits',
    rateType: 'percent',
    rateValue: '0.05',
    capShekels: null,
    calculationBase: 'annual_deposits',
    paymentFrequency: 'annual',
    isException: true,
    requiresManualAmount: false,
    pendingConfirmation: false,
  }),
  rule({
    id: 'savings-4',
    versionId: early.id,
    productId: savings,
    variantId: ongoing,
    institutionTypeId: null,
    institutionId: hachshara,
    kind: 'ongoing_deposits',
    rateType: 'percent',
    rateValue: '0.04',
    capShekels: '2000',
    calculationBase: 'annual_deposits',
    paymentFrequency: 'annual',
    isException: true,
    requiresManualAmount: false,
    pendingConfirmation: false,
  }),
  rule({
    id: 'trail-savings',
    versionId: early.id,
    productId: savings,
    variantId: null,
    institutionTypeId: null,
    institutionId: null,
    kind: 'trailing',
    rateType: 'percent',
    rateValue: '0.0040',
    capShekels: null,
    calculationBase: 'aum',
    paymentFrequency: 'monthly',
    isException: false,
    requiresManualAmount: false,
    pendingConfirmation: false,
  }),
  perMillion('study-later', study, '8000', { versionId: later.id }),
];

const decisions = [
  { versionId: early.id, key: 'scope_precedence' as const, status: 'decided' as const, value: 'company_wins' },
  { versionId: early.id, key: 'success_fee_base' as const, status: 'open' as const, value: null },
  { versionId: early.id, key: 'annual_payment_month' as const, status: 'open' as const, value: null },
  { versionId: early.id, key: 'clawback_base' as const, status: 'open' as const, value: 'gross_incl_vat' },
  { versionId: later.id, key: 'clawback_base' as const, status: 'open' as const, value: 'gross_incl_vat' },
];

function request(partial: Partial<DealQuoteRequest> & Pick<DealQuoteRequest, 'productId' | 'productName'>): DealQuoteRequest {
  return {
    variantId: null,
    institutionId: altshuler,
    institutionTypeId: house,
    dealDate: '2024-06-01',
    aumAgorot: shekelsToAgorot('1000000'),
    separateBaseAgorot: null,
    manualGrossAgorot: null,
    countsAsRaise: true,
    dealKindId: 'kind-new',
    versions: [early, later],
    rules,
    splits: [
      { versionId: early.id, productId: null, rate: '0.50' },
      { versionId: later.id, productId: null, rate: '0.50' },
    ],
    decisions,
    ...partial,
  };
}

describe('phase 4 deal quotes', () => {
  const cases: Array<{ name: string; input: DealQuoteRequest; gross: string | null; ready?: boolean }> = [
    {
      name: 'per million 2,000,000 at 7,000',
      input: request({ productId: study, productName: 'גמל והשתלמות', aumAgorot: shekelsToAgorot('2000000') }),
      gross: '14000.00',
    },
    {
      name: 'savings type rate 10,000 per million',
      input: request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
      }),
      gross: '10000.00',
    },
    {
      name: 'הכשרה savings company rate 9,000',
      input: request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: hachshara,
        institutionTypeId: insurance,
      }),
      gross: '9000.00',
    },
    {
      name: 'ongoing deposits 5 percent',
      input: request({
        productId: investment,
        productName: 'גמל להשקעה',
        variantId: ongoing,
        institutionId: altshuler,
        separateBaseAgorot: shekelsToAgorot('100000'),
      }),
      gross: null,
    },
    {
      name: 'ongoing deposits 4 percent under the cap',
      input: request({
        productId: savings,
        productName: 'חיסכון',
        variantId: ongoing,
        institutionId: hachshara,
        institutionTypeId: insurance,
        separateBaseAgorot: shekelsToAgorot('10000'),
      }),
      gross: null,
    },
    {
      name: 'ongoing deposits 4 percent hits the 2,000 cap',
      input: request({
        productId: savings,
        productName: 'חיסכון',
        variantId: ongoing,
        institutionId: hachshara,
        institutionTypeId: insurance,
        separateBaseAgorot: shekelsToAgorot('100000'),
      }),
      gross: null,
    },
  ];

  it.each(cases)('$name', ({ input, gross }) => {
    const quote = buildDealQuote(input);
    expect(quote.ready).toBe(true);
    if (gross) {
      expect(quote.legacy.grossScope).toBe(gross);
    }
  });

  it('prices הכשרה savings at 8,000 on the later version without changing the earlier snapshot', () => {
    const nextRules = [
      ...rules,
      perMillion('savings-hachshara-next', savings, '8000', {
        versionId: later.id,
        institutionTypeId: null,
        institutionId: hachshara,
        pendingConfirmation: false,
      }),
    ];
    const earlier = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: hachshara,
        institutionTypeId: insurance,
        dealDate: '2024-06-01',
        rules: nextRules,
      }),
    );
    expect(earlier.versionId).toBe(early.id);
    expect(earlier.legacy.grossScope).toBe('9000.00');
    expect(earlier.lines.some((line) => line.text === labels.pendingConfirmation)).toBe(true);

    const quote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: hachshara,
        institutionTypeId: insurance,
        dealDate: '2026-11-30',
        rules: nextRules,
      }),
    );
    const text = quote.lines.map((line) => line.text).join('\n');
    expect(quote.versionId).toBe(later.id);
    expect(text).toContain('8,000.00');
    expect(text).toContain('7,200.00');
    expect(text).toContain('3,600.00');
    expect(text).toContain('3,050.85');
    expect(quote.legacy.netScope).toBe('3050.85');
    expect(quote.lines.some((line) => line.text === labels.pendingConfirmation)).toBe(false);
    expect(earlier.legacy.grossScope).toBe('9000.00');
  });

  it('does not block a quote when the success fee rule is not active', () => {
    const quote = buildDealQuote(
      request({
        productId: portfolio,
        productName: 'ניהול תיקים',
        variantId: hedge,
        institutionId: ibi,
        institutionTypeId: house,
        rules: rules.filter((item) => item.kind !== 'success_fee' && item.id !== 'hedge-scope'),
      }),
    );
    expect(quote.message).not.toContain(labels.decision.success_fee_base);
    expect(quote.lines.some((line) => line.text.includes(labels.decision.success_fee_base))).toBe(false);
  });

  it('does not print an expected month when payment is once a year', () => {
    const quote = buildDealQuote(
      request({
        productId: investment,
        productName: 'גמל להשקעה',
        variantId: ongoing,
        institutionId: altshuler,
        separateBaseAgorot: shekelsToAgorot('1000'),
        decisions: [
          ...decisions.filter((item) => item.key !== 'annual_payment_month'),
          { versionId: early.id, key: 'annual_payment_month', status: 'decided', value: 'annual' },
        ],
      }),
    );
    expect(quote.figures.ongoingExpectedPayment).toBeNull();
    expect(quote.lines.some((line) => line.text.includes(labels.expectedPayment))).toBe(false);
    expect(quote.lines.some((line) => line.text === labels.annualPaymentUnconfigured)).toBe(false);
  });

  it('shows the savings waterfall 10,000 → 9,000 → 4,500 → 3,813.56', () => {
    const quote = buildDealQuote(
      request({ productId: savings, productName: 'חיסכון', institutionId: phoenix, institutionTypeId: insurance }),
    );
    const text = quote.lines.map((line) => line.text).join('\n');
    expect(text).toContain('10,000.00');
    expect(text).toContain('9,000.00');
    expect(text).toContain('4,500.00');
    expect(text).toContain('3,813.56');
    expect(text.indexOf(labels.afterHq)).toBeLessThan(text.indexOf(labels.afterSplit));
    expect(text.indexOf(labels.afterSplit)).toBeLessThan(text.indexOf(labels.vatExtracted));
    expect(quote.legacy.netScope).toBe('3813.56');
  });

  it('resolves a quote dated today only when the version is open', () => {
    const today = jerusalemToday();
    const savingsAtInsurer = {
      productId: savings,
      productName: 'חיסכון',
      institutionId: phoenix,
      institutionTypeId: insurance,
      aumAgorot: shekelsToAgorot('1000000'),
    };
    const closed = buildDealQuote(
      request({
        ...savingsAtInsurer,
        dealDate: today,
        versions: [{ ...early, validTo: '2025-12-31' }],
      }),
    );
    expect(today > '2025-12-31').toBe(true);
    expect(closed.versionId).toBeNull();
    expect(closed.blocked).toBe(true);

    const open = buildDealQuote(
      request({
        ...savingsAtInsurer,
        dealDate: today,
        versions: [{ ...early, validTo: null }],
      }),
    );
    expect(open.versionId).toBe(early.id);
    expect(open.ready).toBe(true);
    expect(open.legacy.netScope).toBe('3813.56');
  });

  it('lets a company rate win for portfolio, savings, and pension, and ignores company on גמל והשתלמות', () => {
    const portfolioQuote = buildDealQuote(
      request({ productId: portfolio, productName: 'ניהול תיקים', institutionId: analyst, institutionTypeId: house }),
    );
    expect(portfolioQuote.legacy.grossScope).toBe('2500.00');
    expect(portfolioQuote.lines.some((line) => line.text.startsWith(labels.unusedTypeRate))).toBe(true);

    const studyAlt = buildDealQuote(request({ productId: study, productName: 'גמל והשתלמות', institutionId: altshuler }));
    const studyOther = buildDealQuote(
      request({ productId: study, productName: 'גמל והשתלמות', institutionId: otherHouse, institutionTypeId: house }),
    );
    expect(studyAlt.legacy.grossScope).toBe(studyOther.legacy.grossScope);

    const pensionType = buildDealQuote(
      request({
        productId: pension,
        productName: 'פנסיה',
        variantId: transfer,
        institutionId: hachshara,
        institutionTypeId: insurance,
        aumAgorot: shekelsToAgorot('1000000'),
      }),
    );
    expect(pensionType.legacy.grossScope).toBe('3000.00');
    const pensionCompany = buildDealQuote(
      request({
        productId: pension,
        productName: 'פנסיה',
        variantId: transfer,
        institutionId: phoenix,
        institutionTypeId: insurance,
      }),
    );
    expect(pensionCompany.ready).toBe(false);
    expect(pensionCompany.manualRequired).toBe(true);
  });

  it('requires a manual amount for the pension exclusion and prices that amount through the scope waterfall', () => {
    const priced = buildDealQuote(
      request({
        productId: pension,
        productName: 'פנסיה',
        variantId: transfer,
        institutionId: clal,
        institutionTypeId: insurance,
        manualGrossAgorot: shekelsToAgorot('1000'),
      }),
    );
    expect(priced.ready).toBe(true);
    expect(priced.legacy.grossScope).toBe('1000.00');
    expect(priced.legacy.netScope).toBe('381.36');
  });

  it('saves סיכונים only when a manual scope amount is supplied', () => {
    const blocked = buildDealQuote(request({ productId: risks, productName: 'סיכונים', institutionId: phoenix, institutionTypeId: insurance }));
    expect(blocked.ready).toBe(false);
    expect(blocked.manualRequired).toBe(true);
    expect(blocked.message).toBe(labels.manualRequired);
    const saved = buildDealQuote(
      request({
        productId: risks,
        productName: 'סיכונים',
        institutionId: phoenix,
        institutionTypeId: insurance,
        manualGrossAgorot: shekelsToAgorot('1180'),
      }),
    );
    expect(saved.ready).toBe(true);
    expect(saved.legacy.grossScope).toBe('1180.00');
    expect(saved.entersAum).toBe(false);
  });

  it('keeps hedge scope at zero and blocks a success fee that has no base', () => {
    const quote = buildDealQuote(
      request({
        productId: portfolio,
        productName: 'ניהול תיקים',
        variantId: hedge,
        institutionId: ibi,
        institutionTypeId: house,
      }),
    );
    expect(quote.figures.scopeGrossAgorot).toBe('0');
    expect(quote.blocked).toBe(true);
    expect(quote.ready).toBe(false);
    expect(quote.message).toContain(labels.waiting);
    expect(quote.lines.some((line) => line.text.includes(labels.decision.success_fee_base))).toBe(true);
  });

  it('caps ongoing deposits at 2,000 and leaves a 5 percent quote uncapped, counted as scope', () => {
    const capped = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        variantId: ongoing,
        institutionId: hachshara,
        institutionTypeId: insurance,
        separateBaseAgorot: shekelsToAgorot('100000'),
      }),
    );
    expect(capped.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(capped.figures.scopeGrossAgorot).toBe(shekelsToAgorot('2000').toString());
    expect(capped.figures.scopeNetAgorot).toBe(
      scopeNetAgorot(shekelsToAgorot('2000'), parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18')).toString(),
    );
    expect(capped.lines.some((line) => line.text === labels.deposits.scopeMonthly)).toBe(true);
    expect(capped.figures.ongoingExpectedPayment).toBeNull();

    const five = buildDealQuote(
      request({
        productId: investment,
        productName: 'גמל להשקעה',
        variantId: ongoing,
        institutionId: altshuler,
        separateBaseAgorot: shekelsToAgorot('80000'),
      }),
    );
    expect(five.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(five.figures.scopeGrossAgorot).toBe(shekelsToAgorot('4000').toString());
    const under = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        variantId: ongoing,
        institutionId: hachshara,
        institutionTypeId: insurance,
        separateBaseAgorot: shekelsToAgorot('10000'),
      }),
    );
    expect(under.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(under.figures.scopeGrossAgorot).toBe(shekelsToAgorot('400').toString());
  });

  it('does not schedule a separate ongoing payment date once monthly commission is scope', () => {
    const quote = buildDealQuote(
      request({
        productId: investment,
        productName: 'גמל להשקעה',
        variantId: ongoing,
        institutionId: altshuler,
        separateBaseAgorot: shekelsToAgorot('1000'),
        dealDate: '2024-08-15',
        decisions: [
          ...decisions,
          { versionId: early.id, key: 'annual_payment_month', status: 'decided', value: '3' },
        ],
      }),
    );
    expect(quote.figures.ongoingExpectedPayment).toBeNull();
    expect(quote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('50').toString());
    expect(quote.lines.some((line) => line.text.includes(labels.expectedPayment))).toBe(false);
  });

  it('divides trailing by 12 and deducts HQ then VAT, while scope on the same gross also applies the split', () => {
    const gross = shekelsToAgorot('1180');
    const quote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
        aumAgorot: gross,
        rules: [
          ...rules.filter((item) => item.id !== 'trail-savings'),
          rule({
            id: 'trail-fixed',
            versionId: early.id,
            productId: savings,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'fixed',
            rateValue: '1180',
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ],
      }),
    );
    expect(quote.figures.trailingAnnualGrossAgorot).toBe(gross.toString());
    expect(quote.figures.trailingMonthlyGrossAgorot).toBe('9833');
    const pocket = trailingPocketAgorot(gross, parseDecimal('0.18'), parseDecimal('0.10'));
    expect(quote.figures.trailingAnnualNetAgorot).toBe(pocket.toString());
    expect(quote.figures.trailingAnnualNetAgorot).toBe(shekelsToAgorot('900').toString());
    const scopeLines = scopeWaterfallLines(gross, '0.10', '0.50', '0.18').map((line) => line.text).join('\n');
    expect(scopeLines).not.toContain('900.00');
    expect(scopeNetAgorot(gross, parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18'))).not.toBe(pocket);
  });

  it('does not let a later rate version change the quote for an earlier deal date', () => {
    const first = buildDealQuote(
      request({ productId: study, productName: 'גמל והשתלמות', dealDate: '2024-06-01', aumAgorot: shekelsToAgorot('1000000') }),
    );
    const snapshot = {
      versionId: first.versionId,
      gross: first.figures.scopeGrossAgorot,
      lines: first.lines.map((line) => line.text),
    };
    const again = buildDealQuote(
      request({
        productId: study,
        productName: 'גמל והשתלמות',
        dealDate: '2024-06-01',
        aumAgorot: shekelsToAgorot('1000000'),
        rules: rules.map((item) => (item.id === 'study-later' ? { ...item, rateValue: '99000' } : item)),
      }),
    );
    expect(again.versionId).toBe(snapshot.versionId);
    expect(again.figures.scopeGrossAgorot).toBe(snapshot.gross);
    expect(again.lines.map((line) => line.text)).toEqual(snapshot.lines);
    expect(again.explanations).toEqual(first.explanations);
    expect(first.explanations.scope).toContain('01/01/2020');
    expect(first.explanations.scope).not.toContain('01/01/2026');
    expect(snapshot.gross).toBe(shekelsToAgorot('7000').toString());
  });

  it('explains scope, trailing, monthly and remaining from the rates on the snapshot', () => {
    const quote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
        aumAgorot: shekelsToAgorot('1000000'),
      }),
    );
    expect(quote.explanations.scope).toBe(
      'לקחנו את העמלה ברוטו 10,000 ₪, הורדנו 10% הוצאות מטה ← 9,000 ₪, לקחנו את החלק שלך (50%) ← 4,500 ₪, והורדנו מע״מ 18% ← 3,813.56 ₪ נטו. לפי ההסכם שבתוקף מ-01/01/2020.',
    );
    const gross = shekelsToAgorot('1180');
    const trailing = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
        aumAgorot: gross,
        rules: rules.filter((item) => item.id !== 'trail-savings').concat(
          rule({
            id: 'trail-fixed',
            versionId: early.id,
            productId: savings,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'fixed',
            rateValue: '1180',
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ),
      }),
    );
    expect(trailing.explanations.trailingAnnual).toBe(
      'מהסכום 1,180 ₪ הורדנו 10% הוצאות מטה ואז מע״מ 18% ← 900 ₪ נטו. חלק השותף לא יורד משכר הבסיס. לפי ההסכם שבתוקף מ-01/01/2020.',
    );
    expect(trailing.explanations.trailingMonthly).toBe('הסכום השנתי 1,180 ₪ חלקי 12 ← 98.33 ₪ ברוטו, לפני הוצאות מטה ומע״מ.');
    expect(trailing.explanations.trailingNet).toBe(
      'מהברוטו 98.33 ₪ הורדנו 10% הוצאות מטה ואז מע״מ 18% ← 75 ₪ נטו. חלק השותף לא יורד משכר הבסיס.',
    );
    expect(quote.explanations.remaining).toBe('העמלה שמגיעה לך 10,000 ₪ פחות מה שכבר התקבל 0 ₪ = 10,000 ₪.');
  });

  it('keeps the intake-date explanation when a newer version starts before absorb', () => {
    const between: SettingsVersion = { ...later, id: 'between', validFrom: '2024-07-01', hqOverheadRate: '0.20' };
    const priced = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
        dealDate: intakeQuoteDate('2024-06-01'),
        versions: [early, between, later],
        rules: [...rules, perMillion('savings-between', savings, '99000', { versionId: between.id, institutionTypeId: insurance })],
      }),
    );
    expect(priced.versionId).toBe(early.id);
    expect(priced.explanations.scope).toContain('10%');
    expect(priced.explanations.scope).toContain('3,813.56');
    expect(priced.explanations.scope).not.toContain('20%');
    const onAbsorbDay = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
        dealDate: '2024-08-01',
        versions: [early, between, later],
        rules: [...rules, perMillion('savings-between', savings, '99000', { versionId: between.id, institutionTypeId: insurance })],
      }),
    );
    expect(onAbsorbDay.versionId).toBe(between.id);
  });

  it('quotes an internal transfer and records that it does not count as a raise', () => {
    const quote = buildDealQuote(
      request({
        productId: study,
        productName: 'גמל והשתלמות',
        countsAsRaise: false,
        dealKindId: 'kind-transfer',
        aumAgorot: shekelsToAgorot('1000000'),
      }),
    );
    expect(quote.ready).toBe(true);
    expect(quote.countsAsRaise).toBe(false);
    expect(quote.legacy.grossScope).toBe('7000.00');
  });

  it('computes the remaining recognized scope after a receipt', () => {
    expect(remainingAgorot(shekelsToAgorot('10000'), shekelsToAgorot('2500'))).toBe(shekelsToAgorot('7500'));
  });

  it('claws back 100 percent before 12 months for both bases, and nothing from month 12', () => {
    const dealDate = '2024-01-15';
    const scopeGross = shekelsToAgorot('10000');
    const scopeNet = shekelsToAgorot('3813.56');
    const versions = [early, later];
    const clawbacks = [
      { versionId: early.id, withinMonths: 12, percent: '1' },
      { versionId: later.id, withinMonths: 24, percent: '1' },
    ];
    const at11 = planClientLeft({
      dealDate,
      leftOn: '2024-12-15',
      versions,
      clawbacks,
      decisions,
      scopeGrossAgorot: scopeGross,
      scopeNetAgorot: scopeNet,
      alreadySettled: false,
    });
    expect(addMonths(dealDate, 12)).toBe('2025-01-15');
    expect(at11.applied).toBe(true);
    expect(at11.rule?.versionId).toBe(early.id);
    expect(at11.amountAgorot).toBe(-scopeGross);
    expect(at11.netAgorot).toBe(-scopeNet);
    const clawbackText = explainStoredClawback({
      amountAgorot: at11.amountAgorot ?? 0n,
      netAgorot: at11.netAgorot ?? 0n,
      withinMonths: at11.rule?.withinMonths ?? 0,
      percent: at11.rule?.percent ?? '1',
      validFrom: at11.rule?.validFrom ?? early.validFrom,
      base: at11.rule?.base ?? 'gross_incl_vat',
      baseOpen: true,
    });
    expect(clawbackText).toContain('10,000 ₪');
    expect(clawbackText).toContain('3,813.56 ₪');
    expect(clawbackText).toContain('01/01/2020');
    expect(clawbackText).toContain('עדיין לא הוגדר בהגדרות');

    const netBase = clawbackLineAmounts({
      percent: '1',
      scopeGrossAgorot: scopeGross,
      scopeNetAgorot: scopeNet,
      base: 'agent_net',
    });
    expect(netBase.amountAgorot).toBe(-scopeNet);
    expect(netBase.netAgorot).toBe(-scopeNet);

    for (const leftOn of ['2025-01-15', '2026-06-01']) {
      const skipped = planClientLeft({
        dealDate,
        leftOn,
        versions,
        clawbacks,
        decisions,
        scopeGrossAgorot: scopeGross,
        scopeNetAgorot: scopeNet,
        alreadySettled: false,
      });
      expect(skipped.applied).toBe(false);
      expect(skipped.amountAgorot).toBeNull();
      expect(skipped.message).toBe(labels.noClawback);
    }

    const second = planClientLeft({
      dealDate,
      leftOn: '2024-12-15',
      versions,
      clawbacks,
      decisions,
      scopeGrossAgorot: scopeGross,
      scopeNetAgorot: scopeNet,
      alreadySettled: true,
    });
    expect(second.applied).toBe(false);
    expect(second.amountAgorot).toBeNull();
  });

  it('renders a legacy deal from the stored columns', () => {
    expect(legacyExplanations().scope).toBe(legacyExplanation);
    const lines = legacyBreakdown({ grossScope: '14000.00', netScope: '5338.98', monthly: '100.00' });
    expect(lines.map((line) => line.text).join('\n')).toContain('14,000.00');
    expect(lines.map((line) => line.text).join('\n')).toContain('5,338.98');
  });

  it('does not put raw keys or column names in an explanation', () => {
    const quote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
      }),
    );
    const texts = [...Object.values(quote.explanations), ...Object.values(legacyExplanations())].filter((text): text is string => text != null);
    const columns = ['hq_overhead_rate', 'agorot', 'PER_MILLION', 'partner_split_rate', 'gross_incl_vat', 'calculation_snapshot', 'scopeGrossAgorot', 'clawback_base', 'annual_payment_month'];
    for (const text of texts) {
      expect(text).not.toMatch(/[A-Z_]{3,}/);
      for (const column of columns) expect(text).not.toContain(column);
    }
  });

  it('keeps the legacy scope oracle at 5,338.98', () => {
    expect(calculateNetCommission(14000 * 100, { vatRate: 0.18, hqOverheadRate: 0.1, partnerSplitRate: 0.5 })).toBe(533898);
    expect(formatAgorot(533898n)).toBe('5,338.98');
    expect(formatAgorot(shekelsToAgorot('5338.98'))).toBe('5,338.98');
  });

  it.skip('sheet simulation stays unasserted until the rows are transcribed: monthly scope 54,237 and monthly trailing 1,436', () => {
    expect('54,237').toBe('1,436');
  });

  it('prices a one-time deposit with the scope per-million rule and records the deposit type', () => {
    const quote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
        aumAgorot: 0n,
        deposit: { type: 'one_time', oneTimeAgorot: shekelsToAgorot('1000000'), monthlyAgorot: null },
      }),
    );
    expect(quote.ready).toBe(true);
    expect(quote.message).toBeNull();
    expect(quote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('10000').toString());
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(quote.deposit).toEqual({
      type: 'one_time',
      oneTimeAgorot: shekelsToAgorot('1000000').toString(),
      monthlyAgorot: null,
    });
    const snapshot = snapshotFrom(quote, savings, null, '2020-01-01', {
      vatRate: '0.18',
      hqOverheadRate: '0.10',
      partnerSplitRate: '0.50',
    });
    expect(snapshot.deposit?.type).toBe('one_time');
  });

  it('prices a monthly deposit as scope after HQ, split and VAT, with the existing annual cap', () => {
    const quote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: hachshara,
        institutionTypeId: insurance,
        aumAgorot: shekelsToAgorot('1000000'),
        monthlyVariantId: ongoing,
        deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: shekelsToAgorot('10000') },
      }),
    );
    expect(quote.ready).toBe(true);
    expect(quote.figures.trailingAnnualGrossAgorot).toBeNull();
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(quote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('2000').toString());
    expect(quote.figures.scopeNetAgorot).toBe(
      scopeNetAgorot(shekelsToAgorot('2000'), parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18')).toString(),
    );
    expect(quote.lines.some((line) => line.text === labels.deposits.scopeMonthly)).toBe(true);
    expect(quote.deposit?.type).toBe('monthly');
  });

  it('prices a one-time amount and a monthly deposit as combined scope', () => {
    const quote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: hachshara,
        institutionTypeId: insurance,
        monthlyVariantId: ongoing,
        deposit: {
          type: 'both',
          oneTimeAgorot: shekelsToAgorot('1000000'),
          monthlyAgorot: shekelsToAgorot('1000'),
        },
      }),
    );
    const monthlyGross = shekelsToAgorot('480');
    const oneTimeGross = shekelsToAgorot('9000');
    const totalGross = oneTimeGross + monthlyGross;
    expect(quote.ready).toBe(true);
    expect(quote.message).toBeNull();
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(quote.figures.scopeGrossAgorot).toBe(totalGross.toString());
    expect(quote.figures.scopeNetAgorot).toBe(
      (
        scopeNetAgorot(oneTimeGross, parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18')) +
        scopeNetAgorot(monthlyGross, parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18'))
      ).toString(),
    );
    const text = quote.lines.map((line) => line.text).join('\n');
    expect(text).toContain(labels.deposits.scopeOneTime);
    expect(text).toContain(labels.deposits.scopeMonthly);
    expect(text).toContain(labels.deposits.scopeNetTotal);
    expect(quote.deposit?.type).toBe('both');
  });

  it('counts Altshuler investment both deposits as combined scope with trailing on one-time only', () => {
    const trailingRate = toCanonicalAnnualGross({
      percentPoints: '0.0135',
      period: 'monthly',
      basis: 'net',
      vatRate: '0.18',
      hqRate: '0.10',
    });
    expect(trailingRate).toBe('0.002124');
    const quote = buildDealQuote(
      request({
        productId: investment,
        productName: 'גמל להשקעה',
        institutionId: altshuler,
        institutionTypeId: house,
        monthlyVariantId: ongoing,
        aumAgorot: 0n,
        deposit: {
          type: 'both',
          oneTimeAgorot: shekelsToAgorot('136000'),
          monthlyAgorot: shekelsToAgorot('5000'),
        },
        rules: [
          ...rules,
          perMillion('invest-scope-house', investment, '7000'),
          rule({
            id: 'trail-invest-net',
            versionId: early.id,
            productId: investment,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'percent',
            rateValue: trailingRate,
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ],
      }),
    );
    const oneTimeGross = shekelsToAgorot('952');
    const monthlyGross = shekelsToAgorot('3000');
    const oneTimeNet = scopeNetAgorot(oneTimeGross, parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18'));
    const monthlyNet = scopeNetAgorot(monthlyGross, parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18'));
    expect(oneTimeNet).toBe(shekelsToAgorot('363.05'));
    expect(monthlyNet).toBe(shekelsToAgorot('1144.07'));
    expect(quote.ready).toBe(true);
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(quote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('3952').toString());
    expect(quote.figures.scopeNetAgorot).toBe(shekelsToAgorot('1507.12').toString());
    expect(quote.legacy.grossScope).toBe('3952.00');
    expect(quote.legacy.netScope).toBe('1507.12');
    expect(quote.legacy.netMonthly).toBe('18.36');
    expect(quote.figures.trailingMonthlyNetAgorot).toBe(shekelsToAgorot('18.36').toString());
    const text = quote.lines.map((line) => line.text).join('\n');
    expect(text).toContain(labels.deposits.scopeOneTime);
    expect(text).toContain(labels.deposits.scopeMonthly);
    expect(text).toContain(labels.deposits.scopeNetTotal);
    expect(text.indexOf(labels.deposits.scopeOneTime)).toBeLessThan(text.indexOf(labels.deposits.scopeMonthly));
    expect(text.indexOf(labels.deposits.scopeMonthly)).toBeLessThan(text.indexOf(labels.deposits.scopeNetTotal));
    expect(text.indexOf(labels.deposits.scopeNetTotal)).toBeLessThan(text.indexOf(labels.kind.trailing));
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
  });

  it('counts Altshuler and Phoenix monthly-only investment deposits as scope with no trailing', () => {
    for (const [institutionId, institutionTypeId] of [
      [altshuler, house],
      [phoenix, insurance],
    ] as const) {
      const quote = buildDealQuote(
        request({
          productId: investment,
          productName: 'גמל להשקעה',
          institutionId,
          institutionTypeId,
          monthlyVariantId: ongoing,
          aumAgorot: 0n,
          deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: shekelsToAgorot('5000') },
          rules: [
            ...rules,
            perMillion('invest-scope-house', investment, '7000'),
            rule({
              id: 'invest-phoenix-5',
              versionId: early.id,
              productId: investment,
              variantId: ongoing,
              institutionTypeId: null,
              institutionId: phoenix,
              kind: 'ongoing_deposits',
              rateType: 'percent',
              rateValue: '0.05',
              capShekels: null,
              calculationBase: 'annual_deposits',
              paymentFrequency: 'annual',
              isException: true,
              requiresManualAmount: false,
              pendingConfirmation: false,
            }),
          ],
        }),
      );
      expect(quote.ready).toBe(true);
      expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
      expect(quote.figures.trailingAnnualGrossAgorot).toBeNull();
      expect(quote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('3000').toString());
      expect(quote.figures.scopeNetAgorot).toBe(shekelsToAgorot('1144.07').toString());
      expect(quote.legacy.netScope).toBe('1144.07');
    }
  });

  it('keeps one-time-only investment scope unchanged when no monthly deposit is entered', () => {
    const quote = buildDealQuote(
      request({
        productId: investment,
        productName: 'גמל להשקעה',
        institutionId: altshuler,
        institutionTypeId: house,
        monthlyVariantId: ongoing,
        aumAgorot: 0n,
        deposit: { type: 'one_time', oneTimeAgorot: shekelsToAgorot('136000'), monthlyAgorot: null },
        rules: [...rules, perMillion('invest-scope-house', investment, '7000')],
      }),
    );
    expect(quote.ready).toBe(true);
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(quote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('952').toString());
    expect(quote.figures.scopeNetAgorot).toBe(shekelsToAgorot('363.05').toString());
    expect(quote.lines.some((line) => line.text === labels.deposits.scopeMonthly)).toBe(false);
  });

  it('warns instead of inventing a scope rate for a one-time amount with no scope rule', () => {
    const quote = buildDealQuote(
      request({
        productId: investment,
        productName: 'גמל להשקעה',
        institutionId: altshuler,
        institutionTypeId: house,
        variantId: ongoing,
        monthlyVariantId: ongoing,
        deposit: { type: 'one_time', oneTimeAgorot: shekelsToAgorot('100000'), monthlyAgorot: null },
      }),
    );
    expect(quote.ready).toBe(false);
    expect(quote.figures.scopeGrossAgorot).toBeNull();
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(quote.message).toBe(labels.deposits.noOneTimeRule);
    expect(quote.lines.map((line) => line.text).join('\n')).not.toContain('5,000');
  });

  it('warns instead of applying the scope per-million rate to a monthly deposit', () => {
    const quote = buildDealQuote(
      request({
        productId: study,
        productName: 'גמל והשתלמות',
        institutionId: altshuler,
        institutionTypeId: house,
        deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: shekelsToAgorot('1000') },
      }),
    );
    expect(quote.ready).toBe(false);
    expect(quote.figures.scopeGrossAgorot).toBeNull();
    expect(quote.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(quote.message).toBe(labels.deposits.noMonthlyRule);
    expect(quote.lines.map((line) => line.text).join('\n')).not.toContain('84');
  });

  it('prices monthly net trailing for Menora savings and gemel on one million', () => {
    const savingsRate = toCanonicalAnnualGross({
      percentPoints: '0.018',
      period: 'monthly',
      basis: 'net',
      vatRate: '0.18',
      hqRate: '0.10',
    });
    const gemelRate = toCanonicalAnnualGross({
      percentPoints: '0.0135',
      period: 'monthly',
      basis: 'net',
      vatRate: '0.18',
      hqRate: '0.10',
    });
    const savingsQuote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: 'menora',
        institutionTypeId: insurance,
        rules: [
          rule({
            id: 'trail-savings-net',
            versionId: early.id,
            productId: savings,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'percent',
            rateValue: savingsRate,
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ],
      }),
    );
    const gemelQuote = buildDealQuote(
      request({
        productId: study,
        productName: 'גמל והשתלמות',
        institutionId: 'menora',
        institutionTypeId: insurance,
        rules: [
          rule({
            id: 'trail-gemel-net',
            versionId: early.id,
            productId: study,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'percent',
            rateValue: gemelRate,
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ],
      }),
    );
    expect(savingsQuote.legacy.netMonthly).toBe('180.00');
    expect(gemelQuote.legacy.netMonthly).toBe('135.00');
  });

  it('keeps חיסכון and גמל להשקעה trailing net unchanged when the partner-split flag is off', () => {
    const savingsRate = toCanonicalAnnualGross({
      percentPoints: '0.018',
      period: 'monthly',
      basis: 'net',
      vatRate: '0.18',
      hqRate: '0.10',
    });
    const investmentRate = toCanonicalAnnualGross({
      percentPoints: '0.0135',
      period: 'monthly',
      basis: 'net',
      vatRate: '0.18',
      hqRate: '0.10',
    });
    const savingsQuote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: phoenix,
        institutionTypeId: insurance,
        aumAgorot: shekelsToAgorot('1000000'),
        rules: [
          rule({
            id: 'trail-savings-unchanged',
            versionId: early.id,
            productId: savings,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'percent',
            rateValue: savingsRate,
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ],
      }),
    );
    const investmentQuote = buildDealQuote(
      request({
        productId: investment,
        productName: 'גמל להשקעה',
        institutionId: altshuler,
        institutionTypeId: house,
        aumAgorot: shekelsToAgorot('1000000'),
        rules: [
          rule({
            id: 'trail-investment-net',
            versionId: early.id,
            productId: investment,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'percent',
            rateValue: investmentRate,
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ],
      }),
    );
    expect(savingsQuote.legacy.netMonthly).toBe('180.00');
    expect(investmentQuote.legacy.netMonthly).toBe('135.00');
    expect(savingsQuote.explanations.trailingNet).toContain('חלק השותף לא יורד');
    expect(investmentQuote.explanations.trailingNet).toContain('חלק השותף לא יורד');
    expect(savingsQuote.figures.trailingPartnerSplit).toBe(false);
    expect(investmentQuote.figures.trailingPartnerSplit).toBe(false);
  });

  it('prices ניהול תיקים trailing of 894,583 ₪ as 1,194.04 annual net and 99.50 monthly net', () => {
    const quote = buildDealQuote(
      request({
        productId: portfolio,
        productName: 'ניהול תיקים',
        institutionId: analyst,
        institutionTypeId: house,
        aumAgorot: shekelsToAgorot('894583'),
        rules: [
          ...rules,
          rule({
            id: 'trail-portfolio',
            versionId: early.id,
            productId: portfolio,
            variantId: null,
            institutionTypeId: null,
            institutionId: null,
            kind: 'trailing',
            rateType: 'percent',
            rateValue: '0.0035',
            capShekels: null,
            calculationBase: 'aum',
            paymentFrequency: 'monthly',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
            trailingPartnerSplit: true,
          }),
        ],
      }),
    );
    expect(quote.legacy.annualGross).toBe('3131.04');
    expect(quote.legacy.annualNet).toBe('1194.04');
    expect(quote.legacy.netMonthly).toBe('99.50');
    expect(quote.figures.trailingPartnerSplit).toBe(true);
    expect(quote.explanations.trailingAnnual).toContain('ירד חלק השותף');
    expect(quote.explanations.trailingNet).toContain('ירד חלק השותף');
    expect(quote.explanations.trailingAnnual).not.toContain('חלק השותף לא יורד');
    expect(quote.legacy.netScope).toBeTruthy();
  });

  it('prices pension transfer gross at 3,000 for Menora and 0 for Clal', () => {
    const menora = buildDealQuote(
      request({
        productId: pension,
        productName: 'פנסיה',
        variantId: transfer,
        institutionId: 'menora',
        institutionTypeId: insurance,
        rules: [perMillion('pension-insurance-live', pension, '3000', { variantId: transfer, institutionTypeId: insurance })],
      }),
    );
    const clalQuote = buildDealQuote(
      request({
        productId: pension,
        productName: 'פנסיה',
        variantId: transfer,
        institutionId: clal,
        institutionTypeId: insurance,
        rules: [
          perMillion('pension-insurance-live', pension, '3000', { variantId: transfer, institutionTypeId: insurance }),
          perMillion('pension-clal-zero', pension, '0', {
            variantId: transfer,
            institutionTypeId: null,
            institutionId: clal,
            requiresManualAmount: false,
          }),
        ],
      }),
    );
    expect(menora.legacy.grossScope).toBe('3000.00');
    expect(clalQuote.legacy.grossScope).toBe('0.00');
    expect(clalQuote.ready).toBe(true);
  });

  it('gives an agent appointment no scope and no raise, with trailing only at an insurer', () => {
    const houseQuote = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: altshuler,
        institutionTypeId: house,
        countsAsRaise: false,
        commissionPolicy: { paysScope: false, trailingPolicy: 'insurer_only', manufacturerType: 'INVESTMENT_HOUSE' },
      }),
    );
    expect(houseQuote.countsAsRaise).toBe(false);
    expect(houseQuote.figures.scopeGrossAgorot).toBeNull();
    expect(houseQuote.figures.trailingMonthlyNetAgorot).toBe('0');
    expect(houseQuote.ready).toBe(true);

    const insurer = buildDealQuote(
      request({
        productId: savings,
        productName: 'חיסכון',
        institutionId: 'menora',
        institutionTypeId: insurance,
        countsAsRaise: false,
        commissionPolicy: { paysScope: false, trailingPolicy: 'insurer_only', manufacturerType: 'INSURANCE' },
        rules: rules.filter((item) => item.kind === 'trailing'),
      }),
    );
    expect(insurer.figures.scopeGrossAgorot).toBeNull();
    expect(insurer.figures.trailingAnnualGrossAgorot).not.toBeNull();
    expect(insurer.countsAsRaise).toBe(false);
  });

  it('prices the six appointment modes with no scope, no raise, and no clawback', () => {
    const matrix: Array<{
      policy: 'standard' | 'insurer_only';
      manufacturer: 'INVESTMENT_HOUSE' | 'INSURANCE';
      trailing: boolean;
    }> = [
      { policy: 'insurer_only', manufacturer: 'INVESTMENT_HOUSE', trailing: false },
      { policy: 'insurer_only', manufacturer: 'INSURANCE', trailing: true },
      { policy: 'standard', manufacturer: 'INVESTMENT_HOUSE', trailing: true },
      { policy: 'standard', manufacturer: 'INSURANCE', trailing: true },
      { policy: 'insurer_only', manufacturer: 'INVESTMENT_HOUSE', trailing: false },
      { policy: 'insurer_only', manufacturer: 'INSURANCE', trailing: true },
    ];
    for (const item of matrix) {
      const quote = buildDealQuote(
        request({
          productId: savings,
          productName: 'חיסכון',
          institutionId: item.manufacturer === 'INSURANCE' ? phoenix : altshuler,
          institutionTypeId: item.manufacturer === 'INSURANCE' ? insurance : house,
          countsAsRaise: false,
          deposit: {
            type: 'one_time',
            oneTimeAgorot: shekelsToAgorot('1000000'),
            monthlyAgorot: null,
          },
          commissionPolicy: {
            paysScope: false,
            trailingPolicy: item.policy,
            manufacturerType: item.manufacturer,
            clawbackApplies: false,
            note: 'מינוי סוכן: אין עמלת היקף',
          },
        }),
      );
      expect(quote.countsAsRaise).toBe(false);
      expect(quote.clawbackApplies).toBe(false);
      expect(quote.legacy.grossScope).toBe('0.00');
      expect(quote.legacy.netScope).toBe('0.00');
      expect(quote.appointmentRule).toContain('אין עמלת היקף');
      const trailing = quote.figures.trailingMonthlyNetAgorot;
      if (item.trailing) expect(Number(trailing)).toBeGreaterThan(0);
      else expect(trailing === '0' || trailing == null).toBe(true);
    }
  });

  it('pays an appointment no scope and no ongoing commission on a monthly deposit', () => {
    const trailingRule = rule({
      id: 'trail-invest',
      versionId: early.id,
      productId: investment,
      variantId: null,
      institutionTypeId: null,
      institutionId: null,
      kind: 'trailing',
      rateType: 'percent',
      rateValue: '0.002124',
      capShekels: null,
      calculationBase: 'aum',
      paymentFrequency: 'monthly',
      isException: false,
      requiresManualAmount: false,
      pendingConfirmation: false,
    });
    const phoenixMonthly = rule({
      ...trailingRule,
      id: 'invest-phoenix-5',
      variantId: ongoing,
      institutionId: phoenix,
      kind: 'ongoing_deposits',
      rateValue: '0.05',
      calculationBase: 'annual_deposits',
      paymentFrequency: 'annual',
    });
    const quoteFor = (
      type: 'monthly' | 'both',
      manufacturer: 'INVESTMENT_HOUSE' | 'INSURANCE',
      commissionPolicy?: DealQuoteRequest['commissionPolicy'],
      extra: Partial<DealQuoteRequest> = {},
    ) =>
      buildDealQuote(
        request({
          productId: investment,
          productName: 'גמל להשקעה',
          institutionId: manufacturer === 'INSURANCE' ? phoenix : altshuler,
          institutionTypeId: manufacturer === 'INSURANCE' ? insurance : house,
          monthlyVariantId: ongoing,
          aumAgorot: 0n,
          deposit: {
            type,
            oneTimeAgorot: type === 'both' ? shekelsToAgorot('136000') : null,
            monthlyAgorot: shekelsToAgorot('5000'),
          },
          rules: [
            ...rules,
            perMillion('invest-scope-house', investment, '7000'),
            perMillion('invest-scope-insurance', investment, '7000', { institutionTypeId: insurance }),
            trailingRule,
            phoenixMonthly,
          ],
          ...(commissionPolicy ? { commissionPolicy } : {}),
          ...extra,
        }),
      );

    for (const type of ['monthly', 'both'] as const) {
      for (const manufacturer of ['INVESTMENT_HOUSE', 'INSURANCE'] as const) {
        const paying = quoteFor(type, manufacturer);
        expect(paying.figures.scopeNetAgorot).toBe(type === 'both' ? '150712' : '114407');
        for (const trailingPolicy of ['standard', 'insurer_only'] as const) {
          for (const note of ['מינוי סוכן: אין עמלת היקף', null]) {
            const quote = quoteFor(type, manufacturer, {
              paysScope: false,
              trailingPolicy,
              manufacturerType: manufacturer,
              note,
            });
            const name = `${type} ${manufacturer} ${trailingPolicy} ${note}`;
            expect(quote.ready, name).toBe(true);
            expect(quote.blocked, name).toBe(false);
            expect(quote.figures.scopeGrossAgorot, name).toBeNull();
            expect(quote.figures.scopeNetAgorot, name).toBeNull();
            expect(quote.figures.ongoingAnnualGrossAgorot, name).toBeNull();
            expect(quote.legacy.grossScope, name).toBe('0.00');
            expect(quote.legacy.netScope, name).toBe('0.00');
            expect(quote.ruleIds.ongoing, name).toBeNull();

            const paysTrailing = type === 'both' && (trailingPolicy === 'standard' || manufacturer === 'INSURANCE');
            expect(quote.legacy.netMonthly, name).toBe(paysTrailing ? '18.36' : '0.00');

            const text = quote.lines.map((line) => line.text).join('\n');
            expect(text, name).not.toContain(labels.deposits.noOneTimeRule);
            expect(text, name).not.toContain(labels.deposits.noMonthlyRule);
            expect(text, name).not.toContain(labels.deposits.scopeMonthly);
            const expectedNote =
              note ?? (paysTrailing && trailingPolicy === 'standard' ? null : labels.agentAppointmentNote);
            expect(quote.message, name).toBe(expectedNote);
            if (expectedNote) expect(quote.lines.filter((line) => line.text === expectedNote), name).toHaveLength(1);
          }
        }
      }
    }

    const variantMonthly = quoteFor(
      'monthly',
      'INSURANCE',
      { paysScope: false, trailingPolicy: 'standard', manufacturerType: 'INSURANCE' },
      { variantId: ongoing },
    );
    expect(variantMonthly.ready).toBe(true);
    expect(variantMonthly.figures.scopeNetAgorot).toBeNull();
    expect(variantMonthly.figures.ongoingAnnualGrossAgorot).toBeNull();
  });

  it('pays a pension appointment no commission for every deposit shape and manufacturer', () => {
    const pensionOngoing = (variantId: string, manufacturer: 'INVESTMENT_HOUSE' | 'INSURANCE') =>
      rule({
        id: `pension-ong-${variantId}-${manufacturer}`,
        versionId: early.id,
        productId: pension,
        variantId,
        institutionTypeId: manufacturer === 'INSURANCE' ? insurance : house,
        institutionId: null,
        kind: 'ongoing_deposits',
        rateType: 'percent',
        rateValue: manufacturer === 'INSURANCE' ? '0.10' : '0.07',
        capShekels: null,
        calculationBase: 'deposit',
        paymentFrequency: 'annual',
        isException: false,
        requiresManualAmount: false,
        pendingConfirmation: false,
      });
    const pensionRules = [
      ...rules.filter((item) => item.productId === pension),
      pensionOngoing(transfer, 'INVESTMENT_HOUSE'),
      pensionOngoing(transfer, 'INSURANCE'),
      pensionOngoing(ongoing, 'INVESTMENT_HOUSE'),
      pensionOngoing(ongoing, 'INSURANCE'),
      rule({
        id: 'pension-trail',
        versionId: early.id,
        productId: pension,
        variantId: null,
        institutionTypeId: null,
        institutionId: null,
        kind: 'trailing',
        rateType: 'percent',
        rateValue: '0.002124',
        capShekels: null,
        calculationBase: 'aum',
        paymentFrequency: 'monthly',
        isException: false,
        requiresManualAmount: false,
        pendingConfirmation: false,
      }),
    ];
    const kinds = [
      { name: 'מינוי סוכן', note: 'מינוי סוכן: אין עמלת היקף', trailingPolicy: 'insurer_only' as const },
      { name: 'מינוי סוכן (ארבע עונות)', note: 'מינוי סוכן (ארבע עונות): אין עמלת היקף', trailingPolicy: 'standard' as const },
      { name: 'מינוי סוכן ללא העברה', note: null, trailingPolicy: 'insurer_only' as const },
    ];
    for (const kind of kinds) {
      for (const manufacturer of ['INVESTMENT_HOUSE', 'INSURANCE'] as const) {
        for (const type of ['one_time', 'monthly', 'both'] as const) {
          const quote = buildDealQuote(
            request({
              productId: pension,
              productName: 'פנסיה',
              variantId: type === 'one_time' ? transfer : ongoing,
              institutionId: manufacturer === 'INSURANCE' ? phoenix : altshuler,
              institutionTypeId: manufacturer === 'INSURANCE' ? insurance : house,
              monthlyVariantId: ongoing,
              aumAgorot: type === 'one_time' ? shekelsToAgorot('1000000') : 0n,
              deposit: {
                type,
                oneTimeAgorot: type === 'monthly' ? null : shekelsToAgorot('1000000'),
                monthlyAgorot: type === 'one_time' ? null : shekelsToAgorot('5645'),
              },
              rules: pensionRules,
              commissionPolicy: {
                paysScope: false,
                trailingPolicy: kind.trailingPolicy,
                manufacturerType: manufacturer,
                note: kind.note,
              },
            }),
          );
          const name = `${kind.name} ${type} ${manufacturer}`;
          expect(quote.ready, name).toBe(true);
          expect(quote.blocked, name).toBe(false);
          expect(quote.manualRequired, name).toBe(false);
          expect(quote.figures.scopeGrossAgorot, name).toBeNull();
          expect(quote.figures.scopeNetAgorot, name).toBeNull();
          expect(quote.figures.ongoingAnnualGrossAgorot, name).toBeNull();
          expect(quote.figures.pensionOneTime, name).toBe(false);
          expect(quote.figures.trailingAnnualGrossAgorot, name).toBe('0');
          expect(quote.figures.trailingMonthlyNetAgorot, name).toBe('0');
          expect(quote.legacy.grossScope, name).toBe('0.00');
          expect(quote.legacy.netScope, name).toBe('0.00');
          expect(quote.legacy.netMonthly, name).toBe('0.00');
          expect(quote.message, name).toBe(labels.pensionAppointmentNote);
          expect(quote.appointmentRule, name).toBe(labels.pensionAppointmentNote);
          const text = quote.lines.map((line) => line.text).join('\n');
          expect(text, name).toContain(labels.pensionAppointmentNote);
          expect(text, name).not.toContain(labels.deposits.noOneTimeRule);
          expect(text, name).not.toContain(labels.deposits.noMonthlyRule);
          expect(text, name).not.toContain(labels.manualRequired);
          expect(text, name).not.toContain(labels.agentAppointmentNote);
          expect(text, name).not.toContain('שכר בסיס (נפרעים) משולם');
        }

        const withoutDeposit = buildDealQuote(
          request({
            productId: pension,
            productName: 'פנסיה',
            variantId: transfer,
            institutionId: manufacturer === 'INSURANCE' ? 'menora' : altshuler,
            institutionTypeId: manufacturer === 'INSURANCE' ? insurance : house,
            aumAgorot: shekelsToAgorot('1000000'),
            rules: pensionRules,
            commissionPolicy: {
              paysScope: false,
              trailingPolicy: kind.trailingPolicy,
              manufacturerType: manufacturer,
              note: kind.note,
            },
          }),
        );
        const bare = `${kind.name} no-deposit ${manufacturer}`;
        expect(withoutDeposit.ready, bare).toBe(true);
        expect(withoutDeposit.figures.scopeNetAgorot, bare).toBeNull();
        expect(withoutDeposit.figures.trailingMonthlyNetAgorot, bare).toBe('0');
        expect(withoutDeposit.message, bare).toBe(labels.pensionAppointmentNote);
        expect(withoutDeposit.appointmentRule, bare).toBe(labels.pensionAppointmentNote);
      }
    }

    const paying = buildDealQuote(
      request({
        productId: pension,
        productName: 'פנסיה',
        variantId: ongoing,
        institutionId: altshuler,
        institutionTypeId: house,
        deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: shekelsToAgorot('5645') },
        rules: [pensionOngoing(ongoing, 'INVESTMENT_HOUSE')],
      }),
    );
    expect(paying.ready).toBe(true);
    expect(paying.figures.pensionOneTime).toBe(true);
    expect(paying.figures.scopeNetAgorot).toBe(shekelsToAgorot('2009.24').toString());
    expect(paying.message).not.toBe(labels.pensionAppointmentNote);
  });

  it('prices a structured product from half the issuance fee and keeps trailing at zero', () => {
    const cases = [
      { fee: '4.25', net: '8103.81', gross: '21250.00' },
      { fee: '3.50', net: '6673.73', gross: '17500.00' },
      { fee: '3.00', net: '5720.34', gross: '15000.00' },
    ];
    for (const item of cases) {
      const quote = buildDealQuote(
        request({
          productId: 'structured',
          productName: 'מוצר מובנה',
          institutionId: 'menora',
          rules: [],
          issuanceFeePct: item.fee,
          aumAgorot: shekelsToAgorot('1000000'),
        }),
      );
      expect(quote.ready).toBe(true);
      expect(quote.legacy.grossScope).toBe(item.gross);
      expect(quote.legacy.netScope).toBe(item.net);
      expect(quote.legacy.netMonthly).toBe('0.00');
      expect(quote.legacy.grossMonthly).toBe('0.00');
      expect(quote.lines.map((line) => line.text).join('\n')).toContain('עמלת הנפקה');
      expect(quote.lines.map((line) => line.text).join('\n')).toContain('0 ₪');
    }
    const missing = buildDealQuote(request({ productId: 'structured', productName: 'מוצר מובנה', institutionId: 'menora', rules: [] }));
    expect(missing.ready).toBe(false);
    expect(missing.message).toBe('עמלת הנפקה מינימלית למוצר מובנה היא 3%');
    const low = buildDealQuote(
      request({ productId: 'structured', productName: 'מוצר מובנה', institutionId: 'menora', rules: [], issuanceFeePct: '2.99' }),
    );
    expect(low.ready).toBe(false);
    expect(low.message).toBe('עמלת הנפקה מינימלית למוצר מובנה היא 3%');

    const pensionOngoing = buildDealQuote(
      request({
        productId: pension,
        productName: 'פנסיה',
        variantId: ongoing,
        institutionId: 'menora',
        institutionTypeId: insurance,
        separateBaseAgorot: shekelsToAgorot('10000'),
        decisions: [...decisions, { versionId: early.id, key: 'pension_ongoing_base', status: 'open', value: null }],
        rules: [
          rule({
            id: 'pension-ongoing',
            versionId: early.id,
            productId: pension,
            variantId: ongoing,
            institutionTypeId: insurance,
            institutionId: null,
            kind: 'ongoing_deposits',
            rateType: 'percent',
            rateValue: '0.10',
            capShekels: null,
            calculationBase: 'deposit',
            paymentFrequency: 'annual',
            isException: false,
            requiresManualAmount: false,
            pendingConfirmation: false,
          }),
        ],
      }),
    );
    expect(pensionOngoing.lines.some((line) => line.text === labels.pensionBaseOpen)).toBe(false);
    expect(pensionOngoing.lines.some((line) => line.text.startsWith(labels.afterHq))).toBe(false);
    expect(pensionOngoing.lines.some((line) => line.text === labels.annualPaymentUnconfigured)).toBe(false);
    expect(pensionOngoing.calculationBaseLabel).toBe(labels.depositPercent);
    expect(pensionOngoing.figures.pensionOneTime).toBe(true);
    expect(pensionOngoing.figures.ongoingAnnualGrossAgorot).toBeNull();
    expect(pensionOngoing.figures.ongoingPocketAgorot).toBeNull();
    expect(pensionOngoing.figures.trailingMonthlyGrossAgorot).toBeNull();
    expect(pensionOngoing.figures.scopeGrossAgorot).toBe(shekelsToAgorot('1000').toString());
    expect(pensionOngoing.figures.scopeNetAgorot).toBe(shekelsToAgorot('423.73').toString());
    expect(pensionOngoing.legacy.grossMonthly).toBe('0.00');
    expect(pensionOngoing.explanations.scope).toBe(labels.pensionOngoingHelp);
  });

  it('pays a one-time pension contribution of 2,009.24 at an investment house and 2,870.34 at an insurer', () => {
    for (const variantId of ['comprehensive', 'supplementary'] as const) {
      const houseQuote = buildDealQuote(
        request({
          productId: pension,
          productName: 'פנסיה',
          variantId,
          institutionId: altshuler,
          institutionTypeId: house,
          deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: shekelsToAgorot('5645') },
          decisions: [...decisions, { versionId: early.id, key: 'pension_ongoing_base', status: 'open', value: null }],
          rules: [
            rule({
              id: `pension-${variantId}-house`,
              versionId: early.id,
              productId: pension,
              variantId,
              institutionTypeId: house,
              institutionId: null,
              kind: 'ongoing_deposits',
              rateType: 'percent',
              rateValue: '0.07',
              capShekels: null,
              calculationBase: 'deposit',
              paymentFrequency: 'annual',
              isException: false,
              requiresManualAmount: false,
              pendingConfirmation: false,
            }),
          ],
        }),
      );
      const houseText = houseQuote.lines.map((line) => line.text).join('\n');
      expect(houseQuote.figures.pensionOneTime).toBe(true);
      expect(houseQuote.figures.ongoingAnnualGrossAgorot).toBeNull();
      expect(houseQuote.figures.ongoingPocketAgorot).toBeNull();
      expect(houseQuote.figures.trailingAnnualGrossAgorot).toBeNull();
      expect(houseQuote.figures.trailingMonthlyGrossAgorot).toBeNull();
      expect(houseQuote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('4741.80').toString());
      expect(houseQuote.figures.afterSplitAgorot).toBe(shekelsToAgorot('2370.90').toString());
      expect(houseQuote.figures.scopeNetAgorot).toBe(shekelsToAgorot('2009.24').toString());
      expect(houseQuote.legacy.netScope).toBe('2009.24');
      expect(houseQuote.legacy.grossMonthly).toBe('0.00');
      expect(houseQuote.legacy.netMonthly).toBe('0.00');
      expect(houseQuote.legacy.annualGross).toBe('0.00');
      expect(houseText).toContain('67,740.00');
      expect(houseText).toContain('4,741.80');
      expect(houseText).toContain('2,370.90');
      expect(houseText).toContain('2,009.24');
      expect(houseText).toContain('עמלה חד-פעמית');
      expect(houseText).not.toContain(labels.afterHq);
      expect(houseText).not.toContain(labels.pensionBaseOpen);
      expect(houseText).not.toContain(labels.annualPaymentUnconfigured);
      expect(houseQuote.explanations.scope).toBe(labels.pensionOngoingHelp);
      expect(houseQuote.explanations.ongoingAnnual).toBeNull();

      const insurerQuote = buildDealQuote(
        request({
          productId: pension,
          productName: 'פנסיה',
          variantId,
          institutionId: phoenix,
          institutionTypeId: insurance,
          deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: shekelsToAgorot('5645') },
          rules: [
            rule({
              id: `pension-${variantId}-insurer`,
              versionId: early.id,
              productId: pension,
              variantId,
              institutionTypeId: insurance,
              institutionId: null,
              kind: 'ongoing_deposits',
              rateType: 'percent',
              rateValue: '0.10',
              capShekels: null,
              calculationBase: 'deposit',
              paymentFrequency: 'annual',
              isException: false,
              requiresManualAmount: false,
              pendingConfirmation: false,
            }),
          ],
        }),
      );
      expect(insurerQuote.figures.pensionOneTime).toBe(true);
      expect(insurerQuote.figures.ongoingAnnualGrossAgorot).toBeNull();
      expect(insurerQuote.figures.scopeGrossAgorot).toBe(shekelsToAgorot('6774').toString());
      expect(insurerQuote.figures.afterSplitAgorot).toBe(shekelsToAgorot('3387').toString());
      expect(insurerQuote.figures.scopeNetAgorot).toBe(shekelsToAgorot('2870.34').toString());
      expect(insurerQuote.legacy.netMonthly).toBe('0.00');
      expect(insurerQuote.figures.trailingMonthlyGrossAgorot).toBeNull();
      expect(insurerQuote.lines.map((line) => line.text).join('\n')).not.toContain(labels.afterHq);

      const untyped = buildDealQuote(
        request({
          productId: pension,
          productName: 'פנסיה',
          variantId,
          institutionId: 'bare',
          institutionTypeId: null,
          deposit: { type: 'monthly', oneTimeAgorot: null, monthlyAgorot: shekelsToAgorot('5645') },
          rules: [
            rule({
              id: `pension-${variantId}-untyped`,
              versionId: early.id,
              productId: pension,
              variantId,
              institutionTypeId: house,
              institutionId: null,
              kind: 'ongoing_deposits',
              rateType: 'percent',
              rateValue: '0.07',
              capShekels: null,
              calculationBase: 'deposit',
              paymentFrequency: 'one_time',
              isException: false,
              requiresManualAmount: false,
              pendingConfirmation: false,
            }),
          ],
        }),
      );
      expect(untyped.figures.scopeNetAgorot).toBeNull();
      expect(untyped.figures.pensionOneTime).toBe(false);
    }
  });
});
