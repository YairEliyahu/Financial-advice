import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../domain/errors.js';
import { ageInJerusalem } from './age.js';
import { createClientSchema } from './clients.controller.js';
import { planImport, planRename } from './importPlan.js';
import { applyClientMerge } from './merge.js';
import { defaultReviewPatterns } from './names.js';
import { buildClientsWorkbook, clientExportHeaders, readClientNameColumn } from './workbook.js';

async function workbook(rows: Array<Array<string | null>>, headers = ['שם לקוח']): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('לקוחות');
  sheet.addRow(headers);
  for (const row of rows) sheet.addRow(row);
  return Buffer.from(await book.xlsx.writeBuffer());
}

const patterns = defaultReviewPatterns;

describe('client import', () => {
  it('reads the name column and ignores a leading note column', async () => {
    const file = await workbook([['הערה', 'נועה ברק']], ['הערה', 'שם לקוח']);
    const rows = await readClientNameColumn(file);
    expect(rows).toEqual([{ lineNumber: 2, rawName: 'נועה ברק' }]);
  });

  it('collapses an exact repeated name into one client and counts the extras as merged', async () => {
    const file = await workbook([['נועה ברק'], ['נועה   ברק'], ['נועה ברק'], ['יעל לוי']]);
    const rows = await readClientNameColumn(file);
    const plan = planImport({ rows, patterns, existing: [], contentHash: 'a', knownHashes: [] });
    expect(plan.totalRows).toBe(4);
    expect(plan.uniqueClients).toBe(2);
    expect(plan.merged).toBe(2);
    expect(plan.created).toBe(2);
    expect(plan.clients.find((client) => client.normalizedName === 'נועה ברק')?.lines).toHaveLength(3);
  });

  it('is a no-op when the same file hash was already imported, and reuses names on a second file', () => {
    const rows = [
      { lineNumber: 2, rawName: 'יעל לוי' },
      { lineNumber: 3, rawName: 'יעל לוי' },
      { lineNumber: 4, rawName: 'יעל לוי' },
    ];
    const first = planImport({ rows, patterns, existing: [], contentHash: 'same', knownHashes: [] });
    expect(first.merged).toBe(2);
    expect(first.uniqueClients).toBe(1);
    expect(first.created).toBe(1);
    const second = planImport({
      rows,
      patterns,
      existing: [{ id: 'c1', normalizedName: 'יעל לוי', needsReview: false, reviewReason: null }],
      contentHash: 'same',
      knownHashes: ['same'],
    });
    expect(second.alreadyImported).toBe(true);
    expect(second.created).toBe(0);
    expect(second.reused).toBe(1);
    const renamedFile = planImport({
      rows,
      patterns,
      existing: [{ id: 'c1', normalizedName: 'יעל לוי', needsReview: false, reviewReason: null }],
      contentHash: 'other',
      knownHashes: ['same'],
    });
    expect(renamedFile.alreadyImported).toBe(false);
    expect(renamedFile.created).toBe(0);
    expect(renamedFile.reused).toBe(1);
  });

  it('marks family names, single words, and one-letter differences for review without merging them', async () => {
    const file = await workbook([
      ['לוי והמשפחה'],
      ['יואב'],
      ['נועה ברק'],
      ['נועה ברך'],
      [''],
      ['  '],
    ]);
    const rows = await readClientNameColumn(file);
    const plan = planImport({ rows, patterns, existing: [], contentHash: 'b', knownHashes: [] });
    expect(plan.skipped).toBe(2);
    expect(plan.uniqueClients).toBe(4);
    expect(plan.merged).toBe(0);
    const byName = new Map(plan.clients.map((client) => [client.normalizedName, client.reviewReason]));
    expect(byName.get('לוי והמשפחה')).toContain('השם מתאר משפחה ולא אדם בודד');
    expect(byName.get('יואב')).toContain('השם הוא מילה אחת בלבד');
    expect(byName.get('נועה ברק')).toContain('«נועה ברך»');
    expect(byName.get('נועה ברך')).toContain('«נועה ברק»');
    expect(plan.needsReview).toBe(4);
    expect(plan.clients.every((client) => client.existingId == null)).toBe(true);
  });

  it('still accepts a manual client that includes a national ID', () => {
    const parsed = createClientSchema.safeParse({
      fullName: 'לקוח לדוגמה',
      idNumber: '123456789',
      isBasePortfolio: false,
    });
    expect(parsed.success).toBe(true);
  });
});

describe('client rename and merge', () => {
  const clients = [
    { id: 'a', normalizedName: 'נועה ברק', needsReview: true, reviewReason: 'קודם' },
    { id: 'b', normalizedName: 'נועה ברך', needsReview: true, reviewReason: 'קודם' },
    { id: 'c', normalizedName: 'יואב', needsReview: true, reviewReason: 'מילה' },
  ];

  it('renames a client and clears the one-letter review when the names no longer match', () => {
    const updates = planRename({ clientId: 'b', nextRawName: 'נועה לוי', clients, patterns });
    const renamed = updates.find((row) => row.id === 'b');
    const partner = updates.find((row) => row.id === 'a');
    expect(renamed?.fullName).toBe('נועה לוי');
    expect(renamed?.reviewReason ?? '').not.toContain('נועה ברק');
    expect(partner?.needsReview).toBe(false);
    expect(partner?.reviewReason).toBeNull();
    expect(updates.find((row) => row.id === 'c')).toBeUndefined();
  });

  it('refuses a rename that would duplicate an existing client', () => {
    expect(() => planRename({ clientId: 'c', nextRawName: 'נועה ברק', clients, patterns })).toThrow(DomainError);
  });

  it('keeps both clients, moves deals and import lines, and stays inside the tenant', () => {
    const next = applyClientMerge(
      {
        clients: [
          { id: 'keep', tenantId: 'tenant-a', fullName: 'נועה ברק', mergedIntoClientId: null },
          { id: 'drop', tenantId: 'tenant-a', fullName: 'נועה ברך', mergedIntoClientId: null },
          { id: 'other', tenantId: 'tenant-b', fullName: 'יעל לוי', mergedIntoClientId: null },
        ],
        lines: [{ id: 'line-1', clientId: 'drop' }],
        deals: [{ id: 'deal-1', clientId: 'drop' }],
      },
      'tenant-a',
      'keep',
      'drop',
    );
    expect(next.clients).toHaveLength(3);
    expect(next.clients.find((client) => client.id === 'drop')?.mergedIntoClientId).toBe('keep');
    expect(next.lines[0]?.clientId).toBe('keep');
    expect(next.deals[0]?.clientId).toBe('keep');
    expect(() =>
      applyClientMerge(
        {
          clients: next.clients,
          lines: [],
          deals: [],
        },
        'tenant-a',
        'keep',
        'other',
      ),
    ).toThrow(DomainError);
  });
});

describe('client export', () => {
  it('writes Hebrew headers and leaves the national ID out', async () => {
    const file = await buildClientsWorkbook([
      {
        fullName: 'נועה ברק',
        age: 34,
        birthDate: '1992-01-02',
        phone: '0500000000',
        email: 'noa@example.com',
        joinedOn: '2024-05-06',
        sourceLabel: 'גויס עצמאית',
        statusLabel: 'פעיל',
        notes: 'בדיקה',
        needsReview: true,
        reviewReason: 'השם הוא מילה אחת בלבד',
        lastContactOn: null,
        nextContactOn: null,
      },
    ]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(file as unknown as ExcelJS.Buffer);
    const sheet = book.worksheets[0];
    expect(sheet).toBeTruthy();
    const headers = (sheet?.getRow(1).values as Array<string | undefined>).slice(1);
    expect(headers).toEqual([...clientExportHeaders]);
    expect(headers.join(' ')).not.toContain('תעודת זהות');
    expect(JSON.stringify(headers)).not.toMatch(/id_number|normalized_name|needs_review/);
    const values = sheet?.getRow(2).values as Array<string | number | undefined>;
    expect(values).toContain('נועה ברק');
    expect(values).toContain('כן');
    expect(values).toContain('02/01/1992');
    expect(values?.join(' ')).not.toContain('123456789');
  });
});

describe('client age', () => {
  it('uses the Asia/Jerusalem calendar date', () => {
    expect(ageInJerusalem('2000-03-01', new Date('2026-02-28T22:30:00Z'))).toBe(26);
    expect(ageInJerusalem('2000-03-01', new Date('2026-02-28T21:00:00Z'))).toBe(25);
  });
});
