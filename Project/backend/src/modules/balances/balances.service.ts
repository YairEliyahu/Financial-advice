import { LARGE_CHANGE_WARNING, formatSignedPercent, isLargeBalanceChange } from '../../../../shared/quarter.js';
import { DomainError } from '../../domain/errors.js';
import { withTenantTransaction, type Db } from '../../db/transaction.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { decryptIdNumber, idNumberBlindIndex } from '../clients/idNumber.js';
import { normalizeClientName } from '../clients/names.js';
import { replaceBalanceOn } from '../assets/assets.service.js';
import * as assetsModel from '../assets/assets.model.js';
import {
  agorotLabel,
  buildBalanceWorkbook,
  parseIsoDate,
  parseShekelsToAgorot,
  readBalanceWorkbook,
  type BalanceImportRow,
} from './balances.workbook.js';
import { listActiveHoldings, portfolioProgress, syncPortfolioTask, type ActiveHoldingRow, type PortfolioProgress } from './balances.model.js';

export interface BalancePreviewLine {
  sheet: 'יתרות';
  row: number;
  status: 'update' | 'error';
  title: string;
  idMask: string;
  errors: Array<{ header: string; message: string }>;
  previousLabel: string;
  nextLabel: string;
  changeLabel: string;
  warning: string | null;
}

export interface BalancePreview {
  kind: 'balances';
  lines: BalancePreviewLine[];
  totals: { changed: number; warnings: number };
  canCommit: boolean;
}

export interface BalanceCommit {
  kind: 'balances';
  updated: number;
  progressLabel: string;
}

interface PlannedWrite {
  assetId: string;
  asOf: string;
  balanceAgorot: number;
}

interface Planned {
  preview: BalancePreview;
  writes: PlannedWrite[];
}

function maskId(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return value ? '••••' : '';
  return `•••${digits.slice(-4)}`;
}

function policyKey(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function holdingKey(name: string, institution: string, product: string, policy: string): string {
  return [normalizeClientName(name), institution.trim(), product.trim(), policyKey(policy)].join('\u0001');
}

function planRow(
  row: BalanceImportRow,
  byHash: Map<string, ActiveHoldingRow[]>,
  byName: Map<string, ActiveHoldingRow[]>,
  today: string,
): { line: BalancePreviewLine; write: PlannedWrite | null } {
  const errors: Array<{ header: string; message: string }> = [];
  const nextAgorot = row.nextText ? parseShekelsToAgorot(row.nextText) : null;
  if (row.nextText && nextAgorot == null) errors.push({ header: 'יתרה חדשה', message: 'הסכום צריך להיות חיובי, עם עד שתי ספרות אחרי הנקודה' });
  const asOf = row.asOfText ? parseIsoDate(row.asOfText) : today;
  if (row.asOfText && !asOf) errors.push({ header: 'תאריך עדכון', message: 'התאריך לא תקין' });
  if (asOf && asOf > today) errors.push({ header: 'תאריך עדכון', message: 'אי אפשר לתארך יתרה בעתיד' });

  let matches: ActiveHoldingRow[] = [];
  const idHash = row.idNumber ? idNumberBlindIndex(row.idNumber) : null;
  if (row.idNumber && !idHash) errors.push({ header: 'ת"ז', message: 'תעודת הזהות לא תקינה' });
  if (idHash) {
    matches = (byHash.get(idHash) ?? []).filter(
      (holding) =>
        holding.institution_name.trim() === row.institutionName.trim() &&
        holding.product_name.trim() === row.productName.trim() &&
        policyKey(holding.policy_number) === policyKey(row.policyNumber),
    );
  } else if (!row.idNumber) {
    matches = byName.get(holdingKey(row.clientName, row.institutionName, row.productName, row.policyNumber)) ?? [];
  }
  if (matches.length === 0 && !(row.idNumber && !idHash)) errors.push({ header: 'לקוח', message: 'המוצר לא נמצא' });
  if (matches.length > 1) errors.push({ header: 'לקוח', message: 'נמצאה יותר מהתאמה אחת' });
  const openedOn = matches.length === 1 ? matches[0]?.opened_on : undefined;
  if (asOf && openedOn && asOf < openedOn) errors.push({ header: 'תאריך עדכון', message: 'התאריך מוקדם מתאריך פתיחת המוצר' });

  const holding = matches.length === 1 ? matches[0] : undefined;
  const previous = holding?.balance_agorot == null ? null : Number(holding.balance_agorot);
  const warning = previous != null && nextAgorot != null && isLargeBalanceChange(previous, nextAgorot) ? LARGE_CHANGE_WARNING : null;
  const line: BalancePreviewLine = {
    sheet: 'יתרות',
    row: row.row,
    status: errors.length > 0 ? 'error' : 'update',
    title: row.clientName || holding?.client_name || '',
    idMask: maskId(row.idNumber),
    errors,
    previousLabel: agorotLabel(previous),
    nextLabel: agorotLabel(nextAgorot),
    changeLabel: previous != null && nextAgorot != null ? formatSignedPercent(previous, nextAgorot) : '—',
    warning,
  };
  const write =
    errors.length === 0 && holding && nextAgorot != null && asOf
      ? { assetId: holding.asset_id, asOf, balanceAgorot: nextAgorot }
      : null;
  return { line, write };
}

async function plan(db: Db, buffer: Buffer, today: string): Promise<Planned> {
  const rows = await readBalanceWorkbook(buffer);
  if (!rows) throw new DomainError('BALANCE_IMPORT_SHEET');
  const holdings = await listActiveHoldings(db);
  const byHash = new Map<string, ActiveHoldingRow[]>();
  const byName = new Map<string, ActiveHoldingRow[]>();
  for (const holding of holdings) {
    if (holding.id_number_hash) {
      const list = byHash.get(holding.id_number_hash) ?? [];
      list.push(holding);
      byHash.set(holding.id_number_hash, list);
    }
    const key = holdingKey(holding.client_name, holding.institution_name, holding.product_name, holding.policy_number ?? '');
    const named = byName.get(key) ?? [];
    named.push(holding);
    byName.set(key, named);
  }
  const lines: BalancePreviewLine[] = [];
  const writes: PlannedWrite[] = [];
  for (const row of rows) {
    if (!row.nextText) continue;
    const planned = planRow(row, byHash, byName, today);
    lines.push(planned.line);
    if (planned.write) writes.push(planned.write);
  }
  const warnings = lines.filter((line) => line.warning).length;
  return {
    preview: {
      kind: 'balances',
      lines,
      totals: { changed: lines.filter((line) => line.status === 'update').length, warnings },
      canCommit: lines.every((line) => line.status !== 'error'),
    },
    writes,
  };
}

function idPlain(row: ActiveHoldingRow): string {
  if (!row.id_number_iv || !row.id_number_ciphertext || !row.id_number_auth_tag) return '';
  try {
    return decryptIdNumber({
      iv: row.id_number_iv,
      ciphertext: row.id_number_ciphertext,
      authTag: row.id_number_auth_tag,
    });
  } catch {
    return '';
  }
}

export async function isBalanceWorkbook(buffer: Buffer): Promise<boolean> {
  try {
    return (await readBalanceWorkbook(buffer)) != null;
  } catch {
    return false;
  }
}

export async function exportCurrentBalances(tenantId: string, today = jerusalemToday()): Promise<Buffer> {
  return withTenantTransaction(tenantId, async (db) => {
    const holdings = await listActiveHoldings(db);
    return buildBalanceWorkbook(
      holdings.map((row) => ({
        clientName: row.client_name,
        idNumber: idPlain(row),
        institutionName: row.institution_name,
        productName: row.product_name,
        policyNumber: row.policy_number ?? '',
        previousAgorot: row.balance_agorot == null ? null : Number(row.balance_agorot),
        previousAsOf: row.as_of,
      })),
      today,
    );
  });
}

export async function previewBalanceWorkbook(tenantId: string, buffer: Buffer, today = jerusalemToday()): Promise<BalancePreview> {
  return withTenantTransaction(tenantId, async (db) => (await plan(db, buffer, today)).preview);
}

export async function commitBalanceWorkbook(tenantId: string, buffer: Buffer, today = jerusalemToday()): Promise<BalanceCommit> {
  return withTenantTransaction(tenantId, async (db) => {
    const planned = await plan(db, buffer, today);
    if (!planned.preview.canCommit) throw new DomainError('BALANCE_IMPORT_BLOCKED');
    for (const write of planned.writes) {
      await replaceBalanceOn(db, tenantId, write.assetId, { asOf: write.asOf, balanceAgorot: write.balanceAgorot }, 'quarterly');
    }
    const progress = await syncPortfolioTask(db, today);
    return { kind: 'balances', updated: planned.writes.length, progressLabel: progress.label };
  });
}

export async function updateClientBalances(
  tenantId: string,
  clientId: string,
  input: { asOf: string; rows: Array<{ assetId: string; balanceAgorot: number }> },
  today = jerusalemToday(),
): Promise<PortfolioProgress> {
  return withTenantTransaction(tenantId, async (db) => {
    const assets = await assetsModel.listAssets(db, clientId);
    if (assets.length === 0 && input.rows.length > 0) throw new DomainError('CLIENT_NOT_FOUND');
    for (const row of input.rows) {
      const asset = assets.find((item) => item.id === row.assetId);
      if (!asset || asset.status !== 'active') throw new DomainError('ASSET_NOT_FOUND');
      await replaceBalanceOn(db, tenantId, asset.id, { asOf: input.asOf, balanceAgorot: row.balanceAgorot }, 'manual');
    }
    return syncPortfolioTask(db, today);
  });
}

export async function ensurePortfolioTask(tenantId: string, today = jerusalemToday()): Promise<PortfolioProgress> {
  return withTenantTransaction(tenantId, (db) => syncPortfolioTask(db, today));
}

export { portfolioProgress, syncPortfolioTask };
