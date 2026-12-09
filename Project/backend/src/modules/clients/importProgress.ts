export const IMPORT_STAGES = ['read', 'check', 'clients', 'products', 'deals', 'dashboard'] as const;

export type ImportStage = (typeof IMPORT_STAGES)[number];

export interface ImportProgress {
  stage: ImportStage;
  label: string;
  done: number;
  total: number;
  percent: number;
}

export function importStageLabel(stage: ImportStage, done: number, total: number): string {
  if (stage === 'read') return 'קורא את הקובץ';
  if (stage === 'check') return `בודק שורות (${done}/${total})`;
  if (stage === 'clients') return `שומר לקוחות (${done}/${total})`;
  if (stage === 'products') return `שומר מוצרים (${done}/${total})`;
  if (stage === 'deals') return `יוצר עסקאות גיוס חדש (${done}/${total})`;
  return 'מעדכן דאשבורד';
}

/** Percent across the stages this run actually performs, so a names-only file does not sit at 40%. */
export function importPercent(stage: ImportStage, done: number, total: number, active: readonly ImportStage[]): number {
  const steps = Math.max(active.length, 1);
  const index = Math.max(0, active.indexOf(stage));
  const fraction = total <= 0 ? 1 : Math.min(1, done / total);
  return Math.max(0, Math.min(100, Math.round(((index + fraction) / steps) * 100)));
}

export function progressEvent(stage: ImportStage, done: number, total: number, active: readonly ImportStage[]): ImportProgress {
  return {
    stage,
    label: importStageLabel(stage, done, total),
    done,
    total,
    percent: importPercent(stage, done, total, active),
  };
}
