export interface SessionUser {
  userId: string;
  phone: string;
  today: string;
}

export interface Client {
  id: string;
  fullName: string;
  idNumberMasked: string;
  birthDate: string | null;
  age: number | null;
  isBasePortfolio: boolean;
  status: string;
  statusLabel: string;
  phone: string | null;
  email: string | null;
  joinedOn: string | null;
  sourceId: string | null;
  sourceLabel: string | null;
  statusId: string | null;
  notes: string | null;
  lastContactOn: string | null;
  nextContactOn: string | null;
  latestActivityOn: string | null;
  nextActionText: string | null;
  nextActionDate: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  staleQuarter?: boolean;
}

export interface ClientDetail extends Client {
  dealCount: number;
  importLineCount: number;
}

export interface AssetBalance {
  id: string;
  asOf: string;
  balanceAgorot: number | null;
  balanceLabel: string | null;
  monthlyDepositAgorot: number | null;
  monthlyDepositLabel: string | null;
  oneTimeDepositAgorot: number | null;
  oneTimeDepositLabel: string | null;
  managementFeeRate: string | null;
  managementFeeLabel: string | null;
}

export interface ClientAsset {
  id: string;
  productId: string;
  productName: string;
  amountOptional: boolean;
  variantId: string | null;
  variantName: string | null;
  institutionId: string;
  institutionName: string;
  manufacturerType?: string | null;
  institutionTypeName?: string | null;
  trackName: string | null;
  investmentTrackId: string | null;
  investmentTrackName: string | null;
  policyNumber: string | null;
  depositKind: 'new_money' | 'transfer' | 'standing_new_money' | 'standing_transfer' | null;
  powerOfAttorney: boolean;
  dealKindId?: string | null;
  dealKindName?: string | null;
  inheritanceOrigin?: string | null;
  hasDeal: boolean;
  managedByMe: boolean;
  outsideSystem?: boolean;
  managedLabel: string;
  status: 'active' | 'transferred' | 'closed';
  statusLabel: string;
  openedOn: string;
  closedOn: string | null;
  current: AssetBalance | null;
  history: AssetBalance[];
}

export interface ClientAssetList {
  assets: ClientAsset[];
  totals: {
    managedAgorot: number;
    managedLabel: string;
    managedExplanation: string;
    externalAgorot: number;
    externalLabel: string;
    externalExplanation: string;
    outsideAgorot: number;
    outsideLabel: string;
    outsideExplanation: string;
  };
}

export interface ClientCommissionDeal {
  dealId: string;
  status: 'ABSORBED' | 'SUBMITTED';
  statusLabel: string;
  dealDate: string;
  absorbedOn: string | null;
  productName: string | null;
  institutionName: string;
  scopeGrossAgorot: number | null;
  scopeNetAgorot: number | null;
  scopeGrossLabel: string | null;
  scopeNetLabel: string | null;
  hqRateLabel: string | null;
  splitRateLabel: string | null;
  vatRateLabel: string | null;
  scopeExplanation: string | null;
  receivedAgorot: number;
  remainingAgorot: number;
  receivedLabel: string;
  remainingLabel: string;
  oneTimeDepositLabel: string | null;
  monthlyDepositLabel: string | null;
}

export interface ClientCommissionRow {
  key: string;
  assetId: string | null;
  productName: string;
  institutionName: string;
  balanceAgorot: number | null;
  balanceLabel: string | null;
  scopeNetAgorot: number | null;
  scopeNetLabel: string | null;
  scopeKind: 'amount' | 'dash' | 'zero';
  scopeNote: string | null;
  scopeHelp: string | null;
  trailingNetAgorot: number | null;
  trailingNetLabel: string | null;
  trailingKind: 'amount' | 'dash' | 'zero';
  trailingNote: string | null;
  trailingHelp: string | null;
  trailingGrossAgorot: number | null;
  trailingGrossLabel: string | null;
  trailingAnnualRateLabel: string | null;
  hqRateLabel: string | null;
  splitRateLabel: string | null;
  vatRateLabel: string | null;
  managementFeeLabel: string | null;
  oneTimeDepositLabel: string | null;
  monthlyDepositLabel: string | null;
  openedOn: string | null;
  closedOn: string | null;
  statusLabel: string | null;
  history: Array<{ asOf: string; balanceLabel: string | null }>;
  absorbedDeals: ClientCommissionDeal[];
  pendingDeals: ClientCommissionDeal[];
  unlinked: boolean;
}

export interface ClientCommissionSummary {
  rows: ClientCommissionRow[];
  totals: {
    scopeNetAgorot: number;
    scopeNetLabel: string;
    trailingNetAgorot: number;
    trailingNetLabel: string;
    scopeExplanation: string;
    trailingExplanation: string;
  };
  monthStart: string;
  monthEnd: string;
}

export interface ClientImportSummary {
  totalRows: number;
  uniqueClients: number;
  merged: number;
  skipped: number;
  needsReview: number;
  created: number;
  reused: number;
  alreadyImported: boolean;
}

export interface Manufacturer {
  id: string;
  nameHe: string;
  manufacturerType: 'INVESTMENT_HOUSE' | 'INSURANCE';
  manufacturerTypeLabel: string;
}

export interface ProductOption {
  productType: string;
  label: string;
}

export interface BreakdownLine {
  text: string;
}

export interface CommissionLine {
  id: string;
  kind: 'scope' | 'trailing' | 'clawback';
  kindLabel: string;
  amountLabel: string | null;
  netLabel: string | null;
  sourceLineId: string | null;
  leftOn: string | null;
  explanation: string | null;
}

export interface AmountExplanations {
  scope: string | null;
  trailingAnnual: string | null;
  trailingMonthly: string | null;
  trailingNet: string | null;
  agencyShare: string | null;
  myShare: string | null;
  received: string | null;
  remaining: string | null;
  ongoingAnnual: string | null;
}

export interface Preview {
  ready: boolean;
  message: string | null;
  showSeparateBase: boolean;
  showManualAmount: boolean;
  calculationBaseLabel: string | null;
  entersAum: boolean;
  grossScope: number | null;
  netScope: number | null;
  grossMonthlyOngoing: number | null;
  netMonthlyOngoing: number | null;
  annualPaceGross: number | null;
  annualPaceNet: number | null;
  breakdown: BreakdownLine[];
  countsAsRaise: boolean;
  raiseLabel: string;
  scopeLabel: string | null;
  trailingLabel: string | null;
  trailingNetLabel: string | null;
  agencyShareLabel: string | null;
  myShareLabel: string | null;
  receivedLabel: string | null;
  remainingLabel: string | null;
  trailingAnnualLabel: string | null;
  ongoingAnnualLabel: string | null;
  explanations: AmountExplanations;
}

export interface Deal {
  id: string;
  clientId: string;
  clientName: string;
  isBasePortfolio: boolean;
  manufacturerId: string;
  manufacturerName: string;
  productType: string;
  productLabel: string;
  dealDate: string;
  absorbedOn: string | null;
  expectedAmount: number;
  actualAmount: number | null;
  showSeparateBase: boolean;
  requiresManualAmount: boolean;
  expectedGrossScope: number | null;
  expectedNetScope: number | null;
  expectedGrossMonthlyOngoing: number | null;
  expectedNetMonthlyOngoing: number | null;
  recognizedGrossScope: number | null;
  recognizedNetScope: number | null;
  recognizedGrossMonthlyOngoing: number | null;
  recognizedAnnualPaceNet: number | null;
  calculationBaseAmount: number | null;
  manualAmount: number | null;
  calculationBase: string | null;
  calculationBaseLabel: string | null;
  dealStatus: 'SUBMITTED' | 'ABSORBED' | 'CHURNED';
  dealStatusLabel: string;
  reconciliationStatus: 'PENDING_INTAKE' | 'PENDING_REVIEW' | 'MATCHED' | 'DISCREPANCY';
  reconciliationStatusLabel: string;
  note: string | null;
  entersAum: boolean;
  productId: string | null;
  variantId: string | null;
  variantLabel: string | null;
  dealKindId: string | null;
  dealKindLabel: string | null;
  inheritanceOrigin: string | null;
  countsAsRaise: boolean | null;
  raiseLabel: string | null;
  legacy: boolean;
  breakdown: BreakdownLine[];
  scopeLabel: string | null;
  trailingLabel: string | null;
  trailingNetLabel: string | null;
  trailingAnnualLabel: string | null;
  ongoingAnnualLabel: string | null;
  agencyShareLabel: string | null;
  myShareLabel: string | null;
  receivedLabel: string | null;
  remainingLabel: string | null;
  receivedAgorot: string;
  remainingAgorot: string;
  explanations: AmountExplanations;
  depositType: 'monthly' | 'one_time' | 'both' | null;
  depositTypeLabel: string | null;
  oneTimeAmount: number | null;
  monthlyDeposit: number | null;
  lines: CommissionLine[];
}

export interface TargetPeriod {
  target: number;
  actual: number;
  dealCount: number;
  averageGrossScope: number;
  completionPercent: number;
  barPercent: number;
  targetDefined: boolean;
}

export type DashboardRange = 'month' | 'previous' | 'quarter' | 'year' | 'ytd' | 'custom';

export interface BoardDelta {
  direction: 'up' | 'down' | 'flat';
  percent: number | null;
  tone: 'good' | 'bad' | 'flat';
}

export interface BoardKpi {
  id: string;
  label: string;
  tier: 'primary' | 'secondary';
  unit: 'money' | 'count';
  href: string;
  explanation: string;
  missing: boolean;
  value: number;
  delta: BoardDelta;
  note: string | null;
  expected: { missing: boolean; value: number; explanation: string } | null;
  subLabel: string | null;
  subValue: number | null;
  split: { absorbed: number; pending: number } | null;
  breakdown: {
    absorbed: TrailingBreakdownLine[];
    pending: TrailingBreakdownLine[];
  } | null;
}

export interface TrailingBreakdownLine {
  id: string;
  clientName: string;
  productName: string | null;
  bucket: 'absorbed' | 'pending';
  onDate: string;
  amount: number;
  formula: string | null;
}

export interface MonthlyTrailingBreakdownLine {
  productNameHe: string;
  holdingsCount: number;
  balanceAgorot: number;
  monthlyTrailingAgorot: number;
  effectiveMonthlyPct: number;
}

export interface BoardSlice {
  id: string;
  name: string;
  amount: number;
  percent: number;
}

export interface DashboardBoard {
  updatedAt: string | null;
  quietDays: number;
  kpis: BoardKpi[];
  recruitment: {
    href: string;
    label: string;
    actual: number;
    target: number;
    remaining: number | null;
    percent: number;
    defined: boolean;
    explanation: string;
    note: string;
    groups: Array<{
      id: string;
      name: string;
      measure: 'raise' | 'standing_order';
      actual: number;
      target: number;
      remaining: number | null;
      percent: number;
      defined: boolean;
    }>;
  };
  salesFollowUps: {
    href: string;
    count: number;
    openCount: number;
    lostCount: number;
    potential: number;
    explanation: string;
  };
  revenue: {
    href: string;
    month: string;
    actual: number;
    target: number;
    remaining: number | null;
    percent: number;
    defined: boolean;
    explanation: string;
  };
  pipeline: {
    href: string;
    openCount: number;
    potential: number;
    explanation: string;
    statuses: Array<{ key: string; label: string; count: number; href: string }>;
    waiting: { count: number; href: string; explanation: string };
    closing: { count: number; amount: number; href: string; label: string; explanation: string };
  };
  activity: {
    meetings: Array<{ id: string; title: string; clientName: string; href: string }>;
    tasks: Array<{ id: string; title: string; clientName: string; href: string }>;
    followUps: Array<{ id: string; title: string; clientName: string; href: string }>;
    overdueCount: number;
    overdueHref: string;
    quiet: Array<{ id: string; name: string; href: string; lastContact: string | null }>;
    quietDays: number;
    explanation: string;
  };
  charts: {
    aum: Array<{ date: string; value: number }>;
    income: Array<{ month: string; trailing: number; scope: number }>;
    gathering: Array<{ month: string; raises: number; redemptions: number }>;
    byProduct: BoardSlice[];
    byInstitution: BoardSlice[];
    byTrack: BoardSlice[];
  };
  tracks: Array<{ id: string; name: string }>;
}

export interface DashboardCard {
  id: 'baseSalary' | 'aum' | 'clients' | 'raisesMonth' | 'raisesYear' | 'netRaise' | 'scopeIncome' | 'annualForecast' | 'tasksToday' | 'monthlyTargets';
  label: string;
  value: number;
  unit: 'money' | 'count';
  href: string;
  explanation: string;
  note: string | null;
  offsetLabel?: string | null;
  offsetValue?: number | null;
  offsetExplanation?: string | null;
  annualValue?: number | null;
  deltaValue?: number | null;
  missingRuleCount?: number;
}

export interface Dashboard {
  month: string;
  monthLabel: string;
  year: number;
  range: DashboardRange;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  advisorName: string;
  clientCount: number;
  todayTaskCount: number;
  cards: DashboardCard[];
  board: DashboardBoard;
  trailingBreakdown: MonthlyTrailingBreakdownLine[];
  trailingBreakdownExcludedCount?: number;
  discrepancies: Array<{
    id: string;
    clientName: string;
    manufacturerName: string;
    productLabel: string;
    note: string | null;
    actualAmount: number | null;
    dealDate: string;
  }>;
  activity: Array<{
    id: string;
    dealId: string;
    kind: 'SUBMITTED' | 'ABSORBED' | 'MATCHED' | 'DISCREPANCY';
    date: string;
    clientName: string;
    manufacturerName: string;
    productLabel: string;
    amount: number | null;
  }>;
  aum: { total: number; base: number; partnership: number };
  monthRewards: {
    scopeNet: number;
    ongoingMonthlyNet: number;
    annualPaceNet: number;
    totalNet: number;
  };
  rewards: {
    scopeNet: number;
    ongoingMonthlyNet: number;
    annualPaceNet: number;
    totalNet: number;
  };
  targets: { month: TargetPeriod; year: TargetPeriod };
  goal: TargetPeriod & { label: string; hint: string | null };
  funnel: { submitted: number; absorbed: number; matched: number; discrepancy: number };
  trend: Array<{ date: string; registered: number; absorbed: number; scopeNet: number }>;
  manufacturers: Array<{ id: string; name: string; amount: number; percent: number }>;
  explanations: {
    aum: string;
    scopeNet: string;
    ongoingMonthly: string;
    totalNet: string;
    goal: string;
    averageGross: string;
  };
  recentDeals: Array<{
    id: string;
    clientName: string;
    manufacturerId: string;
    manufacturerName: string;
    productLabel: string;
    dealDate: string;
    amount: number;
    dealStatus: Deal['dealStatus'];
    reconciliationStatus: Deal['reconciliationStatus'];
  }>;
}

export interface AgreementRule {
  id: string;
  productLabel: string;
  manufacturerTypeLabel: string;
  manufacturerName: string | null;
  summary: string;
  requiresManualAmount: boolean;
}

export interface Agreement {
  version: {
    id: string;
    validFrom: string;
    validTo: string | null;
    vatRate: number;
    hqOverheadRate: number;
    partnerSplitRate: number;
    meetingQuota: number;
    meetingCost: number;
    vehicleCredit: number;
  };
  targets: { monthlyRecruitmentTarget: number; annualRecruitmentTarget: number };
  rules: AgreementRule[];
}
