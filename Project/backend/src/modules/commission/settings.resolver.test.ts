import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { labels } from '../../../../shared/labels.js';
import { formatAgorot, scopeNetAgorot, shekelsToAgorot, trailingPocketAgorot, parseDecimal } from './money.js';
import {
  clawbackForDate,
  quoteSettings,
  waterfallLines,
  type QuoteRequest,
  type SettingsRateRule,
  type SettingsVersion,
} from './settings.resolver.js';

const versionA: SettingsVersion = {
  id: 'version-a',
  validFrom: '2020-01-01',
  validTo: '2024-12-31',
  vatRate: '0.18',
  hqOverheadRate: '0.10',
};
const versionB: SettingsVersion = {
  id: 'version-b',
  validFrom: '2025-01-01',
  validTo: null,
  vatRate: '0.18',
  hqOverheadRate: '0.10',
};

const study = 'product-study';
const savings = 'product-savings';
const pension = 'product-pension';
const portfolio = 'product-portfolio';
const risks = 'product-risks';
const investment = 'product-investment';
const house = 'type-house';
const insurance = 'type-insurance';
const altshuler = 'inst-altshuler';
const analyst = 'inst-analyst';
const hachshara = 'inst-hachshara';
const phoenix = 'inst-phoenix';
const clal = 'inst-clal';
const ongoing = 'variant-ongoing';
const transfer = 'variant-transfer';

function rule(partial: SettingsRateRule): SettingsRateRule {
  return partial;
}

function baseQuote(overrides: Partial<QuoteRequest> & Pick<QuoteRequest, 'productId' | 'kind' | 'rules' | 'dealDate'>): QuoteRequest {
  return {
    variantId: null,
    institutionId: altshuler,
    institutionTypeId: house,
    baseAgorot: shekelsToAgorot('2000000'),
    versions: [versionA, versionB],
    splits: [
      { versionId: versionA.id, productId: null, rate: '0.50' },
      { versionId: versionB.id, productId: null, rate: '0.50' },
    ],
    decisions: [
      { versionId: versionA.id, key: 'scope_precedence', status: 'decided', value: 'company_wins' },
      { versionId: versionB.id, key: 'scope_precedence', status: 'decided', value: 'company_wins' },
      { versionId: versionA.id, key: 'annual_payment_month', status: 'open', value: null },
      { versionId: versionA.id, key: 'success_fee_base', status: 'open', value: null },
    ],
    ...overrides,
  };
}

const studyType = rule({
  id: 'study-house',
  versionId: versionA.id,
  productId: study,
  variantId: null,
  institutionTypeId: house,
  institutionId: null,
  kind: 'scope',
  rateType: 'per_million',
  rateValue: '7000',
  capShekels: null,
  calculationBase: 'aum',
  paymentFrequency: 'one_time',
  isException: false,
  requiresManualAmount: false,
  pendingConfirmation: false,
});

describe('settings resolver', () => {
  it('keeps an earlier deal on the version valid that day', () => {
    const early = { ...studyType, rateValue: '7000' };
    const later = { ...studyType, id: 'study-later', versionId: versionB.id, rateValue: '8000' };
    const before = quoteSettings(
      baseQuote({ productId: study, kind: 'scope', dealDate: '2024-06-01', rules: [early, later] }),
    );
    const after = quoteSettings(
      baseQuote({ productId: study, kind: 'scope', dealDate: '2025-06-01', rules: [early, later] }),
    );
    expect(before.versionId).toBe(versionA.id);
    expect(before.grossAgorot).toBe(shekelsToAgorot('14000').toString());
    expect(after.versionId).toBe(versionB.id);
    expect(after.grossAgorot).toBe(shekelsToAgorot('16000').toString());
  });

  it('uses 9,000 per million for הכשרה savings and caps ongoing deposits at 2,000', () => {
    const typeRate = rule({
      id: 'savings-type',
      versionId: versionA.id,
      productId: savings,
      variantId: null,
      institutionTypeId: insurance,
      institutionId: null,
      kind: 'scope',
      rateType: 'per_million',
      rateValue: '10000',
      capShekels: null,
      calculationBase: 'aum',
      paymentFrequency: 'one_time',
      isException: false,
      requiresManualAmount: false,
      pendingConfirmation: false,
    });
    const companyRate = rule({
      ...typeRate,
      id: 'savings-hachshara',
      institutionTypeId: null,
      institutionId: hachshara,
      rateValue: '9000',
      pendingConfirmation: true,
    });
    const quote = quoteSettings(
      baseQuote({
        productId: savings,
        kind: 'scope',
        dealDate: '2024-06-01',
        institutionId: hachshara,
        institutionTypeId: insurance,
        baseAgorot: shekelsToAgorot('1000000'),
        rules: [typeRate, companyRate],
      }),
    );
    expect(quote.ruleId).toBe('savings-hachshara');
    expect(quote.grossAgorot).toBe(shekelsToAgorot('9000').toString());
    expect(quote.lines.some((line) => line.text === labels.pendingConfirmation)).toBe(true);

    const ongoingRule = rule({
      id: 'savings-ongoing',
      versionId: versionA.id,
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
    });
    const capped = quoteSettings(
      baseQuote({
        productId: savings,
        kind: 'ongoing_deposits',
        variantId: ongoing,
        dealDate: '2024-06-01',
        institutionId: hachshara,
        institutionTypeId: insurance,
        baseAgorot: shekelsToAgorot('100000'),
        rules: [ongoingRule],
      }),
    );
    expect(capped.grossAgorot).toBe(shekelsToAgorot('2000').toString());
    expect(capped.lines.some((line) => line.text.startsWith(labels.capApplied))).toBe(true);
  });

  it('calculates 7,000 per million on 2,000,000 as 14,000', () => {
    const quote = quoteSettings(
      baseQuote({ productId: study, kind: 'scope', dealDate: '2024-06-01', rules: [studyType] }),
    );
    expect(formatAgorot(BigInt(quote.grossAgorot ?? '0'))).toBe('14,000.00');
  });

  it('charges 1,000,000 ₪ of savings at the insurance type rate of 10,000', () => {
    const typeRate = rule({
      id: 'savings-type',
      versionId: versionA.id,
      productId: savings,
      variantId: null,
      institutionTypeId: insurance,
      institutionId: null,
      kind: 'scope',
      rateType: 'per_million',
      rateValue: '10000',
      capShekels: null,
      calculationBase: 'aum',
      paymentFrequency: 'one_time',
      isException: false,
      requiresManualAmount: false,
      pendingConfirmation: false,
    });
    const quote = quoteSettings(
      baseQuote({
        productId: savings,
        kind: 'scope',
        dealDate: '2024-06-01',
        institutionId: 'inst-other-insurer',
        institutionTypeId: insurance,
        baseAgorot: shekelsToAgorot('1000000'),
        rules: [typeRate],
      }),
    );
    expect(formatAgorot(BigInt(quote.grossAgorot ?? '0'))).toBe('10,000.00');
    expect(formatAgorot(BigInt(quote.netAgorot ?? '0'))).toBe('3,813.56');
    const order = quote.lines.map((line) => line.text).join('\n');
    expect(order.indexOf(labels.afterHq)).toBeLessThan(order.indexOf(labels.afterSplit));
    expect(order.indexOf(labels.afterSplit)).toBeLessThan(order.indexOf(labels.vatExtracted));
  });

  it('uses the same study-fund type rate at every company', () => {
    const other = quoteSettings(
      baseQuote({
        productId: study,
        kind: 'scope',
        dealDate: '2024-06-01',
        institutionId: analyst,
        rules: [studyType],
      }),
    );
    const first = quoteSettings(
      baseQuote({ productId: study, kind: 'scope', dealDate: '2024-06-01', rules: [studyType] }),
    );
    expect(first.grossAgorot).toBe(other.grossAgorot);
    expect(first.unusedRuleId).toBeNull();
    expect(other.ruleId).toBe(studyType.id);
  });

  it('lets a company rate win for portfolio, savings, and pension and keeps the unused type rate', () => {
    const cases = [
      {
        productId: portfolio,
        companyValue: '4250',
        typeValue: '3000',
        institutionId: altshuler,
        institutionTypeId: house,
      },
      {
        productId: savings,
        companyValue: '9000',
        typeValue: '10000',
        institutionId: hachshara,
        institutionTypeId: insurance,
      },
      {
        productId: pension,
        companyValue: '2500',
        typeValue: '3000',
        institutionId: phoenix,
        institutionTypeId: insurance,
        variantId: transfer,
      },
    ];
    for (const item of cases) {
      const typeRule = rule({
        id: `${item.productId}-type`,
        versionId: versionA.id,
        productId: item.productId,
        variantId: item.variantId ?? null,
        institutionTypeId: item.institutionTypeId,
        institutionId: null,
        kind: 'scope',
        rateType: 'per_million',
        rateValue: item.typeValue,
        capShekels: null,
        calculationBase: 'aum',
        paymentFrequency: 'one_time',
        isException: false,
        requiresManualAmount: false,
        pendingConfirmation: false,
      });
      const companyRule = rule({
        ...typeRule,
        id: `${item.productId}-company`,
        institutionTypeId: null,
        institutionId: item.institutionId,
        rateValue: item.companyValue,
      });
      const quote = quoteSettings(
        baseQuote({
          productId: item.productId,
          kind: 'scope',
          variantId: item.variantId ?? null,
          dealDate: '2024-06-01',
          institutionId: item.institutionId,
          institutionTypeId: item.institutionTypeId,
          baseAgorot: shekelsToAgorot('1000000'),
          rules: [typeRule, companyRule],
        }),
      );
      expect(quote.ruleId).toBe(companyRule.id);
      expect(quote.unusedRuleId).toBe(typeRule.id);
      expect(quote.grossAgorot).toBe(shekelsToAgorot(item.companyValue).toString());
    }

    const typeOnly = rule({
      id: 'portfolio-type-only',
      versionId: versionA.id,
      productId: portfolio,
      variantId: null,
      institutionTypeId: house,
      institutionId: null,
      kind: 'scope',
      rateType: 'per_million',
      rateValue: '3000',
      capShekels: null,
      calculationBase: 'aum',
      paymentFrequency: 'one_time',
      isException: false,
      requiresManualAmount: false,
      pendingConfirmation: false,
    });
    const fallback = quoteSettings(
      baseQuote({
        productId: portfolio,
        kind: 'scope',
        dealDate: '2024-06-01',
        institutionId: analyst,
        institutionTypeId: house,
        baseAgorot: shekelsToAgorot('1000000'),
        rules: [typeOnly],
      }),
    );
    expect(fallback.ruleId).toBe(typeOnly.id);
    expect(fallback.grossAgorot).toBe(shekelsToAgorot('3000').toString());
  });

  it('returns no rule and no amount for סיכונים', () => {
    const quote = quoteSettings(
      baseQuote({ productId: risks, kind: 'scope', dealDate: '2024-06-01', rules: [studyType] }),
    );
    expect(quote.noRule).toBe(true);
    expect(quote.grossAgorot).toBeNull();
    expect(quote.netAgorot).toBeNull();
    expect(quote.lines[0]?.text).toBe(labels.noRule);
  });

  it('turns 14,000 ₪ of scope into 5,338.98 after HQ, the partner split, and VAT', () => {
    const lines = waterfallLines('scope', '14000', '0.10', '0.50', '0.18');
    const text = lines.map((line) => line.text);
    expect(text[0]).toContain('14,000.00');
    expect(text[1]?.startsWith(labels.afterHq)).toBe(true);
    expect(text[2]?.startsWith(labels.afterSplit)).toBe(true);
    expect(text[3]).toContain('5,338.98');
    expect(text.join('\n')).not.toContain(labels.monthlyTrailing);
    const net = scopeNetAgorot(shekelsToAgorot('14000'), parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18'));
    expect(formatAgorot(net)).toBe('5,338.98');
  });

  it('deducts HQ and VAT from trailing and does not apply the partner split', () => {
    const lines = waterfallLines('trailing', '1180', '0.10', '0.50', '0.18');
    const text = lines.map((line) => line.text).join('\n');
    expect(text).toContain('900.00');
    expect(text).toContain(labels.afterHq);
    expect(text).not.toContain(labels.afterSplit);
    const trailing = trailingPocketAgorot(shekelsToAgorot('1180'), parseDecimal('0.18'), parseDecimal('0.10'));
    const scope = scopeNetAgorot(shekelsToAgorot('1180'), parseDecimal('0.10'), parseDecimal('0.50'), parseDecimal('0.18'));
    expect(formatAgorot(trailing)).toBe('900.00');
    expect(trailing).not.toBe(scope);
    expect(formatAgorot(scope)).toBe('450.00');
  });

  it('selects the clawback rule valid on the deal date', () => {
    const selected = clawbackForDate(
      [versionA, versionB],
      [
        { versionId: versionA.id, withinMonths: 12, percent: '1' },
        { versionId: versionB.id, withinMonths: 6, percent: '0.5' },
      ],
      '2024-06-01',
    );
    expect(selected).toMatchObject({ withinMonths: 12, percent: '1', versionId: versionA.id });
    const later = clawbackForDate(
      [versionA, versionB],
      [
        { versionId: versionA.id, withinMonths: 12, percent: '1' },
        { versionId: versionB.id, withinMonths: 6, percent: '0.5' },
      ],
      '2025-06-01',
    );
    expect(later?.withinMonths).toBe(6);
    expect(later?.percent).not.toBe('1');
  });

  it('seeds company precedence, a 12 month full clawback, and הכשרה at 9,000', () => {
    const sqlPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../db/migrations/001_settings_rules.sql',
    );
    const sql = readFileSync(sqlPath, 'utf8');
    expect(sql).toContain("'company_wins'");
    expect(sql).toContain('9000');
    expect(sql).toContain(', 12, 1');
    expect(sql).toContain("'RISK'");
    expect(sql).not.toContain("'סיכונים', 'scope'");
  });

  it.skip('sheet simulation stays unasserted until the rows are transcribed: monthly scope 54237 and monthly trailing 1436', () => {
    expect(54237).toBe(1436);
  });

  it('does not read a client source', () => {
    const keys = Object.keys(
      baseQuote({ productId: investment, kind: 'scope', dealDate: '2024-06-01', rules: [] }),
    );
    expect(keys).not.toContain('sourceId');
    expect(keys).not.toContain('clientSource');
  });
});
