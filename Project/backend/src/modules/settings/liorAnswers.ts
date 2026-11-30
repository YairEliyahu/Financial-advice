import { annualPaymentOnceValue, phoenixMergedValue } from '../../../../shared/labels.js';
import { toNumber } from '../../db/numbers.js';
import type { Db } from '../../db/transaction.js';
import { queryRows } from '../../db/transaction.js';
import * as agreementsModel from '../agreements/agreements.model.js';
import { decryptIdNumber, idNumberBlindIndex } from '../clients/idNumber.js';
import { copySettingsVersion } from './settings.model.js';

export const PILOT_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const HEDGE_VARIANT = 'קרן גידור בנאמנות';
const PHOENIX = 'הפניקס';
const EXCELLENCE = 'אקסלנס';

export interface LiorReport {
  alreadyApplied: boolean;
  today: string;
  previousVersion: { id: string; validFrom: string; validTo: string | null; hachsharaRate: string | null; hachsharaPending: boolean | null } | null;
  openVersion: { id: string; validFrom: string; validTo: string | null; hachsharaRate: string | null; hachsharaPending: boolean | null; successFeeActive: number; hedgeRulesActive: number } | null;
  decisions: { annualPaymentMonth: string | null; phoenixEntity: string | null; migdalEntity: string | null };
  clawbackEnabled: boolean;
  hedgeVariantActive: boolean | null;
  merge: { excellenceFound: boolean; deals: number; assets: number; rateRules: number; duplicateRateRulesRemoved: number; alias: boolean };
  migdalSeparate: boolean;
  hashesUpdated: number;
  snapshots: { count: number; unchanged: boolean };
}

function dayBefore(isoDate: string): string {
  const [yearText, monthText, dayText] = isoDate.split('-');
  const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

async function hachsharaRate(db: Db, versionId: string): Promise<{ rate: string | null; pending: boolean | null }> {
  const rows = await queryRows<{ rate_value: string | null; pending_confirmation: boolean }>(
    db,
    `SELECT r.rate_value::text, r.pending_confirmation
     FROM rate_rules r
     JOIN products p ON p.id = r.product_id AND p.name_he = 'חיסכון'
     JOIN manufacturers m ON m.id = r.institution_id AND m.name_he = 'הכשרה'
     WHERE r.agreement_version_id = $1
       AND r.kind = 'scope'
       AND r.variant_id IS NULL
     LIMIT 1`,
    [versionId],
  );
  return { rate: rows[0]?.rate_value ?? null, pending: rows[0]?.pending_confirmation ?? null };
}

async function snapshotFingerprint(db: Db, tenantId: string): Promise<string> {
  const rows = await queryRows<{ fingerprint: string }>(
    db,
    `SELECT COALESCE(string_agg(id::text || ':' || agreement_version_id::text || ':' || COALESCE(calculation_snapshot::text, ''), '|' ORDER BY id), '') AS fingerprint
     FROM deals
     WHERE tenant_id = $1`,
    [tenantId],
  );
  return rows[0]?.fingerprint ?? '';
}

async function openVersionForTenant(db: Db, tenantId: string) {
  const rows = await queryRows<{
    id: string;
    valid_from: string;
    vat_rate: string;
    hq_overhead_rate: string;
    partner_split_rate: string;
    meeting_quota: number;
    meeting_cost: string;
    vehicle_credit: string;
  }>(
    db,
    `SELECT id::text, valid_from::text, vat_rate::text, hq_overhead_rate::text, partner_split_rate::text,
            meeting_quota, meeting_cost::text, vehicle_credit::text
     FROM agreement_versions
     WHERE tenant_id = $1 AND valid_to IS NULL
     ORDER BY valid_from DESC
     LIMIT 1`,
    [tenantId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    validFrom: row.valid_from.slice(0, 10),
    vatRate: toNumber(row.vat_rate),
    hqOverheadRate: toNumber(row.hq_overhead_rate),
    partnerSplitRate: toNumber(row.partner_split_rate),
    meetingQuota: Number(row.meeting_quota),
    meetingCost: toNumber(row.meeting_cost),
    vehicleCredit: toNumber(row.vehicle_credit),
  };
}

export async function applyLiorAnswers(db: Db, tenantId: string, today: string): Promise<LiorReport> {
  const beforeSnapshots = await snapshotFingerprint(db, tenantId);
  const beforeVersions = await queryRows<{ id: string }>(db, `SELECT id FROM agreement_versions`);
  await db.query(`UPDATE tenants SET clawback_enabled = false WHERE id = $1`, [tenantId]);

  const makers = await queryRows<{ id: string; name_he: string; merged_into_manufacturer_id: string | null }>(
    db,
    `SELECT id, name_he, merged_into_manufacturer_id FROM manufacturers
     WHERE tenant_id = $3 AND name_he IN ($1, $2, 'מגדל', 'מגדל שוקי הון')`,
    [PHOENIX, EXCELLENCE, tenantId],
  );
  const phoenix = makers.find((row) => row.name_he === PHOENIX && row.merged_into_manufacturer_id == null) ?? makers.find((row) => row.name_he === PHOENIX);
  const excellence = makers.find((row) => row.name_he === EXCELLENCE);
  const migdal = makers.some((row) => row.name_he === 'מגדל');
  const migdalMarkets = makers.some((row) => row.name_he === 'מגדל שוקי הון');
  const merge = { excellenceFound: Boolean(excellence), deals: 0, assets: 0, rateRules: 0, duplicateRateRulesRemoved: 0, alias: false };

  if (phoenix && excellence && excellence.id !== phoenix.id && excellence.merged_into_manufacturer_id !== phoenix.id) {
    const references = await queryRows<{ table_name: string; column_name: string }>(
      db,
      `SELECT src.relname AS table_name, att.attname AS column_name
       FROM pg_constraint con
       JOIN pg_class src ON src.oid = con.conrelid
       JOIN pg_namespace nsp ON nsp.oid = src.relnamespace
       JOIN pg_class dst ON dst.oid = con.confrelid
       JOIN unnest(con.conkey) WITH ORDINALITY AS cols(attnum, ord) ON true
       JOIN pg_attribute att ON att.attrelid = src.oid AND att.attnum = cols.attnum
       WHERE con.contype = 'f'
         AND dst.relname = 'manufacturers'
         AND nsp.nspname = 'public'
         AND NOT (src.relname = 'manufacturers' AND att.attname = 'merged_into_manufacturer_id')`,
    );
    for (const reference of references) {
      if (!/^[a-z_]+$/.test(reference.table_name) || !/^[a-z_]+$/.test(reference.column_name)) continue;
      if (reference.table_name === 'rate_rules' && reference.column_name === 'institution_id') {
        const removed = await queryRows<{ id: string }>(
          db,
          `UPDATE rate_rules AS incoming
           SET active = false
           WHERE incoming.institution_id = $1
             AND incoming.tenant_id = $2
             AND EXISTS (
               SELECT 1 FROM rate_rules kept
               WHERE kept.tenant_id = incoming.tenant_id
                 AND kept.agreement_version_id = incoming.agreement_version_id
                 AND kept.product_id = incoming.product_id
                 AND kept.kind = incoming.kind
                 AND COALESCE(kept.variant_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(incoming.variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
                 AND COALESCE(kept.institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(incoming.institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid)
                 AND kept.institution_id = $3
             )
           RETURNING incoming.id`,
          [excellence.id, tenantId, phoenix.id],
        );
        merge.duplicateRateRulesRemoved += removed.length;
        const moved = await queryRows<{ id: string }>(
          db,
          `UPDATE rate_rules AS incoming
           SET institution_id = $3
           WHERE incoming.institution_id = $1
             AND incoming.tenant_id = $2
             AND NOT EXISTS (
               SELECT 1 FROM rate_rules kept
               WHERE kept.tenant_id = incoming.tenant_id
                 AND kept.agreement_version_id = incoming.agreement_version_id
                 AND kept.product_id = incoming.product_id
                 AND kept.kind = incoming.kind
                 AND COALESCE(kept.variant_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(incoming.variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
                 AND COALESCE(kept.institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(incoming.institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid)
                 AND kept.institution_id = $3
             )
           RETURNING incoming.id`,
          [excellence.id, tenantId, phoenix.id],
        );
        merge.rateRules += moved.length;
        continue;
      }
      const hasTenant = await queryRows<{ column_name: string }>(
        db,
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'tenant_id'`,
        [reference.table_name],
      );
      const tenantSql = hasTenant.length > 0 ? ` AND tenant_id = $3` : '';
      const updated = await queryRows<{ id: string }>(
        db,
        `UPDATE ${reference.table_name}
         SET ${reference.column_name} = $2
         WHERE ${reference.column_name} = $1${tenantSql}
         RETURNING ${reference.column_name === 'id' ? reference.column_name : '1'} `,
        hasTenant.length > 0 ? [excellence.id, phoenix.id, tenantId] : [excellence.id, phoenix.id],
      );
      if (reference.table_name === 'deals') merge.deals += updated.length;
      if (reference.table_name === 'client_assets') merge.assets += updated.length;
      if (reference.table_name === 'rate_rules') merge.rateRules += updated.length;
    }
    await db.query(`UPDATE manufacturers SET merged_into_manufacturer_id = $2 WHERE id = $1 AND tenant_id = $3`, [
      excellence.id,
      phoenix.id,
      tenantId,
    ]);
  }

  if (phoenix) {
    const alias = await queryRows<{ id: string }>(
      db,
      `INSERT INTO manufacturer_aliases (tenant_id, manufacturer_id, alias_he)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, alias_he) DO UPDATE SET manufacturer_id = EXCLUDED.manufacturer_id
       RETURNING id`,
      [tenantId, phoenix.id, EXCELLENCE],
    );
    merge.alias = alias.length > 0;
  }

  await db.query(`UPDATE product_variants SET active = false WHERE tenant_id = $1 AND name_he = $2`, [tenantId, HEDGE_VARIANT]);

  const open = await openVersionForTenant(db, tenantId);
  if (!open) {
    throw new Error('NO_AGREEMENT');
  }
  const marker = await hachsharaRate(db, open.id);
  const annual = await queryRows<{ value: string | null }>(
    db,
    `SELECT value FROM rule_decisions WHERE agreement_version_id = $1 AND decision_key = 'annual_payment_month'`,
    [open.id],
  );
  const alreadyApplied =
    open.validFrom === today &&
    Number(marker.rate) === 8000 &&
    marker.pending === false &&
    annual[0]?.value === annualPaymentOnceValue;

  let previousId = open.id;
  let openId = open.id;
  if (!alreadyApplied) {
    if (open.validFrom >= today) {
      throw new Error('VERSION_CONFLICT');
    }
    await agreementsModel.closeVersion(db, open.id, dayBefore(today));
    const created = await agreementsModel.insertVersion(db, tenantId, {
      validFrom: today,
      validTo: null,
      vatRate: open.vatRate,
      hqOverheadRate: open.hqOverheadRate,
      partnerSplitRate: open.partnerSplitRate,
      meetingQuota: open.meetingQuota,
      meetingCost: open.meetingCost,
      vehicleCredit: open.vehicleCredit,
    });
    await agreementsModel.copyRules(db, tenantId, open.id, created.id);
    await copySettingsVersion(db, open.id, created.id);
    openId = created.id;
    await db.query(
      `UPDATE rate_rules r
       SET rate_value = 8000, pending_confirmation = false
       FROM products p, manufacturers m
       WHERE r.agreement_version_id = $1
         AND r.product_id = p.id AND p.name_he = 'חיסכון'
         AND r.institution_id = m.id AND m.name_he = 'הכשרה'
         AND r.kind = 'scope' AND r.variant_id IS NULL`,
      [openId],
    );
    await db.query(`UPDATE rate_rules SET active = false WHERE agreement_version_id = $1 AND kind = 'success_fee'`, [openId]);
    await db.query(
      `UPDATE rate_rules r
       SET active = false
       FROM product_variants v
       WHERE r.agreement_version_id = $1 AND r.variant_id = v.id AND v.name_he = $2`,
      [openId, HEDGE_VARIANT],
    );
    await db.query(
      `UPDATE rule_decisions
       SET status = 'decided', value = $3
       WHERE agreement_version_id = $1 AND decision_key = $2`,
      [openId, 'annual_payment_month', annualPaymentOnceValue],
    );
    await db.query(
      `UPDATE rule_decisions
       SET status = 'decided', value = $3
       WHERE agreement_version_id = $1 AND decision_key = $2`,
      [openId, 'phoenix_entity', phoenixMergedValue],
    );
  }

  const clients = await queryRows<{ id: string; id_number_iv: string; id_number_ciphertext: string; id_number_auth_tag: string }>(
    db,
    `SELECT id, id_number_iv, id_number_ciphertext, id_number_auth_tag
     FROM clients
     WHERE tenant_id = $1
       AND id_number_ciphertext IS NOT NULL AND id_number_iv IS NOT NULL AND id_number_auth_tag IS NOT NULL AND id_number_hash IS NULL`,
    [tenantId],
  );
  let hashesUpdated = 0;
  for (const client of clients) {
    try {
      const plain = decryptIdNumber({
        iv: client.id_number_iv,
        ciphertext: client.id_number_ciphertext,
        authTag: client.id_number_auth_tag,
      });
      const hash = idNumberBlindIndex(plain);
      if (!hash) continue;
      await db.query(`UPDATE clients SET id_number_hash = $2 WHERE id = $1 AND id_number_hash IS NULL`, [client.id, hash]);
      hashesUpdated += 1;
    } catch {
      continue;
    }
  }

  const previous = await queryRows<{ id: string; valid_from: string; valid_to: string | null }>(
    db,
    `SELECT id::text, valid_from::text, valid_to::text FROM agreement_versions WHERE id = $1`,
    [previousId],
  );
  const current = await queryRows<{ id: string; valid_from: string; valid_to: string | null }>(
    db,
    `SELECT id::text, valid_from::text, valid_to::text FROM agreement_versions WHERE id = $1`,
    [openId],
  );
  const previousRate = previous[0] ? await hachsharaRate(db, previous[0].id) : { rate: null, pending: null };
  const openRate = current[0] ? await hachsharaRate(db, current[0].id) : { rate: null, pending: null };
  const counts = await queryRows<{ success_fee: number; hedge: number }>(
    db,
    `SELECT
       count(*) FILTER (WHERE r.kind = 'success_fee' AND r.active)::int AS success_fee,
       count(*) FILTER (WHERE v.name_he = $2 AND r.active)::int AS hedge
     FROM rate_rules r
     LEFT JOIN product_variants v ON v.id = r.variant_id
     WHERE r.agreement_version_id = $1`,
    [openId, HEDGE_VARIANT],
  );
  const decisions = await queryRows<{ decision_key: string; value: string | null }>(
    db,
    `SELECT decision_key, value FROM rule_decisions WHERE agreement_version_id = $1`,
    [openId],
  );
  const decisionValue = (key: string) => decisions.find((row) => row.decision_key === key)?.value ?? null;
  const hedge = await queryRows<{ active: boolean }>(
    db,
    `SELECT active FROM product_variants WHERE tenant_id = $2 AND name_he = $1 LIMIT 1`,
    [HEDGE_VARIANT, tenantId],
  );
  const clawback = await queryRows<{ clawback_enabled: boolean }>(db, `SELECT clawback_enabled FROM tenants WHERE id = $1`, [tenantId]);
  const afterSnapshots = await snapshotFingerprint(db, tenantId);
  void beforeVersions;

  return {
    alreadyApplied,
    today,
    previousVersion: previous[0]
      ? {
          id: previous[0].id,
          validFrom: String(previous[0].valid_from).slice(0, 10),
          validTo: previous[0].valid_to ? String(previous[0].valid_to).slice(0, 10) : null,
          hachsharaRate: previousRate.rate,
          hachsharaPending: previousRate.pending,
        }
      : null,
    openVersion: current[0]
      ? {
          id: current[0].id,
          validFrom: String(current[0].valid_from).slice(0, 10),
          validTo: current[0].valid_to ? String(current[0].valid_to).slice(0, 10) : null,
          hachsharaRate: openRate.rate,
          hachsharaPending: openRate.pending,
          successFeeActive: counts[0]?.success_fee ?? 0,
          hedgeRulesActive: counts[0]?.hedge ?? 0,
        }
      : null,
    decisions: {
      annualPaymentMonth: decisionValue('annual_payment_month'),
      phoenixEntity: decisionValue('phoenix_entity'),
      migdalEntity: decisionValue('migdal_entity'),
    },
    clawbackEnabled: clawback[0]?.clawback_enabled ?? false,
    hedgeVariantActive: hedge[0]?.active ?? null,
    merge,
    migdalSeparate: migdal && migdalMarkets && makers.filter((row) => row.name_he === 'מגדל' || row.name_he === 'מגדל שוקי הון').length >= 2,
    hashesUpdated,
    snapshots: { count: beforeSnapshots === '' ? 0 : beforeSnapshots.split('|').length, unchanged: beforeSnapshots === afterSnapshots },
  };
}
