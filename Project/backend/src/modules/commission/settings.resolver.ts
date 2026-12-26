import { labels, type CommissionKind, type DecisionKey } from '../../../../shared/labels.js';
import {
  formatAgorot,
  formatRatePercent,
  parseDecimal,
  perMillionGrossAgorot,
  percentGrossAgorot,
  roundDiv,
  scopeNetAgorot,
  shekelsToAgorot,
  trailingPocketAgorot,
} from './money.js';

export type RateType = 'per_million' | 'percent' | 'fixed' | 'none';
export type PaymentFrequency = 'one_time' | 'annual' | 'monthly';

export interface SettingsVersion {
  id: string;
  validFrom: string;
  validTo: string | null;
  vatRate: string;
  hqOverheadRate: string;
}

export interface SettingsRateRule {
  id: string;
  versionId: string;
  productId: string;
  variantId: string | null;
  institutionTypeId: string | null;
  institutionId: string | null;
  kind: CommissionKind;
  rateType: RateType;
  rateValue: string | null;
  capShekels: string | null;
  calculationBase: 'aum' | 'annual_deposits' | 'premium' | 'deposit' | null;
  paymentFrequency: PaymentFrequency;
  isException: boolean;
  requiresManualAmount: boolean;
  pendingConfirmation: boolean;
  trailingPartnerSplit?: boolean;
}

export interface SettingsSplitRule {
  versionId: string;
  productId: string | null;
  rate: string;
}

export interface SettingsClawbackRule {
  versionId: string;
  withinMonths: number;
  percent: string;
  fromMonth?: number;
  toMonth?: number | null;
  productScope?: string | null;
  institutionId?: string | null;
}

export interface SettingsDecision {
  versionId: string;
  key: DecisionKey;
  status: 'open' | 'decided';
  value: string | null;
}

export interface QuoteRequest {
  productId: string;
  variantId: string | null;
  institutionId: string;
  institutionTypeId: string | null;
  kind: CommissionKind;
  dealDate: string;
  baseAgorot: bigint;
  versions: SettingsVersion[];
  rules: SettingsRateRule[];
  splits: SettingsSplitRule[];
  decisions: SettingsDecision[];
}

export interface QuoteLine {
  text: string;
}

export interface SettingsQuote {
  noRule: boolean;
  blocked: boolean;
  manualRequired: boolean;
  versionId: string | null;
  versionValidFrom: string | null;
  ruleId: string | null;
  unusedRuleId: string | null;
  grossAgorot: string | null;
  netAgorot: string | null;
  monthlyGrossAgorot: string | null;
  monthlyNetAgorot: string | null;
  lines: QuoteLine[];
}

export interface ClawbackSelection {
  versionId: string;
  withinMonths: number;
  percent: string;
  validFrom: string;
}

function formatIso(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
}

export function versionForDate(versions: SettingsVersion[], isoDate: string): SettingsVersion | null {
  const matches = versions.filter(
    (version) => version.validFrom <= isoDate && (version.validTo == null || version.validTo >= isoDate),
  );
  matches.sort((left, right) => (left.validFrom < right.validFrom ? 1 : left.validFrom > right.validFrom ? -1 : 0));
  return matches[0] ?? null;
}

export function clawbackForDate(
  versions: SettingsVersion[],
  rules: SettingsClawbackRule[],
  isoDate: string,
): ClawbackSelection | null {
  const version = versionForDate(versions, isoDate);
  if (!version) {
    return null;
  }
  const rule = rules.find((item) => item.versionId === version.id);
  if (!rule) {
    return null;
  }
  return {
    versionId: version.id,
    withinMonths: rule.withinMonths,
    percent: rule.percent,
    validFrom: version.validFrom,
  };
}

function sameVariant(rule: SettingsRateRule, variantId: string | null): boolean {
  return rule.variantId === variantId;
}

function describeRate(rule: SettingsRateRule): string {
  if (rule.requiresManualAmount || rule.rateValue == null || rule.rateType === 'none') {
    return rule.requiresManualAmount ? labels.manualRequired : labels.noRule;
  }
  if (rule.rateType === 'per_million') {
    return `${formatAgorot(shekelsToAgorot(rule.rateValue))} ${labels.perMillion}`;
  }
  if (rule.rateType === 'percent') {
    return formatRatePercent(rule.rateValue);
  }
  return `${formatAgorot(shekelsToAgorot(rule.rateValue))} ₪`;
}

function splitFor(versionId: string, productId: string, splits: SettingsSplitRule[]): SettingsSplitRule | null {
  const specific = splits.find((item) => item.versionId === versionId && item.productId === productId);
  if (specific) {
    return specific;
  }
  return splits.find((item) => item.versionId === versionId && item.productId == null) ?? null;
}

export function quoteSettings(input: QuoteRequest): SettingsQuote {
  const version = versionForDate(input.versions, input.dealDate);
  if (!version) {
    return emptyQuote(true);
  }
  const inVersion = input.rules.filter(
    (rule) => rule.versionId === version.id && rule.productId === input.productId && rule.kind === input.kind && sameVariant(rule, input.variantId),
  );
  const company = inVersion.filter((rule) => rule.institutionId === input.institutionId);
  const typed = inVersion.filter(
    (rule) => rule.institutionId == null && rule.institutionTypeId != null && rule.institutionTypeId === input.institutionTypeId,
  );
  const general = inVersion.filter((rule) => rule.institutionId == null && rule.institutionTypeId == null);
  const chosen = company[0] ?? typed[0] ?? general[0] ?? null;
  if (!chosen) {
    return {
      ...emptyQuote(false),
      versionId: version.id,
      versionValidFrom: version.validFrom,
      noRule: true,
      lines: [{ text: labels.noRule }, { text: `${labels.versionFrom} ${formatIso(version.validFrom)}` }],
    };
  }

  const unused = company[0] != null ? (typed[0] ?? null) : null;
  const lines: QuoteLine[] = [
    { text: `${labels.versionFrom} ${formatIso(version.validFrom)}` },
    {
      text: company[0] != null ? labels.companyRate : typed[0] != null ? labels.typeRate : labels.generalRate,
    },
    { text: describeRate(chosen) },
  ];
  if (unused) {
    lines.push({ text: `${labels.unusedTypeRate}: ${describeRate(unused)}` });
  }
  if (chosen.pendingConfirmation) {
    lines.push({ text: labels.pendingConfirmation });
  }

  const waitingBase =
    input.kind === 'success_fee' &&
    (chosen.calculationBase == null ||
      input.decisions.some(
        (decision) => decision.versionId === version.id && decision.key === 'success_fee_base' && decision.status === 'open',
      ));
  if (waitingBase) {
    lines.push({ text: `${labels.decision.success_fee_base}: ${labels.waiting}` });
  }
  if (
    input.kind === 'ongoing_deposits' &&
    input.decisions.some(
      (decision) =>
        decision.versionId === version.id && decision.key === 'annual_payment_month' && decision.status === 'open',
    )
  ) {
    lines.push({ text: `${labels.decision.annual_payment_month}: ${labels.waiting}` });
  }

  if (chosen.requiresManualAmount || waitingBase) {
    return {
      ...emptyQuote(false),
      blocked: true,
      manualRequired: chosen.requiresManualAmount,
      versionId: version.id,
      versionValidFrom: version.validFrom,
      ruleId: chosen.id,
      unusedRuleId: unused?.id ?? null,
      lines,
    };
  }

  const gross = grossFor(chosen, input.baseAgorot);
  const capApplied =
    chosen.capShekels != null &&
    chosen.rateType === 'percent' &&
    chosen.rateValue != null &&
    percentGrossAgorot(input.baseAgorot, chosen.rateValue, null) > shekelsToAgorot(chosen.capShekels);
  if (capApplied && chosen.capShekels != null) {
    lines.push({ text: `${labels.capApplied}: ${formatAgorot(shekelsToAgorot(chosen.capShekels))} ₪` });
  }

  const vat = parseDecimal(version.vatRate);
  const hq = parseDecimal(version.hqOverheadRate);
  const split = splitFor(version.id, input.productId, input.splits);
  const splitRate = parseDecimal(split?.rate ?? '0.50');
  if (input.kind === 'trailing') {
    const partnerSplit = chosen.trailingPartnerSplit === true ? splitRate : null;
    const monthlyGross = roundDiv(gross, 12n);
    const monthlyNet = trailingPocketAgorot(monthlyGross, vat, hq, partnerSplit);
    const annualNet = trailingPocketAgorot(gross, vat, hq, partnerSplit);
    lines.push({ text: `${labels.annualTrailing}: ${formatAgorot(gross)} ₪` });
    lines.push({ text: `${labels.monthlyTrailing}: ${formatAgorot(monthlyGross)} ₪` });
    lines.push({ text: `${labels.afterHq} ${formatRatePercent(version.hqOverheadRate)}` });
    if (partnerSplit) {
      lines.push({ text: `${labels.afterSplit} ${formatRatePercent(split?.rate ?? '0.50')}` });
    }
    lines.push({ text: `${labels.vatExtracted}: ${formatAgorot(monthlyNet)} ₪` });
    lines.push({ text: `${labels.agentNet}: ${formatAgorot(monthlyNet)} ₪` });
    return {
      noRule: false,
      blocked: false,
      manualRequired: false,
      versionId: version.id,
      versionValidFrom: version.validFrom,
      ruleId: chosen.id,
      unusedRuleId: unused?.id ?? null,
      grossAgorot: gross.toString(),
      netAgorot: annualNet.toString(),
      monthlyGrossAgorot: monthlyGross.toString(),
      monthlyNetAgorot: monthlyNet.toString(),
      lines,
    };
  }

  const net = scopeNetAgorot(gross, hq, splitRate, vat);
  lines.push({ text: `${labels.grossInclVat}: ${formatAgorot(gross)} ₪` });
  lines.push({ text: `${labels.afterHq} ${formatRatePercent(version.hqOverheadRate)}` });
  lines.push({ text: `${labels.afterSplit} ${formatRatePercent(split?.rate ?? '0.50')}` });
  lines.push({ text: `${labels.vatExtracted}: ${formatAgorot(net)} ₪` });
  lines.push({ text: `${labels.agentNet}: ${formatAgorot(net)} ₪` });
  return {
    noRule: false,
    blocked: false,
    manualRequired: false,
    versionId: version.id,
    versionValidFrom: version.validFrom,
    ruleId: chosen.id,
    unusedRuleId: unused?.id ?? null,
    grossAgorot: gross.toString(),
    netAgorot: net.toString(),
    monthlyGrossAgorot: null,
    monthlyNetAgorot: null,
    lines,
  };
}

function grossFor(rule: SettingsRateRule, baseAgorot: bigint): bigint {
  if (rule.rateType === 'none' || rule.rateValue == null) {
    return 0n;
  }
  if (rule.rateType === 'per_million') {
    return perMillionGrossAgorot(baseAgorot, rule.rateValue);
  }
  if (rule.rateType === 'percent') {
    return percentGrossAgorot(baseAgorot, rule.rateValue, rule.capShekels);
  }
  return shekelsToAgorot(rule.rateValue);
}

function emptyQuote(blocked: boolean): SettingsQuote {
  return {
    noRule: false,
    blocked,
    manualRequired: false,
    versionId: null,
    versionValidFrom: null,
    ruleId: null,
    unusedRuleId: null,
    grossAgorot: null,
    netAgorot: null,
    monthlyGrossAgorot: null,
    monthlyNetAgorot: null,
    lines: [],
  };
}

export function waterfallLines(
  kind: 'scope' | 'trailing',
  grossShekels: string,
  hq: string,
  split: string,
  vat: string,
  trailingPartnerSplit = false,
): QuoteLine[] {
  const gross = shekelsToAgorot(grossShekels);
  const vatRate = parseDecimal(vat);
  if (kind === 'trailing') {
    const net = trailingPocketAgorot(gross, vatRate, parseDecimal(hq), trailingPartnerSplit ? parseDecimal(split) : null);
    return [
      { text: `${labels.grossInclVat}: ${formatAgorot(gross)} ₪` },
      { text: `${labels.afterHq} ${formatRatePercent(hq)}` },
      ...(trailingPartnerSplit ? [{ text: `${labels.afterSplit} ${formatRatePercent(split)}` }] : []),
      { text: `${labels.vatExtracted}: ${formatAgorot(net)} ₪` },
      { text: `${labels.agentNet}: ${formatAgorot(net)} ₪` },
    ];
  }
  const net = scopeNetAgorot(gross, parseDecimal(hq), parseDecimal(split), vatRate);
  return [
    { text: `${labels.grossInclVat}: ${formatAgorot(gross)} ₪` },
    { text: `${labels.afterHq} ${formatRatePercent(hq)}` },
    { text: `${labels.afterSplit} ${formatRatePercent(split)}` },
    { text: `${labels.vatExtracted}: ${formatAgorot(net)} ₪` },
    { text: `${labels.agentNet}: ${formatAgorot(net)} ₪` },
  ];
}
