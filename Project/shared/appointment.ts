/** Plain-Hebrew appointment catalog. UI and quotes use these strings; they are not database codes. */

export const APPOINTMENT_KIND = 'מינוי סוכן';
export const FOUR_SEASONS_KIND = 'מינוי סוכן (ארבע עונות)';
export const LEGACY_APPOINTMENT_KIND = 'מינוי סוכן ללא העברה';

export const INHERITANCE_TRANSFER = 'ירושה – ניוד';
export const INHERITANCE_APPOINTMENT = 'ירושה – מינוי סוכן';

export const INHERITANCE_CHOICES = [INHERITANCE_TRANSFER, INHERITANCE_APPOINTMENT] as const;
export type InheritanceOrigin = (typeof INHERITANCE_CHOICES)[number];

export const INHERITANCE_REQUIRED = 'בחרו ירושה – ניוד או ירושה – מינוי סוכן';
export const TRANSFER_HELP = 'נפרעים גם בבתי השקעות וגם בחברות ביטוח';
export const APPOINTMENT_HELP = 'נפרעים בחברות ביטוח בלבד';
/** Same wording as labels.pensionAppointmentNote — kept here so the frontend can import this file without labels.js. */
export const PENSION_APPOINTMENT_NOTE = 'מינוי סוכן על פנסיה: אין עמלה';

export const DEAL_KIND_ORDER = ['כסף חדש', 'ניוד פנימי', APPOINTMENT_KIND, FOUR_SEASONS_KIND] as const;

export type TrailingPolicy = 'standard' | 'none' | 'insurer_only';

export function isInheritanceOrigin(value: string | null | undefined): value is InheritanceOrigin {
  return value === INHERITANCE_TRANSFER || value === INHERITANCE_APPOINTMENT;
}

export function isAppointmentKind(name: string | null | undefined): boolean {
  return name === APPOINTMENT_KIND || name === FOUR_SEASONS_KIND;
}

export function effectiveTrailingPolicy(
  kindName: string,
  stored: TrailingPolicy,
  origin: InheritanceOrigin | null,
): TrailingPolicy {
  if (kindName === FOUR_SEASONS_KIND) {
    if (origin === INHERITANCE_TRANSFER) return 'standard';
    if (origin === INHERITANCE_APPOINTMENT) return 'insurer_only';
    return 'none';
  }
  return stored;
}

export function appointmentRuleText(input: {
  kindName: string;
  origin: InheritanceOrigin | null;
  insurer: boolean;
  productNameHe?: string | null;
}): string {
  if (input.productNameHe === 'פנסיה') return PENSION_APPOINTMENT_NOTE;
  if (input.kindName === FOUR_SEASONS_KIND && input.origin === INHERITANCE_TRANSFER) {
    return 'מינוי סוכן (ארבע עונות), ירושה – ניוד: אין עמלת היקף ואין גיוס. שכר בסיס (נפרעים) משולם גם בבית השקעות וגם בחברת ביטוח.';
  }
  if (input.kindName === FOUR_SEASONS_KIND && input.origin === INHERITANCE_APPOINTMENT) {
    return input.insurer
      ? 'מינוי סוכן (ארבע עונות), ירושה – מינוי סוכן: אין עמלת היקף ואין גיוס. שכר בסיס (נפרעים) משולם בחברת ביטוח בלבד.'
      : 'מינוי סוכן (ארבע עונות), ירושה – מינוי סוכן בבית השקעות: אין עמלת היקף, אין גיוס ואין שכר בסיס (נפרעים).';
  }
  if (input.insurer) {
    return 'מינוי סוכן: אין עמלת היקף ואין גיוס. שכר בסיס (נפרעים) משולם בחברת ביטוח בלבד.';
  }
  return 'מינוי סוכן בבית השקעות: אין עמלת היקף, אין גיוס ואין שכר בסיס (נפרעים).';
}

export function orderedDealKinds<T extends { nameHe: string }>(kinds: readonly T[]): T[] {
  return [...kinds]
    .filter((kind) => kind.nameHe !== LEGACY_APPOINTMENT_KIND)
    .sort((left, right) => {
      const leftIndex = DEAL_KIND_ORDER.indexOf(left.nameHe as (typeof DEAL_KIND_ORDER)[number]);
      const rightIndex = DEAL_KIND_ORDER.indexOf(right.nameHe as (typeof DEAL_KIND_ORDER)[number]);
      return (leftIndex === -1 ? 99 : leftIndex) - (rightIndex === -1 ? 99 : rightIndex);
    });
}
