import { describe, expect, it } from 'vitest';
import { IMPORT_STAGES, importStageLabel, progressEvent } from './importProgress.js';

describe('import progress', () => {
  it('names the stages in the order the import runs', () => {
    expect(IMPORT_STAGES.map((stage) => importStageLabel(stage, stage === 'read' || stage === 'dashboard' ? 1 : 2, stage === 'read' || stage === 'dashboard' ? 1 : 4))).toEqual([
      'קורא את הקובץ',
      'בודק שורות (2/4)',
      'שומר לקוחות (2/4)',
      'שומר מוצרים (2/4)',
      'יוצר עסקאות גיוס חדש (2/4)',
      'מעדכן דאשבורד',
    ]);
  });

  it('fills the bar only as the active stages finish', () => {
    const active = ['read', 'check', 'clients', 'products', 'deals', 'dashboard'] as const;
    expect(progressEvent('read', 1, 1, active).percent).toBe(17);
    expect(progressEvent('clients', 126, 126, active).percent).toBe(50);
    expect(progressEvent('dashboard', 1, 1, active).percent).toBe(100);
  });
});
