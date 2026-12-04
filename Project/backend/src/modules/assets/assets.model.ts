import { asDateString } from '../../db/numbers.js';
import { queryRows, type Db } from '../../db/transaction.js';
import type { AssetStatus, BalanceReading } from './assets.rules.js';

export interface AssetRow {
  id: string;
  clientId: string;
  productId: string;
  productName: string;
  variantId: string | null;
  variantName: string | null;
  institutionId: string;
  institutionName: string;
  trackName: string | null;
  managedByMe: boolean;
  status: AssetStatus;
  openedOn: string;
  closedOn: string | null;
}

export interface StoredReading extends BalanceReading {
  id: string;
  assetId: string;
}

interface AssetSqlRow {
  id: string;
  client_id: string;
  product_id: string;
  product_name: string;
  variant_id: string | null;
  variant_name: string | null;
  institution_id: string;
  institution_name: string;
  track_name: string | null;
  managed_by_me: boolean;
  status: AssetStatus;
  opened_on: string;
  closed_on: string | null;
}

interface BalanceSqlRow {
  id: string;
  asset_id: string;
  as_of: string;
  balance_agorot: string | null;
  management_fee_rate: string | null;
  monthly_deposit_agorot: string | null;
  one_time_deposit_agorot: string | null;
}

const ASSET_SELECT = `
  SELECT a.id, a.client_id, a.product_id, p.name_he AS product_name,
         a.variant_id, v.name_he AS variant_name,
         a.institution_id, m.name_he AS institution_name,
         a.track_name, a.managed_by_me, a.status, a.opened_on, a.closed_on
  FROM client_assets a
  JOIN products p ON p.id = a.product_id
  JOIN manufacturers m ON m.id = a.institution_id
  LEFT JOIN product_variants v ON v.id = a.variant_id
`;

function agorot(value: string | null): number | null {
  if (value == null) {
    return null;
  }
  if (!/^\d+$/.test(value)) {
    throw new Error('BAD_AGOROT');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error('BAD_AGOROT');
  }
  return parsed;
}

function mapAsset(row: AssetSqlRow): AssetRow {
  return {
    id: row.id,
    clientId: row.client_id,
    productId: row.product_id,
    productName: row.product_name,
    variantId: row.variant_id,
    variantName: row.variant_name,
    institutionId: row.institution_id,
    institutionName: row.institution_name,
    trackName: row.track_name,
    managedByMe: row.managed_by_me,
    status: row.status,
    openedOn: asDateString(row.opened_on),
    closedOn: row.closed_on == null ? null : asDateString(row.closed_on),
  };
}

function mapReading(row: BalanceSqlRow): StoredReading {
  return {
    id: row.id,
    assetId: row.asset_id,
    asOf: asDateString(row.as_of),
    balanceAgorot: agorot(row.balance_agorot),
    monthlyDepositAgorot: agorot(row.monthly_deposit_agorot),
    oneTimeDepositAgorot: agorot(row.one_time_deposit_agorot),
    managementFeeRate: row.management_fee_rate,
  };
}

export async function clientExists(db: Db, clientId: string): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `SELECT id FROM clients WHERE id = $1 AND merged_into_client_id IS NULL`,
    [clientId],
  );
  return rows.length > 0;
}

export async function findProduct(db: Db, id: string): Promise<{ id: string; nameHe: string; active: boolean } | null> {
  const rows = await queryRows<{ id: string; name_he: string; active: boolean }>(
    db,
    `SELECT id, name_he, active FROM products WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he, active: row.active } : null;
}

export async function findInstitution(db: Db, id: string): Promise<{ id: string } | null> {
  const rows = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function findVariant(db: Db, id: string): Promise<{ id: string; productId: string } | null> {
  const rows = await queryRows<{ id: string; product_id: string }>(
    db,
    `SELECT id, product_id FROM product_variants WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  return row ? { id: row.id, productId: row.product_id } : null;
}

export async function insertAsset(
  db: Db,
  tenantId: string,
  asset: {
    clientId: string;
    productId: string;
    variantId: string | null;
    institutionId: string;
    trackName: string | null;
    managedByMe: boolean;
    openedOn: string;
  },
): Promise<string> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO client_assets (
       tenant_id, client_id, product_id, variant_id, institution_id, track_name, managed_by_me, opened_on
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      tenantId,
      asset.clientId,
      asset.productId,
      asset.variantId,
      asset.institutionId,
      asset.trackName,
      asset.managedByMe,
      asset.openedOn,
    ],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('ASSET_INSERT_FAILED');
  }
  return row.id;
}

export async function insertReading(
  db: Db,
  tenantId: string,
  assetId: string,
  reading: BalanceReading,
): Promise<void> {
  await db.query(
    `INSERT INTO client_asset_balances (
       tenant_id, asset_id, as_of, balance_agorot, management_fee_rate, monthly_deposit_agorot, one_time_deposit_agorot
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      tenantId,
      assetId,
      reading.asOf,
      reading.balanceAgorot,
      reading.managementFeeRate,
      reading.monthlyDepositAgorot,
      reading.oneTimeDepositAgorot ?? null,
    ],
  );
}

export async function updateAsset(
  db: Db,
  id: string,
  asset: {
    productId: string;
    variantId: string | null;
    institutionId: string;
    trackName: string | null;
    managedByMe: boolean;
    status: AssetStatus;
    openedOn: string;
    closedOn: string | null;
  },
): Promise<void> {
  await db.query(
    `UPDATE client_assets
     SET product_id = $2,
         variant_id = $3,
         institution_id = $4,
         track_name = $5,
         managed_by_me = $6,
         status = $7,
         opened_on = $8,
         closed_on = $9
     WHERE id = $1`,
    [
      id,
      asset.productId,
      asset.variantId,
      asset.institutionId,
      asset.trackName,
      asset.managedByMe,
      asset.status,
      asset.openedOn,
      asset.closedOn,
    ],
  );
}

export async function listAssets(db: Db, clientId: string): Promise<AssetRow[]> {
  const rows = await queryRows<AssetSqlRow>(
    db,
    `${ASSET_SELECT} WHERE a.client_id = $1 ORDER BY a.opened_on DESC, p.name_he`,
    [clientId],
  );
  return rows.map(mapAsset);
}

export async function findAsset(db: Db, id: string): Promise<AssetRow | null> {
  const rows = await queryRows<AssetSqlRow>(db, `${ASSET_SELECT} WHERE a.id = $1`, [id]);
  const row = rows[0];
  return row ? mapAsset(row) : null;
}

export async function listReadings(db: Db, assetIds: string[]): Promise<StoredReading[]> {
  if (assetIds.length === 0) {
    return [];
  }
  const rows = await queryRows<BalanceSqlRow>(
    db,
    `SELECT id, asset_id, as_of, balance_agorot::text, management_fee_rate::text, monthly_deposit_agorot::text, one_time_deposit_agorot::text
     FROM client_asset_balances
     WHERE asset_id = ANY($1::uuid[])
     ORDER BY as_of ASC`,
    [assetIds],
  );
  return rows.map(mapReading);
}
