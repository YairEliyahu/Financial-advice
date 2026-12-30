'use client';

import {
  APPOINTMENT_HELP,
  APPOINTMENT_KIND,
  FOUR_SEASONS_KIND,
  INHERITANCE_APPOINTMENT,
  INHERITANCE_TRANSFER,
  TRANSFER_HELP,
  orderedDealKinds,
} from '../../shared/appointment';
import { labels } from '../../shared/labels';
import { HelpTip } from './HelpTip';

export interface DealKindChoice {
  id: string;
  nameHe: string;
}

export function DealKindFields({
  kinds,
  dealKindId,
  inheritanceOrigin,
  onDealKindId,
  onInheritanceOrigin,
  kindId,
  originName,
  requiredKind = true,
  productNameHe = null,
}: {
  kinds: DealKindChoice[];
  dealKindId: string;
  inheritanceOrigin: string;
  /** Must also clear the inheritance origin: a second callback here would run on stale parent state. */
  onDealKindId: (id: string) => void;
  onInheritanceOrigin: (origin: string) => void;
  kindId: string;
  originName: string;
  requiredKind?: boolean;
  /** When the product is pension, the appointment note must not mention trailing. */
  productNameHe?: string | null;
}) {
  const visible = orderedDealKinds(kinds);
  const selected = visible.find((kind) => kind.id === dealKindId);
  const fourSeasons = selected?.nameHe === FOUR_SEASONS_KIND;
  const pensionAppointment = productNameHe === 'פנסיה';
  const appointmentNote = pensionAppointment ? labels.pensionAppointmentNote : labels.agentAppointmentNote;
  const transferHelp = pensionAppointment ? labels.pensionAppointmentNote : TRANSFER_HELP;
  const appointmentHelp = pensionAppointment ? labels.pensionAppointmentNote : APPOINTMENT_HELP;
  return (
    <div>
      <label htmlFor={kindId}>{labels.dealKind}</label>
      <select
        id={kindId}
        value={dealKindId}
        required={requiredKind}
        onChange={(event) => {
          onDealKindId(event.target.value);
        }}
      >
        <option value="">בחירה</option>
        {visible.map((kind) => (
          <option key={kind.id} value={kind.id}>
            {kind.nameHe}
          </option>
        ))}
      </select>
      {fourSeasons ? (
        <fieldset className="inheritance-choice" data-testid="inheritance-origin">
          <legend>
            מקור הירושה
            <HelpTip
              text={
                pensionAppointment
                  ? labels.pensionAppointmentNote
                  : `${FOUR_SEASONS_KIND}: ${TRANSFER_HELP}. ${INHERITANCE_APPOINTMENT}: ${APPOINTMENT_HELP}.`
              }
              label="הסבר על ירושה"
            />
          </legend>
          <label>
            <input
              type="radio"
              name={originName}
              value={INHERITANCE_TRANSFER}
              checked={inheritanceOrigin === INHERITANCE_TRANSFER}
              required
              onChange={() => onInheritanceOrigin(INHERITANCE_TRANSFER)}
            />
            <span>
              {INHERITANCE_TRANSFER}
              <small className="muted">{transferHelp}</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name={originName}
              value={INHERITANCE_APPOINTMENT}
              checked={inheritanceOrigin === INHERITANCE_APPOINTMENT}
              required
              onChange={() => onInheritanceOrigin(INHERITANCE_APPOINTMENT)}
            />
            <span>
              {INHERITANCE_APPOINTMENT}
              <small className="muted">{appointmentHelp}</small>
            </span>
          </label>
        </fieldset>
      ) : selected?.nameHe === APPOINTMENT_KIND ? (
        <p className="meta">{appointmentNote}</p>
      ) : null}
    </div>
  );
}
