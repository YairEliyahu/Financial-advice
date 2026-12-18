import { asDateString } from '../../db/numbers.js';
import { queryRows, type Db } from '../../db/transaction.js';
import type { AssetStatus, BalanceReading, DepositKind } from './assets.rules.js';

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
  investmentTrackId: string | null;
  investmentTrackName: string | null;
  policyNumber: string | null;
  depositKind: DepositKind | null;
  powerOfAttorney: boolean;
  dealKindId: string | null;
  dealKindName: string | null;
  inheritanceOrigin: string | null;
  hasDeal: boolean;
  managedByMe: boolean;
  outsideSystem: boolean;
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
  investment_track_id: string | null;
  investment_track_name: string | null;
  policy_number: string | null;
  deposit_kind: DepositKind | null;
  is_power_of_attorney: boolean;
  deal_kind_id: string | null;
  deal_kind_name: string | null;
  inheritance_origin: string | null;
  has_deal: boolean;
  managed_by_me: boolean;
  outside_system: boolean;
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
         a.track_name, a.investment_track_id, it.name_he AS investment_track_name,
         a.policy_number, a.deposit_kind, a.is_power_of_attorney, a.deal_kind_id, dk.name_he AS deal_kind_name,
         a.inheritance_origin, a.managed_by_me, m.outside_system, a.status, a.opened_on, a.closed_on,
         EXISTS (SELECT 1 FROM deals d WHERE d.asset_id = a.id) AS has_deal
  FROM client_assets a
  JOIN products p ON p.id = a.product_id
  JOIN manufacturers m ON m.id = a.institution_id
  LEFT JOIN product_variants v ON v.id = a.variant_id
  LEFT JOIN investment_tracks it ON it.id = a.investment_track_id
  LEFT JOIN deal_kinds dk ON dk.id = a.deal_kind_id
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
    investmentTrackId: row.investment_track_id,
    investmentTrackName: row.investment_track_name,
    policyNumber: row.policy_number,
    depositKind: row.deposit_kind,
    powerOfAttorney: row.is_power_of_attorney === true,
    dealKindId: row.deal_kind_id,
    dealKindName: row.deal_kind_name,
    inheritanceOrigin: row.inheritance_origin,
    hasDeal: row.has_deal,
    managedByMe: row.managed_by_me,
    outsideSystem: row.outside_system,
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

export async function findInstitution(db: Db, id: string): Promise<{ id: string; outsideSystem: boolean } | null> {
  const rows = await queryRows<{ id: string; outside_system: boolean }>(
    db,
    `SELECT id, outside_system FROM manufacturers WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  return row ? { id: row.id, outsideSystem: row.outside_system } : null;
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
    investmentTrackId?: string | null;
    policyNumber?: string | null;
    depositKind?: DepositKind | null;
    powerOfAttorney?: boolean;
    dealKindId?: string | null;
    inheritanceOrigin?: string | null;
    managedByMe: boolean;
    openedOn: string;
  },
): Promise<string> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO client_assets (
       tenant_id, client_id, product_id, variant_id, institution_id, track_name, investment_track_id, policy_number, managed_by_me, opened_on,
       deposit_kind, is_power_of_attorney, deal_kind_id, inheritance_origin
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [
      tenantId,
      asset.clientId,
      asset.productId,
      asset.variantId,
      asset.institutionId,
      asset.trackName,
      asset.investmentTrackId ?? null,
      asset.policyNumber ?? null,
      asset.managedByMe,
      asset.openedOn,
      asset.depositKind ?? null,
      asset.powerOfAttorney === true,
      asset.dealKindId ?? null,
      asset.inheritanceOrigin ?? null,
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
  source: 'reading' | 'import' | 'cancel' | 'correction' | 'quarterly' | 'manual' = 'reading',
): Promise<void> {
  await db.query(
    `INSERT INTO client_asset_balances (
       tenant_id, asset_id, as_of, balance_agorot, management_fee_rate, monthly_deposit_agorot, one_time_deposit_agorot, source
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      tenantId,
      assetId,
      reading.asOf,
      reading.balanceAgorot,
      reading.managementFeeRate,
      reading.monthlyDepositAgorot,
      reading.oneTimeDepositAgorot ?? null,
      source,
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
    investmentTrackId?: string | null;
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
         investment_track_id = $6,
         managed_by_me = $7,
         status = $8,
         opened_on = $9,
         closed_on = $10
     WHERE id = $1`,
    [
      id,
      asset.productId,
      asset.variantId,
      asset.institutionId,
      asset.trackName,
      asset.investmentTrackId ?? null,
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

export async function findOpenAssetByIdentity(
  db: Db,
  input: { clientId: string; institutionId: string; productId: string; policyNumber: string },
): Promise<{ id: string; openedOn: string } | null> {
  const rows = await queryRows<{ id: string; opened_on: string }>(
    db,
    `SELECT id, opened_on::text
     FROM client_assets
     WHERE client_id = $1
       AND institution_id = $2
       AND product_id = $3
       AND COALESCE(policy_number, '') = $4
       AND status <> 'closed'
     ORDER BY opened_on DESC
     LIMIT 1`,
    [input.clientId, input.institutionId, input.productId, input.policyNumber],
  );
  const row = rows[0];
  return row ? { id: row.id, openedOn: String(row.opened_on).slice(0, 10) } : null;
}

export async function setAssetPolicy(db: Db, id: string, policyNumber: string | null): Promise<void> {
  await db.query(`UPDATE client_assets SET policy_number = $2 WHERE id = $1`, [id, policyNumber]);
}

export async function setPowerOfAttorney(db: Db, id: string, powerOfAttorney: boolean): Promise<void> {
  await db.query(`UPDATE client_assets SET is_power_of_attorney = $2 WHERE id = $1`, [id, powerOfAttorney]);
}

export async function setAssetAppointment(
  db: Db,
  id: string,
  dealKindId: string | null,
  inheritanceOrigin: string | null,
): Promise<void> {
  await db.query(
    `UPDATE client_assets SET deal_kind_id = $2, inheritance_origin = $3 WHERE id = $1`,
    [id, dealKindId, inheritanceOrigin],
  );
}

export async function forgetAsset(db: Db, assetId: string): Promise<boolean> {
  const found = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE id = $1`, [assetId]);
  if (!found[0]) return false;
  const deals = await queryRows<{ id: string }>(db, `SELECT id FROM deals WHERE asset_id = $1`, [assetId]);
  const dealIds = deals.map((deal) => deal.id);
  if (dealIds.length > 0) {
    await db.query(`DELETE FROM expected_deals WHERE linked_deal_id = ANY($1::uuid[])`, [dealIds]);
    await db.query(
      `DELETE FROM commission_lines WHERE deal_id = ANY($1::uuid[]) AND kind = 'clawback'`,
      [dealIds],
    );
    await db.query(`DELETE FROM commission_lines WHERE deal_id = ANY($1::uuid[])`, [dealIds]);
    await db.query(`DELETE FROM deals WHERE id = ANY($1::uuid[])`, [dealIds]);
  }
  await db.query(`UPDATE tasks SET asset_id = NULL WHERE asset_id = $1`, [assetId]);
  await db.query(`DELETE FROM client_asset_balances WHERE asset_id = $1`, [assetId]);
  await db.query(`DELETE FROM client_assets WHERE id = $1`, [assetId]);
  return true;
}

export async function patchImportedAsset(
  db: Db,
  id: string,
  input: { trackName: string | null; policyNumber: string | null; depositKind?: DepositKind | null },
): Promise<void> {
  await db.query(
    `UPDATE client_assets
     SET track_name = COALESCE($2, track_name),
         policy_number = COALESCE($3, policy_number),
         deposit_kind = COALESCE($4, deposit_kind)
     WHERE id = $1`,
    [id, input.trackName, input.policyNumber, input.depositKind ?? null],
  );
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
