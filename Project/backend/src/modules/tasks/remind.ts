export const REMIND_LEADS = ['none', 'due', '1', '3', '7'] as const;
export type RemindLead = (typeof REMIND_LEADS)[number];

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
  return date.toISOString().slice(0, 10);
}

export function remindOnFromLead(dueOn: string, lead: RemindLead | undefined): string | null {
  if (lead === 'none') return null;
  if (lead === '1' || lead === '3' || lead === '7') return addIsoDays(dueOn, -Number(lead));
  return dueOn;
}
