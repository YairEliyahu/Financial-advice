import { elapsedMonths, productScopeForName, selectClawbackPercent } from '../clawback/clawback.rules.js';
import {
  agencyShareExplanation,
  clawbackExplanation,
  hebrewDate,
  legacyExplanation,
  myShareExplanation,
  ongoingExplanation,
  receivedExplanation,
  remainingExplanation,
  scopeExplanation,
  successFeeOpenExplanation,
  trailingAnnualExplanation,
  trailingMonthlyExplanation,
  trailingNetExplanation,
  type DealExplanations,
} from '../../../../shared/explanations.js';
import { annualPaymentOnceValue, labels, type DecisionKey } from '../../../../shared/labels.js';
import {
  afterHqAgorot,
  afterSplitAgorot,
  agencyShareAgorot,
  agorotToNumeric,
  formatAgorot,
  formatAgorotWords,
  formatComplementPlain,
  formatRatePlain,
  parseDecimal,
  scaleAgorot,
  advisorSharePocketAgorot,
  scopeNetAgorot,
  shekelsToAgorot,
  trailingPocketAgorot,
  roundDiv,
} from '../commission/money.js';
import {
  clawbackForDate,
  quoteSettings,
  type QuoteLine,
  type SettingsClawbackRule,
  type SettingsDecision,
  type SettingsQuote,
  type SettingsRateRule,
  type SettingsSplitRule,
  type SettingsVersion,
} from '../commission/settings.resolver.js';

export type ClawbackBase = 'gross_incl_vat' | 'agent_net';

export type DepositKind = 'monthly' | 'one_time' | 'both';

export interface DealDeposit {
  type: DepositKind;
  oneTimeAgorot: bigint | null;
  monthlyAgorot: bigint | null;
}

export interface StoredDeposit {
  type: DepositKind;
  oneTimeAgorot: string | null;
  monthlyAgorot: string | null;
}

export function storeDeposit(deposit: DealDeposit | null | undefined): StoredDeposit | null {
  if (!deposit) return null;
  return {
    type: deposit.type,
    oneTimeAgorot: deposit.oneTimeAgorot?.toString() ?? null,
    monthlyAgorot: deposit.monthlyAgorot?.toString() ?? null,
  };
}

export interface DealQuoteRequest {
  productId: string;
  productName: string;
  variantId: string | null;
  institutionId: string;
  institutionTypeId: string | null;
  dealDate: string;
  aumAgorot: bigint;
  separateBaseAgorot: bigint | null;
  manualGrossAgorot: bigint | null;
  countsAsRaise: boolean;
  dealKindId: string;
  commissionPolicy?: {
    paysScope: boolean;
    trailingPolicy: 'standard' | 'none' | 'insurer_only';
    manufacturerType: 'INVESTMENT_HOUSE' | 'INSURANCE' | null;
    note?: string | null;
    clawbackApplies?: boolean;
    inheritanceOrigin?: string | null;
  };
  deposit?: DealDeposit | null;
  monthlyVariantId?: string | null;
  /** Percent points, for example 4.25. Required for מוצר מובנה and must be at least 3. */
  issuanceFeePct?: string | number | null;
  versions: SettingsVersion[];
  rules: SettingsRateRule[];
  splits: SettingsSplitRule[];
  decisions: SettingsDecision[];
}

export interface DealFigures {
  scopeGrossAgorot: string | null;
  scopeNetAgorot: string | null;
  afterHqAgorot: string | null;
  afterSplitAgorot: string | null;
  agencyShareAgorot: string | null;
  trailingAnnualGrossAgorot: string | null;
  trailingAnnualNetAgorot: string | null;
  trailingMonthlyGrossAgorot: string | null;
  trailingMonthlyNetAgorot: string | null;
  ongoingAnnualGrossAgorot: string | null;
  ongoingAfterShareAgorot: string | null;
  ongoingPocketAgorot: string | null;
  pensionOneTime: boolean;
  ongoingExpectedPayment: string | null;
  trailingPartnerSplit?: boolean;
}

export interface DealQuote {
  ready: boolean;
  blocked: boolean;
  manualRequired: boolean;
  showSeparateBase: boolean;
  message: string | null;
  versionId: string | null;
  countsAsRaise: boolean;
  dealKindId: string;
  entersAum: boolean;
  calculationBase: 'aum' | 'annual_deposits' | 'premium' | 'deposit' | null;
  calculationBaseLabel: string | null;
  ruleIds: {
    scope: string | null;
    trailing: string | null;
    ongoing: string | null;
    successFee: string | null;
  };
  decisions: Array<{ key: DecisionKey; status: 'open' | 'decided'; value: string | null }>;
  lines: QuoteLine[];
  figures: DealFigures;
  explanations: DealExplanations;
  legacy: {
    grossScope: string;
    netScope: string;
    grossMonthly: string;
    netMonthly: string;
    annualGross: string;
    annualNet: string;
  };
  deposit: StoredDeposit | null;
  appointmentRule: string | null;
  inheritanceOrigin: string | null;
  clawbackApplies: boolean;
}

const SEPARATE = new Set(['annual_deposits', 'premium', 'deposit']);
const INSURER_TRAILING_PRODUCTS = new Set(['גמל והשתלמות', 'גמל', 'השתלמות', 'קופת גמל', 'קרן השתלמות', 'גמל להשקעה', 'חיסכון']);

function baseName(base: string | null | undefined): string | null {
  if (base === 'premium') return 'פרמיה';
  if (base === 'deposit') return labels.depositPercent;
  if (base === 'annual_deposits') return 'הפקדות שנתיות';
  return null;
}

function matchedRule(
  rules: SettingsRateRule[],
  versionId: string,
  productId: string,
  variantId: string | null,
  institutionId: string,
  institutionTypeId: string | null,
  kind: SettingsRateRule['kind'],
): SettingsRateRule | null {
  const inVersion = rules.filter(
    (rule) =>
      rule.versionId === versionId &&
      rule.productId === productId &&
      rule.kind === kind &&
      rule.variantId === variantId,
  );
  const company = inVersion.find((rule) => rule.institutionId === institutionId);
  if (company) return company;
  const typed = inVersion.find(
    (rule) => rule.institutionId == null && rule.institutionTypeId != null && rule.institutionTypeId === institutionTypeId,
  );
  if (typed) return typed;
  return inVersion.find((rule) => rule.institutionId == null && rule.institutionTypeId == null) ?? null;
}

function needsSeparate(rule: SettingsRateRule | null): boolean {
  return rule != null && rule.calculationBase != null && SEPARATE.has(rule.calculationBase);
}

function descriptive(lines: QuoteLine[]): QuoteLine[] {
  return lines.filter((line) => {
    const text = line.text;
    return (
      !text.startsWith(labels.grossInclVat) &&
      !text.startsWith(labels.afterHq) &&
      !text.startsWith(labels.afterSplit) &&
      !text.startsWith(labels.vatExtracted) &&
      !text.startsWith(labels.agentNet) &&
      !text.startsWith(labels.annualTrailing) &&
      !text.startsWith(labels.monthlyTrailing)
    );
  });
}

function moneyLine(label: string, agorot: bigint): QuoteLine {
  return { text: `${label}: ${formatAgorot(agorot)} ₪` };
}

function depositLines(deposit: DealDeposit | null | undefined): QuoteLine[] {
  if (!deposit) return [];
  const lines: QuoteLine[] = [];
  if (deposit.type !== 'monthly' && deposit.oneTimeAgorot != null) {
    lines.push({ text: `${labels.deposits.oneTime}: ${formatAgorot(deposit.oneTimeAgorot)} ₪` });
  }
  if (deposit.type !== 'one_time' && deposit.monthlyAgorot != null) {
    const annual = deposit.monthlyAgorot * 12n;
    lines.push({
      text: `${labels.deposits.monthly}: ${formatAgorot(deposit.monthlyAgorot)} ₪ לחודש, ${formatAgorot(annual)} ₪ בשנה`,
    });
  }
  return lines;
}

function skippedQuote(): SettingsQuote {
  return {
    noRule: true,
    blocked: false,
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

export function scopeWaterfallLines(gross: bigint, hqRate: string, splitRate: string, vatRate: string): QuoteLine[] {
  const hq = parseDecimal(hqRate);
  const split = parseDecimal(splitRate);
  const vat = parseDecimal(vatRate);
  const net = scopeNetAgorot(gross, hq, split, vat);
  return [
    moneyLine(labels.grossInclVat, gross),
    moneyLine(labels.afterHq, afterHqAgorot(gross, hq)),
    moneyLine(labels.afterSplit, afterSplitAgorot(gross, hq, split)),
    { text: `${labels.vatExtracted} = ${labels.agentNet}: ${formatAgorot(net)} ₪` },
  ];
}

export function trailingWaterfallLines(
  annualGross: bigint,
  vatRate: string,
  hqRate: string,
  splitRate?: string | null,
): QuoteLine[] {
  const split = splitRate ? parseDecimal(splitRate) : null;
  const net = trailingPocketAgorot(annualGross, parseDecimal(vatRate), parseDecimal(hqRate), split);
  return [
    moneyLine(labels.annualTrailing, annualGross),
    { text: `${labels.afterHq} ${formatRatePlain(hqRate)}` },
    ...(splitRate ? [{ text: `${labels.afterSplit} ${formatRatePlain(splitRate)}` }] : []),
    moneyLine(labels.vatExtracted, net),
    moneyLine(labels.agentNet, net),
  ];
}

function formatIso(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
}

export function annualPaymentDate(dealDate: string, month: number): string {
  const year = Number(dealDate.slice(0, 4));
  const dealMonth = Number(dealDate.slice(5, 7));
  const payYear = dealMonth <= month ? year : year + 1;
  return `${payYear}-${String(month).padStart(2, '0')}-01`;
}

function paymentMonth(decisions: SettingsDecision[], versionId: string): number | 'annual' | null {
  const decision = decisions.find(
    (item) => item.versionId === versionId && item.key === 'annual_payment_month' && item.status === 'decided',
  );
  if (!decision?.value) return null;
  if (decision.value === annualPaymentOnceValue) return 'annual';
  if (!/^\d{1,2}$/.test(decision.value)) return null;
  const month = Number(decision.value);
  if (month < 1 || month > 12) return null;
  return month;
}

function splitRateFor(versionId: string, productId: string, splits: SettingsSplitRule[]): string {
  const specific = splits.find((item) => item.versionId === versionId && item.productId === productId);
  return specific?.rate ?? splits.find((item) => item.versionId === versionId && item.productId == null)?.rate ?? '0.50';
}

function emptyFigures(): DealFigures {
  return {
    scopeGrossAgorot: null,
    scopeNetAgorot: null,
    afterHqAgorot: null,
    afterSplitAgorot: null,
    agencyShareAgorot: null,
    trailingAnnualGrossAgorot: null,
    trailingAnnualNetAgorot: null,
    trailingMonthlyGrossAgorot: null,
    trailingMonthlyNetAgorot: null,
    ongoingAnnualGrossAgorot: null,
    ongoingAfterShareAgorot: null,
    ongoingPocketAgorot: null,
    pensionOneTime: false,
    ongoingExpectedPayment: null,
    trailingPartnerSplit: false,
  };
}

function emptyExplanations(): DealExplanations {
  return {
    scope: null,
    trailingAnnual: null,
    trailingMonthly: null,
    trailingNet: null,
    agencyShare: null,
    myShare: null,
    received: null,
    remaining: null,
    ongoingAnnual: null,
  };
}

function words(value: string | null): string | null {
  return value == null ? null : formatAgorotWords(BigInt(value));
}

function explanationsFor(input: {
  figures: DealFigures;
  version: SettingsVersion;
  splitRate: string;
  successFeeOpen: boolean;
  monthConfigured: boolean;
}): DealExplanations {
  const versionDate = hebrewDate(input.version.validFrom);
  const hq = formatRatePlain(input.version.hqOverheadRate);
  const vat = formatRatePlain(input.version.vatRate);
  const split = formatRatePlain(input.splitRate);
  const gross = words(input.figures.scopeGrossAgorot);
  const afterHq = words(input.figures.afterHqAgorot);
  const afterSplit = words(input.figures.afterSplitAgorot);
  const net = words(input.figures.scopeNetAgorot);
  const agency = words(input.figures.agencyShareAgorot);
  const scope =
    gross && afterHq && afterSplit && net
      ? scopeExplanation({ gross, hq, afterHq, split, afterSplit, vat, net, versionDate })
      : null;
  const trailingGross = words(input.figures.trailingAnnualGrossAgorot);
  const trailingNet = words(input.figures.trailingAnnualNetAgorot);
  const trailingMonthly = words(input.figures.trailingMonthlyGrossAgorot);
  const trailingMonthlyNet = words(input.figures.trailingMonthlyNetAgorot);
  const trailingSplit = input.figures.trailingPartnerSplit ? split : null;
  const ongoing = words(input.figures.ongoingAnnualGrossAgorot);
  const due = gross ?? formatAgorotWords(0n);
  const received = formatAgorotWords(0n);
  const pensionHelp = input.figures.pensionOneTime ? labels.pensionOngoingHelp : null;
  return {
    scope: pensionHelp ?? (scope && input.successFeeOpen ? `${scope} ${successFeeOpenExplanation()}` : scope),
    trailingAnnual:
      trailingGross && trailingNet
        ? trailingAnnualExplanation({
            gross: trailingGross,
            hq,
            vat,
            net: trailingNet,
            versionDate,
            partnerSplit: trailingSplit,
          })
        : null,
    trailingMonthly: trailingGross && trailingMonthly ? trailingMonthlyExplanation({ annual: trailingGross, monthly: trailingMonthly }) : null,
    trailingNet:
      trailingMonthly && trailingMonthlyNet
        ? trailingNetExplanation({ gross: trailingMonthly, hq, vat, net: trailingMonthlyNet, partnerSplit: trailingSplit })
        : null,
    agencyShare: afterHq && agency ? agencyShareExplanation({ hq, afterHq, agencyPercent: formatComplementPlain(input.splitRate), agency, versionDate }) : null,
    myShare: pensionHelp ? null : scope ?? (net ? myShareExplanation({ net, hq, split, vat, versionDate }) : null),
    received: receivedExplanation(received),
    remaining: remainingExplanation({ due, received, remaining: due }),
    ongoingAnnual: pensionHelp
      ? null
      : ongoing
        ? ongoingExplanation({ amount: ongoing, monthConfigured: input.monthConfigured, versionDate })
        : null,
  };
}

function zeroLegacy() {
  return {
    grossScope: '0.00',
    netScope: '0.00',
    grossMonthly: '0.00',
    netMonthly: '0.00',
    annualGross: '0.00',
    annualNet: '0.00',
  };
}

export const STRUCTURED_PRODUCT_NAME = 'מוצר מובנה';
export const ISSUANCE_FEE_MESSAGE = 'עמלת הנפקה מינימלית למוצר מובנה היא 3%';

export function issuanceFeeProblem(value: string | number | null | undefined): string | null {
  if (value == null || String(value).trim() === '') return ISSUANCE_FEE_MESSAGE;
  const text = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return ISSUANCE_FEE_MESSAGE;
  const fee = parseDecimal(text);
  if (fee.num < 3n * fee.den) return ISSUANCE_FEE_MESSAGE;
  return null;
}

function partnershipGrossAgorot(baseAgorot: bigint, feePoints: string): bigint {
  const fee = parseDecimal(feePoints);
  return roundDiv(baseAgorot * fee.num, fee.den * 200n);
}

function structuredQuote(
  input: DealQuoteRequest,
  version: SettingsVersion,
  baseResult: (partial: Partial<DealQuote>) => DealQuote,
): DealQuote {
  const deposit = input.deposit ?? null;
  if (deposit && deposit.type !== 'one_time') {
    const message = 'מוצר מובנה הוא הפקדה חד-פעמית בלבד';
    return baseResult({
      blocked: true,
      ready: false,
      message,
      lines: [{ text: message }],
      deposit: storeDeposit(deposit),
    });
  }
  const problem = issuanceFeeProblem(input.issuanceFeePct);
  if (problem || input.issuanceFeePct == null) {
    return baseResult({
      blocked: true,
      ready: false,
      message: problem ?? ISSUANCE_FEE_MESSAGE,
      lines: [{ text: problem ?? ISSUANCE_FEE_MESSAGE }],
      deposit: storeDeposit(deposit),
    });
  }
  const fee = String(input.issuanceFeePct).trim();
  const base = deposit?.oneTimeAgorot ?? input.aumAgorot;
  const gross = partnershipGrossAgorot(base, fee);
  const split = splitRateFor(version.id, input.productId, input.splits);
  const hq = parseDecimal(version.hqOverheadRate);
  const splitDecimal = parseDecimal(split);
  const net = scopeNetAgorot(gross, hq, splitDecimal, parseDecimal(version.vatRate));
  const figures = emptyFigures();
  figures.scopeGrossAgorot = gross.toString();
  figures.scopeNetAgorot = net.toString();
  figures.afterHqAgorot = afterHqAgorot(gross, hq).toString();
  figures.afterSplitAgorot = afterSplitAgorot(gross, hq, splitDecimal).toString();
  figures.agencyShareAgorot = agencyShareAgorot(gross, hq, splitDecimal).toString();
  figures.trailingAnnualGrossAgorot = '0';
  figures.trailingAnnualNetAgorot = '0';
  figures.trailingMonthlyGrossAgorot = '0';
  figures.trailingMonthlyNetAgorot = '0';
  const lines: QuoteLine[] = [
    ...depositLines(deposit),
    { text: `עמלת הנפקה: ${fee}%` },
    { text: `חלק השותפות 50% מעמלת ההנפקה: ${formatAgorot(gross)} ₪` },
    ...scopeWaterfallLines(gross, version.hqOverheadRate, split, version.vatRate),
    { text: 'ניכוי מטה, חלק שותף ומע״מ כבר כלולים בנטו' },
    { text: 'שכר בסיס (נפרעים): 0 ₪' },
  ];
  return baseResult({
    ready: true,
    blocked: false,
    manualRequired: false,
    message: null,
    calculationBase: 'aum',
    lines,
    figures,
    legacy: {
      grossScope: agorotToNumeric(gross),
      netScope: agorotToNumeric(net),
      grossMonthly: '0.00',
      netMonthly: '0.00',
      annualGross: '0.00',
      annualNet: '0.00',
    },
    deposit: storeDeposit(deposit ?? { type: 'one_time', oneTimeAgorot: base, monthlyAgorot: null }),
    ruleIds: { scope: null, trailing: null, ongoing: null, successFee: null },
  });
}

export function buildDealQuote(input: DealQuoteRequest): DealQuote {
  const version = input.versions
    .filter((item) => item.validFrom <= input.dealDate && (item.validTo == null || item.validTo >= input.dealDate))
    .sort((left, right) => (left.validFrom < right.validFrom ? 1 : -1))[0];
  const baseResult = (partial: Partial<DealQuote>): DealQuote => {
    const merged: DealQuote = {
      ready: false,
      blocked: false,
      manualRequired: false,
      showSeparateBase: false,
      message: labels.noRule,
      versionId: version?.id ?? null,
      countsAsRaise: input.countsAsRaise,
      dealKindId: input.dealKindId,
      entersAum: input.productName !== 'סיכונים',
      calculationBase: null,
      calculationBaseLabel: null,
      ruleIds: { scope: null, trailing: null, ongoing: null, successFee: null },
      decisions: input.decisions
        .filter((item) => item.versionId === version?.id)
        .map((item) => ({ key: item.key, status: item.status, value: item.value })),
      lines: [],
      figures: emptyFigures(),
      explanations: emptyExplanations(),
      legacy: zeroLegacy(),
      deposit: storeDeposit(input.deposit),
      appointmentRule: null,
      inheritanceOrigin: input.commissionPolicy?.inheritanceOrigin ?? null,
      clawbackApplies: input.commissionPolicy?.clawbackApplies ?? true,
      ...partial,
    };
    merged.explanations = version
      ? explanationsFor({
          figures: merged.figures,
          version,
          splitRate: splitRateFor(version.id, input.productId, input.splits),
          successFeeOpen:
            merged.ruleIds.successFee != null &&
            merged.decisions.some((item) => item.key === 'success_fee_base' && item.status === 'open'),
          monthConfigured: paymentMonth(input.decisions, version.id) != null,
        })
      : emptyExplanations();
    // Pension under a kind that pays no scope has its own note; the generic appointment text about trailing is wrong.
    const note =
      input.productName === 'פנסיה' && input.commissionPolicy && !input.commissionPolicy.paysScope
        ? labels.pensionAppointmentNote
        : (input.commissionPolicy?.note ?? null);
    if (note) {
      if (!merged.lines.some((line) => line.text === note)) merged.lines.push({ text: note });
      merged.appointmentRule = note;
      merged.explanations = {
        ...merged.explanations,
        scope: merged.explanations.scope ?? note,
        trailingMonthly: merged.explanations.trailingMonthly ? `${note} ${merged.explanations.trailingMonthly}` : note,
        trailingAnnual: merged.explanations.trailingAnnual ?? note,
        trailingNet: merged.explanations.trailingNet ?? note,
      };
    }
    return merged;
  };
  if (!version) {
    return baseResult({ blocked: true, message: labels.noRule });
  }
  if (input.productName === STRUCTURED_PRODUCT_NAME) {
    return structuredQuote(input, version, baseResult);
  }

  const kinds = ['scope', 'trailing', 'ongoing_deposits', 'success_fee'] as const;
  const matched = Object.fromEntries(
    kinds.map((kind) => [
      kind,
      matchedRule(
        input.rules,
        version.id,
        input.productId,
        input.variantId,
        input.institutionId,
        input.institutionTypeId,
        kind,
      ),
    ]),
  ) as Record<(typeof kinds)[number], SettingsRateRule | null>;

  const policy = input.commissionPolicy ?? {
    paysScope: true,
    trailingPolicy: 'standard' as const,
    manufacturerType: null,
  };
  const trailingSuppressed =
    policy.trailingPolicy === 'none' ||
    (policy.trailingPolicy === 'insurer_only' &&
      (policy.manufacturerType !== 'INSURANCE' || !INSURER_TRAILING_PRODUCTS.has(input.productName)));
  // A kind that pays no scope pays no monthly/ongoing commission either, including pension contributions.
  const noScopeKind = !policy.paysScope;
  const noScopeNoteText = (): string | null => {
    if (!noScopeKind) return null;
    if (input.productName === 'פנסיה') return labels.pensionAppointmentNote;
    return policy.note ?? (policy.trailingPolicy === 'insurer_only' ? labels.agentAppointmentNote : null);
  };
  const applyCommissionPolicy = (): void => {
    if (!policy.paysScope) matched.scope = null;
    if (noScopeKind) matched.ongoing_deposits = null;
    // Pension never pays trailing; clear it before separate-base detection so appointments stay ready.
    if (trailingSuppressed || input.productName === 'פנסיה') matched.trailing = null;
  };
  applyCommissionPolicy();

  const deposit = input.deposit ?? null;
  if (deposit) {
    const monthlyVariantId = input.monthlyVariantId ?? null;
    const productLevel =
      input.variantId == null || (monthlyVariantId != null && input.variantId === monthlyVariantId);
    if (deposit.type === 'monthly') {
      matched.scope = null;
      matched.trailing = null;
    } else if (productLevel) {
      if (!matched.scope) {
        matched.scope = matchedRule(input.rules, version.id, input.productId, null, input.institutionId, input.institutionTypeId, 'scope');
      }
      if (!matched.trailing) {
        matched.trailing = matchedRule(
          input.rules,
          version.id,
          input.productId,
          null,
          input.institutionId,
          input.institutionTypeId,
          'trailing',
        );
      }
    }
    if (deposit.type === 'one_time') {
      matched.ongoing_deposits = null;
    } else if (!matched.ongoing_deposits && input.variantId == null && monthlyVariantId) {
      matched.ongoing_deposits = matchedRule(
        input.rules,
        version.id,
        input.productId,
        monthlyVariantId,
        input.institutionId,
        input.institutionTypeId,
        'ongoing_deposits',
      );
    }
    applyCommissionPolicy();
  }

  const separateRule = kinds.map((kind) => matched[kind]).find((rule) => needsSeparate(rule)) ?? null;
  const showSeparateBase = separateRule != null && deposit == null;
  const calculationBaseLabel = separateRule ? baseName(separateRule.calculationBase) : null;
  if (showSeparateBase && input.separateBaseAgorot == null) {
    return baseResult({
      showSeparateBase: true,
      manualRequired: matched.scope?.requiresManualAmount === true || input.productName === 'סיכונים',
      calculationBase: separateRule?.calculationBase ?? null,
      calculationBaseLabel,
      message: 'צריך להזין את בסיס החישוב',
      lines: [{ text: 'צריך להזין את בסיס החישוב' }],
    });
  }

  const quoteKind = (kind: (typeof kinds)[number], baseAgorot: bigint, variantId: string | null = input.variantId): SettingsQuote =>
    quoteSettings({
      productId: input.productId,
      variantId,
      institutionId: input.institutionId,
      institutionTypeId: input.institutionTypeId,
      kind,
      dealDate: input.dealDate,
      baseAgorot,
      versions: input.versions,
      rules: input.rules,
      splits: input.splits,
      decisions: input.decisions,
    });

  const lines: QuoteLine[] = depositLines(deposit);
  const figures = emptyFigures();
  const risks = input.productName === 'סיכונים';
  let scopeGross: bigint | null = null;
  let scopeNet: bigint | null = null;

  const scopeBase = deposit
    ? deposit.type === 'monthly'
      ? null
      : deposit.oneTimeAgorot
    : needsSeparate(matched.scope)
      ? input.separateBaseAgorot
      : input.aumAgorot;
  const scopeQuote =
    !policy.paysScope || scopeBase == null
      ? skippedQuote()
      : quoteKind('scope', scopeBase, matched.scope?.variantId ?? input.variantId);
  const manualRequired = scopeBase != null && (scopeQuote.manualRequired || (risks && scopeQuote.noRule));
  if (manualRequired && input.manualGrossAgorot == null) {
    return baseResult({
      blocked: true,
      manualRequired: true,
      showSeparateBase,
      calculationBase: separateRule?.calculationBase ?? matched.scope?.calculationBase ?? null,
      calculationBaseLabel,
      message: labels.manualRequired,
      lines: [...descriptive(scopeQuote.lines), { text: labels.manualRequired }],
      ruleIds: { scope: scopeQuote.ruleId, trailing: null, ongoing: null, successFee: null },
    });
  }

  const oneTimeScopeHeader = deposit?.type === 'both';
  if (input.manualGrossAgorot != null && (manualRequired || (risks && scopeQuote.noRule))) {
    scopeGross = input.manualGrossAgorot;
    const split = splitRateFor(version.id, input.productId, input.splits);
    const hq = parseDecimal(version.hqOverheadRate);
    const splitDecimal = parseDecimal(split);
    scopeNet = scopeNetAgorot(scopeGross, hq, splitDecimal, parseDecimal(version.vatRate));
    figures.scopeGrossAgorot = scopeGross.toString();
    figures.scopeNetAgorot = scopeNet.toString();
    figures.afterHqAgorot = afterHqAgorot(scopeGross, hq).toString();
    figures.afterSplitAgorot = afterSplitAgorot(scopeGross, hq, splitDecimal).toString();
    figures.agencyShareAgorot = agencyShareAgorot(scopeGross, hq, splitDecimal).toString();
    if (oneTimeScopeHeader) lines.push({ text: labels.deposits.scopeOneTime });
    lines.push({ text: labels.manualRequired }, ...scopeWaterfallLines(scopeGross, version.hqOverheadRate, split, version.vatRate));
  } else if (scopeQuote.grossAgorot != null && scopeQuote.netAgorot != null) {
    scopeGross = BigInt(scopeQuote.grossAgorot);
    const split = splitRateFor(version.id, input.productId, input.splits);
    const hq = parseDecimal(version.hqOverheadRate);
    const splitDecimal = parseDecimal(split);
    scopeNet = scopeNetAgorot(scopeGross, hq, splitDecimal, parseDecimal(version.vatRate));
    figures.scopeGrossAgorot = scopeGross.toString();
    figures.scopeNetAgorot = scopeNet.toString();
    figures.afterHqAgorot = afterHqAgorot(scopeGross, hq).toString();
    figures.afterSplitAgorot = afterSplitAgorot(scopeGross, hq, splitDecimal).toString();
    figures.agencyShareAgorot = agencyShareAgorot(scopeGross, hq, splitDecimal).toString();
    if (oneTimeScopeHeader) lines.push({ text: labels.deposits.scopeOneTime });
    lines.push(...descriptive(scopeQuote.lines), ...scopeWaterfallLines(scopeGross, version.hqOverheadRate, split, version.vatRate));
  }

  const ongoingBase = deposit
    ? deposit.type === 'one_time' || deposit.monthlyAgorot == null
      ? null
      : deposit.monthlyAgorot * 12n
    : needsSeparate(matched.ongoing_deposits)
      ? input.separateBaseAgorot
      : input.aumAgorot;
  const ongoingQuote =
    matched.ongoing_deposits && ongoingBase != null
      ? quoteKind('ongoing_deposits', ongoingBase, matched.ongoing_deposits.variantId)
      : null;
  const oneTimeScopeFound = scopeGross != null;
  let monthlyAsScope = false;
  if (ongoingQuote && !ongoingQuote.blocked && ongoingQuote.grossAgorot != null && ongoingBase != null) {
    const gross = BigInt(ongoingQuote.grossAgorot);
    const pensionContribution =
      input.productName === 'פנסיה' && matched.ongoing_deposits?.calculationBase === 'deposit';
    if (pensionContribution) {
      const splitText = splitRateFor(version.id, input.productId, input.splits);
      const split = parseDecimal(splitText);
      const afterShare = roundDiv(gross * split.num, split.den);
      const pocket = advisorSharePocketAgorot(gross, split, parseDecimal(version.vatRate));
      figures.ongoingAnnualGrossAgorot = null;
      figures.ongoingAfterShareAgorot = null;
      figures.ongoingPocketAgorot = null;
      figures.ongoingExpectedPayment = null;
      figures.pensionOneTime = true;
      scopeGross = gross;
      scopeNet = pocket;
      figures.scopeGrossAgorot = gross.toString();
      figures.scopeNetAgorot = pocket.toString();
      figures.afterSplitAgorot = afterShare.toString();
      lines.push(
        { text: labels.pensionOngoing },
        { text: labels.pensionOngoingHelp },
        ...descriptive(ongoingQuote.lines),
        moneyLine(labels.pensionAnnualBase, ongoingBase),
        moneyLine(labels.grossInclVat, gross),
        moneyLine(`${labels.afterSplit} ${formatRatePlain(splitText)}`, afterShare),
        moneyLine(labels.agentNet, pocket),
      );
    } else if (input.productName === 'פנסיה') {
      // Legacy pension ongoing (non-deposit base) stays a separate annual figure.
      figures.ongoingAnnualGrossAgorot = ongoingQuote.grossAgorot;
      lines.push({ text: labels.kind.ongoing_deposits }, ...descriptive(ongoingQuote.lines));
      lines.push(moneyLine(labels.kind.ongoing_deposits, gross));
      const month = paymentMonth(input.decisions, version.id);
      if (month == null) {
        figures.ongoingExpectedPayment = null;
        lines.push({ text: labels.annualPaymentUnconfigured });
      } else if (month === 'annual') {
        figures.ongoingExpectedPayment = null;
      } else {
        const date = annualPaymentDate(input.dealDate, month);
        figures.ongoingExpectedPayment = date;
        lines.push({ text: `${labels.expectedPayment}: ${formatIso(date)}` });
      }
    } else {
      // Non-pension monthly / ongoing deposit commission counts once as scope
      // (HQ → partner split → VAT), never as a separate ongoing line or trailing.
      monthlyAsScope = true;
      const splitText = splitRateFor(version.id, input.productId, input.splits);
      const hq = parseDecimal(version.hqOverheadRate);
      const splitDecimal = parseDecimal(splitText);
      const vat = parseDecimal(version.vatRate);
      const monthlyNet = scopeNetAgorot(gross, hq, splitDecimal, vat);
      const combinedGross = (scopeGross ?? 0n) + gross;
      const combinedNet = (scopeNet ?? 0n) + monthlyNet;
      scopeGross = combinedGross;
      scopeNet = combinedNet;
      figures.scopeGrossAgorot = combinedGross.toString();
      figures.scopeNetAgorot = combinedNet.toString();
      figures.afterHqAgorot = afterHqAgorot(combinedGross, hq).toString();
      figures.afterSplitAgorot = afterSplitAgorot(combinedGross, hq, splitDecimal).toString();
      figures.agencyShareAgorot = agencyShareAgorot(combinedGross, hq, splitDecimal).toString();
      figures.ongoingAnnualGrossAgorot = null;
      figures.ongoingAfterShareAgorot = null;
      figures.ongoingPocketAgorot = null;
      figures.ongoingExpectedPayment = null;
      const monthlyLines = descriptive(ongoingQuote.lines).filter(
        (line) => !line.text.includes(labels.decision.annual_payment_month) && !line.text.includes(labels.waiting),
      );
      lines.push({ text: labels.deposits.scopeMonthly }, ...monthlyLines);
      lines.push(...scopeWaterfallLines(gross, version.hqOverheadRate, splitText, version.vatRate));
      if (oneTimeScopeFound) {
        lines.push(moneyLine(labels.deposits.scopeNetTotal, combinedNet));
      }
    }
  }

  const trailingBase = deposit
    ? deposit.type === 'monthly'
      ? null
      : deposit.oneTimeAgorot
    : needsSeparate(matched.trailing)
      ? input.separateBaseAgorot
      : input.aumAgorot;
  const trailingQuote =
    matched.trailing && trailingBase != null
      ? quoteKind('trailing', trailingBase, matched.trailing.variantId)
      : null;
  if (trailingQuote && !trailingQuote.blocked && trailingQuote.grossAgorot != null) {
    const annual = BigInt(trailingQuote.grossAgorot);
    const monthly = roundDiv(annual, 12n);
    const vat = parseDecimal(version.vatRate);
    const hq = parseDecimal(version.hqOverheadRate);
    const trailingSplit = matched.trailing?.trailingPartnerSplit === true
      ? splitRateFor(version.id, input.productId, input.splits)
      : null;
    const splitDecimal = trailingSplit ? parseDecimal(trailingSplit) : null;
    figures.trailingPartnerSplit = trailingSplit != null;
    figures.trailingAnnualGrossAgorot = annual.toString();
    figures.trailingAnnualNetAgorot = trailingPocketAgorot(annual, vat, hq, splitDecimal).toString();
    figures.trailingMonthlyGrossAgorot = monthly.toString();
    figures.trailingMonthlyNetAgorot = trailingPocketAgorot(monthly, vat, hq, splitDecimal).toString();
    lines.push(
      { text: labels.kind.trailing },
      ...descriptive(trailingQuote.lines).filter((line) => !line.text.startsWith(labels.monthlyTrailing)),
      ...trailingWaterfallLines(annual, version.vatRate, version.hqOverheadRate, trailingSplit),
    );
  }

  const warnings: string[] = [];
  if (deposit && deposit.type !== 'monthly' && !noScopeKind && !oneTimeScopeFound && !manualRequired) {
    warnings.push(labels.deposits.noOneTimeRule);
  }
  if (
    deposit &&
    deposit.type !== 'one_time' &&
    !noScopeKind &&
    !monthlyAsScope &&
    !figures.pensionOneTime &&
    figures.ongoingAnnualGrossAgorot == null
  ) {
    warnings.push(labels.deposits.noMonthlyRule);
  }
  if (warnings.length > 0) {
    lines.push(...warnings.map((text) => ({ text })));
  }

  const successBase = deposit ? (deposit.oneTimeAgorot ?? input.aumAgorot) : input.aumAgorot;
  const successQuote = matched.success_fee ? quoteKind('success_fee', successBase, matched.success_fee.variantId) : null;
  if (successQuote?.blocked) {
    const reason =
      successQuote.lines.find((line) => line.text.includes(labels.waiting))?.text ??
      `${labels.decision.success_fee_base}: ${labels.waiting}`;
    lines.push({ text: labels.kind.success_fee }, ...successQuote.lines);
    return baseResult({
      blocked: true,
      ready: false,
      manualRequired,
      showSeparateBase,
      calculationBase: separateRule?.calculationBase ?? matched.scope?.calculationBase ?? 'aum',
      calculationBaseLabel,
      message: reason,
      lines,
      figures,
      ruleIds: {
        scope: scopeQuote.ruleId,
        trailing: trailingQuote?.ruleId ?? null,
        ongoing: ongoingQuote?.ruleId ?? null,
        successFee: successQuote.ruleId,
      },
    });
  }

  const hasMoney = scopeGross != null || figures.trailingAnnualGrossAgorot != null || figures.ongoingAnnualGrossAgorot != null;
  if (!hasMoney && !policy.paysScope) {
    const note = noScopeNoteText() ?? labels.agentAppointmentNote;
    figures.trailingAnnualGrossAgorot = '0';
    figures.trailingAnnualNetAgorot = '0';
    figures.trailingMonthlyGrossAgorot = '0';
    figures.trailingMonthlyNetAgorot = '0';
    lines.push({ text: note });
    return baseResult({
      ready: true,
      blocked: false,
      manualRequired: false,
      showSeparateBase,
      message: note,
      appointmentRule: note,
      lines,
      figures,
      ruleIds: {
        scope: null,
        trailing: null,
        ongoing: null,
        successFee: null,
      },
    });
  }
  if (!hasMoney && input.productName === 'מוצר מובנה') {
    return baseResult({
      ready: true,
      blocked: false,
      message: labels.rateUndefined,
      lines: [{ text: labels.rateUndefined }],
      figures,
    });
  }
  if (!hasMoney) {
    return baseResult({
      blocked: true,
      manualRequired,
      showSeparateBase,
      message: warnings[0] ?? (manualRequired ? labels.manualRequired : labels.noRule),
      lines: lines.length > 0 ? lines : [{ text: warnings[0] ?? labels.noRule }],
    });
  }

  // The generic note says trailing is paid at insurers only, so it fits only that policy; pension has its own note.
  const noScopeNote = noScopeNoteText();
  if (noScopeNote) lines.push({ text: noScopeNote });

  const legacy = {
    grossScope: agorotToNumeric(scopeGross ?? 0n),
    netScope: agorotToNumeric(scopeNet ?? 0n),
    grossMonthly: agorotToNumeric(figures.trailingMonthlyGrossAgorot ? BigInt(figures.trailingMonthlyGrossAgorot) : 0n),
    netMonthly: agorotToNumeric(figures.trailingMonthlyNetAgorot ? BigInt(figures.trailingMonthlyNetAgorot) : 0n),
    annualGross: agorotToNumeric(figures.trailingAnnualGrossAgorot ? BigInt(figures.trailingAnnualGrossAgorot) : 0n),
    annualNet: agorotToNumeric(figures.trailingAnnualNetAgorot ? BigInt(figures.trailingAnnualNetAgorot) : 0n),
  };

  return baseResult({
    ready: true,
    blocked: false,
    manualRequired,
    showSeparateBase,
    message: warnings.length > 0 ? warnings.join(' ') : noScopeNote,
    appointmentRule: noScopeNote,
    calculationBase: deposit
      ? deposit.type === 'monthly'
        ? 'annual_deposits'
        : 'aum'
      : (separateRule?.calculationBase ?? matched.scope?.calculationBase ?? 'aum'),
    calculationBaseLabel,
    lines,
    figures,
    legacy,
    ruleIds: {
      scope: scopeQuote.ruleId,
      trailing: trailingQuote?.ruleId ?? null,
      ongoing: ongoingQuote?.ruleId ?? null,
      successFee: successQuote?.ruleId ?? null,
    },
  });
}

export function addMonths(isoDate: string, months: number): string {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const day = Number(isoDate.slice(8, 10));
  const total = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const nextDay = Math.min(day, lastDay);
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`;
}

export function clawbackApplies(dealDate: string, leftOn: string, withinMonths: number): boolean {
  return leftOn < addMonths(dealDate, withinMonths);
}

export function clawbackBaseFrom(decisions: SettingsDecision[], versionId: string): ClawbackBase {
  const decision = decisions.find((item) => item.versionId === versionId && item.key === 'clawback_base');
  return decision?.value === 'agent_net' ? 'agent_net' : 'gross_incl_vat';
}

export function clawbackLineAmounts(input: {
  percent: string;
  scopeGrossAgorot: bigint;
  scopeNetAgorot: bigint;
  base: ClawbackBase;
}): { amountAgorot: bigint; netAgorot: bigint } {
  const rate = parseDecimal(input.percent);
  const grossPart = scaleAgorot(input.scopeGrossAgorot, rate);
  const netPart = scaleAgorot(input.scopeNetAgorot, rate);
  if (input.base === 'agent_net') {
    return { amountAgorot: -netPart, netAgorot: -netPart };
  }
  return { amountAgorot: -grossPart, netAgorot: -netPart };
}

export interface ClawbackPlan {
  applied: boolean;
  message: string;
  amountAgorot: bigint | null;
  netAgorot: bigint | null;
  rule: { versionId: string; withinMonths: number; percent: string; validFrom: string; base: ClawbackBase } | null;
}

export function planClientLeft(input: {
  dealDate: string;
  leftOn: string;
  versions: SettingsVersion[];
  clawbacks: SettingsClawbackRule[];
  decisions: SettingsDecision[];
  scopeGrossAgorot: bigint;
  scopeNetAgorot: bigint;
  alreadySettled: boolean;
  enabled?: boolean;
  productName?: string | null;
  institutionId?: string | null;
  transferIn?: boolean;
}): ClawbackPlan {
  if (input.alreadySettled) {
    return { applied: false, message: labels.noClawback, amountAgorot: null, netAgorot: null, rule: null };
  }
  const selected = clawbackForDate(input.versions, input.clawbacks, input.dealDate);
  if (!selected) {
    return { applied: false, message: labels.noClawback, amountAgorot: null, netAgorot: null, rule: null };
  }
  const versionRules = input.clawbacks.filter((item) => item.versionId === selected.versionId);
  const tiers = versionRules.map((item) => ({
    fromMonth: item.fromMonth ?? 0,
    toMonth: item.toMonth === undefined ? item.withinMonths : item.toMonth,
    percent: item.percent,
    productScope: item.productScope ?? null,
    institutionId: item.institutionId ?? null,
  }));
  const scoped = tiers.some((tier) => tier.productScope != null);
  const structured = input.productName === STRUCTURED_PRODUCT_NAME;
  const productScope = structured ? 'savings' : input.productName ? productScopeForName(input.productName) : null;
  const eligible = structured || (input.productName == null ? true : !scoped || productScope != null);
  const percent = selectClawbackPercent({
    enabled: input.enabled !== false,
    eligible,
    elapsedMonths: elapsedMonths(input.dealDate, input.leftOn),
    productScope,
    institutionId: input.institutionId ?? null,
    tiers,
  });
  const matched = tiers.find((tier) => tier.percent === percent && (productScope == null || tier.productScope === productScope || tier.productScope == null));
  const base = clawbackBaseFrom(input.decisions, selected.versionId);
  const rule = {
    versionId: selected.versionId,
    withinMonths: matched?.toMonth ?? selected.withinMonths,
    percent,
    validFrom: selected.validFrom,
    base,
  };
  if (percent === '0') {
    return { applied: false, message: labels.noClawback, amountAgorot: null, netAgorot: null, rule };
  }
  const amounts = clawbackLineAmounts({
    percent,
    scopeGrossAgorot: input.scopeGrossAgorot,
    scopeNetAgorot: input.scopeNetAgorot,
    base,
  });
  return {
    applied: true,
    message: labels.clawback,
    amountAgorot: amounts.amountAgorot,
    netAgorot: amounts.netAgorot,
    rule,
  };
}

export function remainingAgorot(scopeGrossAgorot: bigint, receivedAgorot: bigint): bigint {
  return scopeGrossAgorot - receivedAgorot;
}

export interface CalculationSnapshot {
  versionId: string | null;
  versionValidFrom: string | null;
  rates: { vatRate: string; hqOverheadRate: string; partnerSplitRate: string } | null;
  ruleIds: DealQuote['ruleIds'];
  decisions: DealQuote['decisions'];
  lines: QuoteLine[];
  countsAsRaise: boolean;
  amounts: DealFigures;
  explanations: DealExplanations;
  dealKindId: string;
  productId: string;
  variantId: string | null;
  deposit: StoredDeposit | null;
  /** Issuance fee percent points for מוצר מובנה. Partnership scope is half of this fee. */
  issuanceFeePct?: string | null;
  /** True when this deal adds money to a holding that already existed. */
  topUp?: boolean;
  appointmentRule?: string | null;
  inheritanceOrigin?: string | null;
  clawbackApplies?: boolean;
}

export function intakeQuoteDate(dealDate: string): string {
  return dealDate;
}

export function snapshotFrom(
  quote: DealQuote,
  productId: string,
  variantId: string | null,
  versionValidFrom: string | null,
  rates: CalculationSnapshot['rates'],
): CalculationSnapshot {
  return {
    versionId: quote.versionId,
    versionValidFrom,
    rates,
    ruleIds: quote.ruleIds,
    decisions: quote.decisions,
    lines: quote.lines,
    countsAsRaise: quote.countsAsRaise,
    amounts: quote.figures,
    explanations: quote.explanations,
    dealKindId: quote.dealKindId,
    productId,
    variantId,
    deposit: quote.deposit,
    appointmentRule: quote.appointmentRule,
    inheritanceOrigin: quote.inheritanceOrigin,
    clawbackApplies: quote.clawbackApplies,
  };
}

export function explainStoredClawback(input: {
  amountAgorot: bigint;
  netAgorot: bigint;
  withinMonths: number;
  percent: string;
  validFrom: string;
  base: ClawbackBase;
  baseOpen: boolean;
}): string {
  return clawbackExplanation({
    amount: formatAgorotWords(input.amountAgorot),
    net: formatAgorotWords(input.netAgorot),
    percent: formatRatePlain(input.percent),
    withinMonths: input.withinMonths,
    baseLabel: input.base === 'agent_net' ? labels.clawbackBase.agent_net : labels.clawbackBase.gross_incl_vat,
    baseOpen: input.baseOpen,
    versionDate: hebrewDate(input.validFrom),
  });
}

export function explainBalance(dueAgorot: bigint, receivedAgorot: bigint): { received: string; remaining: string } {
  const due = formatAgorotWords(dueAgorot);
  const received = formatAgorotWords(receivedAgorot);
  const remaining = formatAgorotWords(dueAgorot - receivedAgorot);
  return {
    received: receivedExplanation(received),
    remaining: remainingExplanation({ due, received, remaining }),
  };
}

export { legacyExplanation };

function storedShekels(value: string): string {
  return `${formatAgorot(shekelsToAgorot(value))} ₪`;
}

export function legacyBreakdown(input: {
  grossScope: string | null;
  netScope: string | null;
  monthly: string | null;
}): QuoteLine[] {
  const lines: QuoteLine[] = [];
  if (input.grossScope != null) lines.push({ text: `${labels.grossInclVat}: ${storedShekels(input.grossScope)}` });
  if (input.netScope != null) lines.push({ text: `${labels.agentNet}: ${storedShekels(input.netScope)}` });
  if (input.monthly != null) lines.push({ text: `${labels.monthlyTrailing}: ${storedShekels(input.monthly)}` });
  return lines;
}
