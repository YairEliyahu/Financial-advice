import { isAppointmentKind, PENSION_APPOINTMENT_NOTE } from '../../shared/appointment';
import { labels } from '../../shared/labels';

export interface AmountRow {
  key: string;
  label: string;
  value: string;
  explanation?: string | null;
  note?: string | null;
}

export interface DealAmountSource {
  productLabel?: string | null;
  dealKindLabel?: string | null;
  message?: string | null;
  breakdown?: Array<{ text: string }>;
  scopeLabel: string | null;
  trailingLabel: string | null;
  trailingNetLabel: string | null;
  trailingAnnualLabel: string | null;
  ongoingAnnualLabel: string | null;
  agencyShareLabel: string | null;
  myShareLabel: string | null;
  receivedLabel: string | null;
  remainingLabel: string | null;
  receivedAgorot?: string | number | null;
  explanations: {
    scope: string | null;
    trailingAnnual: string | null;
    trailingMonthly: string | null;
    trailingNet: string | null;
    agencyShare: string | null;
    myShare: string | null;
    received: string | null;
    remaining: string | null;
    ongoingAnnual: string | null;
  };
}

const ZERO_NET = '₪0.00';

export function receivedIsPositive(source: Pick<DealAmountSource, 'receivedAgorot' | 'receivedLabel'>): boolean {
  if (source.receivedAgorot != null && source.receivedAgorot !== '') {
    return Number(source.receivedAgorot) > 0;
  }
  const digits = (source.receivedLabel ?? '').replace(/[^\d.]/g, '');
  return digits !== '' && Number(digits) > 0;
}

export function isPensionAppointmentDeal(source: Pick<DealAmountSource, 'productLabel' | 'dealKindLabel' | 'message' | 'breakdown'>): boolean {
  if (source.message === labels.pensionAppointmentNote || source.message === PENSION_APPOINTMENT_NOTE) return true;
  if (source.breakdown?.some((line) => line.text === labels.pensionAppointmentNote || line.text === PENSION_APPOINTMENT_NOTE)) {
    return true;
  }
  return source.productLabel === 'פנסיה' && isAppointmentKind(source.dealKindLabel);
}

function shown(value: string | null | undefined): string {
  return value ?? '—';
}

function pensionZero(note: string): Pick<AmountRow, 'value' | 'note'> {
  return { value: ZERO_NET, note };
}

export function visibleDealAmounts(source: DealAmountSource): AmountRow[] {
  const pension = isPensionAppointmentDeal(source);
  const scopeHelp = source.explanations.scope ?? source.explanations.myShare;
  const trailingHelp = source.explanations.trailingNet ?? labels.trailingVatOnly;
  const trailingMissing = !pension && source.trailingNetLabel == null;
  const rows: AmountRow[] = [
    {
      key: 'scope-net',
      label: labels.clientCard.scopeNet,
      explanation: scopeHelp,
      ...(pension ? pensionZero(labels.pensionAppointmentNote) : { value: shown(source.myShareLabel) }),
    },
    {
      key: 'trailing-net',
      label: labels.clientCard.trailingNet,
      explanation: trailingMissing ? labels.baseSalary.missing : trailingHelp,
      ...(pension
        ? pensionZero(labels.pensionAppointmentNote)
        : trailingMissing
          ? { value: '—', note: labels.baseSalary.missing }
          : { value: shown(source.trailingNetLabel) }),
    },
  ];
  if (receivedIsPositive(source)) {
    rows.push(
      {
        key: 'received',
        label: labels.clientCard.received,
        value: shown(source.receivedLabel),
        explanation: source.explanations.received,
      },
      {
        key: 'remaining',
        label: labels.clientCard.remaining,
        value: shown(source.remainingLabel),
        explanation: remainingHelp(source.explanations.remaining),
      },
    );
  }
  return rows;
}

export function detailDealAmounts(source: DealAmountSource): AmountRow[] {
  const scopeLabel =
    source.explanations.scope === labels.pensionOngoingHelp ? labels.pensionOngoing : labels.dealCard.scopeGross;
  const ongoingLabel =
    source.explanations.ongoingAnnual === labels.pensionOngoingHelp ? labels.pensionOngoing : labels.kind.ongoing_deposits;
  const rows: AmountRow[] = [
    { key: 'scope-gross', label: scopeLabel, value: shown(source.scopeLabel), explanation: source.explanations.scope },
    {
      key: 'trailing-gross',
      label: labels.forecast.trailingGross,
      value: shown(source.trailingLabel),
      explanation: source.explanations.trailingMonthly ?? labels.trailingHelp,
    },
    {
      key: 'trailing-net-detail',
      label: labels.forecast.trailingNet,
      value: shown(source.trailingNetLabel),
      explanation: source.explanations.trailingNet ?? labels.trailingVatOnly,
    },
    {
      key: 'trailing-annual',
      label: labels.annualTrailing,
      value: shown(source.trailingAnnualLabel),
      explanation: source.explanations.trailingAnnual,
    },
  ];
  if (source.ongoingAnnualLabel) {
    rows.push({
      key: 'ongoing',
      label: ongoingLabel,
      value: source.ongoingAnnualLabel,
      explanation: source.explanations.ongoingAnnual,
    });
  }
  rows.push(
    {
      key: 'agency',
      label: labels.agencyShare,
      value: shown(source.agencyShareLabel),
      explanation: source.explanations.agencyShare,
    },
    {
      key: 'my-share',
      label: labels.myShare,
      value: shown(source.myShareLabel),
      explanation: source.explanations.myShare,
    },
  );
  return rows;
}

export function remainingHelp(existing: string | null | undefined): string {
  const extra = existing?.trim();
  if (!extra) return labels.dealCard.remainingGrossHelp;
  if (extra.includes(labels.dealCard.remainingGrossHelp)) return extra;
  return `${labels.dealCard.remainingGrossHelp} ${extra}`;
}

export function previewAmountSource(preview: DealAmountSource): DealAmountSource {
  return preview;
}
