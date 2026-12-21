'use client';

import { labels } from '../../shared/labels';
import { HelpTip } from './HelpTip';

export type DepositChoice = 'monthly' | 'one_time' | 'both';

export function DepositKindFields({
  kind,
  onKind,
  oneTime,
  monthly,
  onOneTime,
  onMonthly,
  oneTimeId,
  monthlyId,
  allowBoth = true,
  required = false,
  locked = false,
}: {
  kind: DepositChoice;
  onKind: (kind: DepositChoice) => void;
  oneTime: string;
  monthly: string;
  onOneTime: (value: string) => void;
  onMonthly: (value: string) => void;
  oneTimeId: string;
  monthlyId: string;
  allowBoth?: boolean;
  required?: boolean;
  locked?: boolean;
}) {
  const choices: Array<{ id: DepositChoice; label: string }> = [
    { id: 'monthly', label: labels.deposits.choiceMonthly },
    { id: 'one_time', label: labels.deposits.choiceOneTime },
    ...(allowBoth ? [{ id: 'both' as const, label: labels.deposits.choiceBoth }] : []),
  ];
  const labelId = `${oneTimeId}-kind-label`;
  return (
    <div className="deposit-kind">
      <div className="deposit-kind-head">
        <span id={labelId}>{labels.deposits.choiceLabel}</span>
        <HelpTip text={labels.deposits.choiceHelp} />
      </div>
      <div className="segmented seg" role="group" aria-labelledby={labelId}>
        {choices.map((choice) => (
          <button
            key={choice.id}
            type="button"
            className={kind === choice.id ? 'active' : undefined}
            aria-pressed={kind === choice.id}
            disabled={locked && choice.id !== kind}
            onClick={() => {
              if (!locked) onKind(choice.id);
            }}
          >
            {choice.label}
          </button>
        ))}
      </div>
      {kind !== 'monthly' ? (
        <div>
          <label htmlFor={oneTimeId}>
            {labels.deposits.oneTime} <HelpTip text={labels.deposits.oneTimeHelp} />
          </label>
          <p className="muted">{labels.deposits.oneTimeHint}</p>
          <input id={oneTimeId} inputMode="decimal" required={required} value={oneTime} onChange={(event) => onOneTime(event.target.value)} />
        </div>
      ) : null}
      {kind !== 'one_time' ? (
        <div>
          <label htmlFor={monthlyId}>
            {labels.deposits.monthly} <HelpTip text={labels.deposits.monthlyHelp} />
          </label>
          <input id={monthlyId} inputMode="decimal" required={required} value={monthly} onChange={(event) => onMonthly(event.target.value)} />
        </div>
      ) : null}
    </div>
  );
}
