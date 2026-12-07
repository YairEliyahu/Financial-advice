import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { annualPaymentOnceValue, phoenixMergedValue } from '../../../../shared/labels.js';
import { closePool, getPool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { idNumberBlindIndex } from '../clients/idNumber.js';
import { findManufacturerByName } from '../manufacturers/manufacturers.model.js';
import { loadAnnualForecast } from '../forecast/forecast.js';
import * as clientsService from '../clients/clients.service.js';
import { applyLiorAnswers } from './liorAnswers.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();
const today = '2026-11-30';

describe('client search sql', () => {
  it('matches a national ID by blind index and does not decrypt in the query', () => {
    const source = readFileSync(new URL('../clients/clients.model.ts', import.meta.url), 'utf8');
    const list = source.slice(source.indexOf('function listWhere'), source.indexOf('export async function listClients'));
    expect(list).toContain('id_number_hash');
    expect(list).not.toMatch(/decrypt|id_number_ciphertext|id_number_iv/);
  });
});

describe.skipIf(!databaseUrl)('Lior answers on a tenant database', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    for (const tenant of [tenantId, otherTenant]) {
      await withOwnerTenantTransaction(tenant, async (db) => {
        await db.query(`DELETE FROM manufacturer_aliases WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM tasks WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM task_kinds WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM tenants WHERE id = $1`, [tenant]);
      }).catch(() => undefined);
    }
    await closePool();
  });

  it('opens a new version, keeps the old snapshot, merges phoenix, and searches by name or ID', async () => {
    if (!process.env.ID_ENCRYPTION_KEY) {
      process.env.ID_ENCRYPTION_KEY = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';
    }
    const versionId = randomUUID();
    const dealId = randomUUID();
    const clientId = randomUUID();
    const excellenceId = randomUUID();
    const snapshot = { versionId, amounts: { scopeGrossAgorot: '900000' }, note: 'ישן' };

    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'ליאור')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      for (const [name, type] of [
        ['הפניקס', 'INSURANCE'],
        ['אקסלנס', 'INSURANCE'],
        ['הכשרה', 'INSURANCE'],
        ['כלל', 'INSURANCE'],
        ['מגדל', null],
        ['מגדל שוקי הון', null],
      ] as const) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type)
           VALUES ($1, $2, $3, $4)`,
          [name === 'אקסלנס' ? excellenceId : randomUUID(), tenantId, name, type],
        );
      }
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח ישן', 'לקוח ישן', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_date,
           expected_amount, expected_gross_scope, expected_net_scope, expected_gross_monthly_ongoing,
           deal_status, reconciliation_status, agreement_version_id, calculation_snapshot
         ) VALUES (
           $1, $2, $3, $4, 'SAVINGS', '2024-03-15',
           1000000, 9000, 3432.20, 0,
           'ABSORBED', 'MATCHED', $5, $6::jsonb
         )`,
        [dealId, tenantId, clientId, excellenceId, versionId, JSON.stringify(snapshot)],
      );
      const product = await db.query<{ id: string }>(`SELECT id FROM products WHERE name_he = 'חיסכון' LIMIT 1`);
      await db.query(
        `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
         VALUES ($1, $2, $3, $4, true, '2024-01-01')`,
        [tenantId, clientId, product.rows[0]!.id, excellenceId],
      );
    });

    const report = await withTenantTransaction(tenantId, (db) => applyLiorAnswers(db, tenantId, today));
    expect(report.snapshots.unchanged).toBe(true);
    expect(report.previousVersion?.validTo).toBe('2026-11-29');
    expect(Number(report.previousVersion?.hachsharaRate)).toBe(9000);
    expect(report.previousVersion?.hachsharaPending).toBe(true);
    expect(report.openVersion?.validFrom).toBe(today);
    expect(Number(report.openVersion?.hachsharaRate)).toBe(8000);
    expect(report.openVersion?.hachsharaPending).toBe(false);
    expect(report.openVersion?.successFeeActive).toBe(0);
    expect(report.openVersion?.hedgeRulesActive).toBe(0);
    expect(report.decisions.annualPaymentMonth).toBe(annualPaymentOnceValue);
    expect(report.decisions.phoenixEntity).toBe(phoenixMergedValue);
    expect(report.decisions.migdalEntity).toBeNull();
    expect(report.migdalSeparate).toBe(true);
    expect(report.clawbackEnabled).toBe(false);
    expect(report.hedgeVariantActive).toBe(false);
    expect(report.merge.excellenceFound).toBe(true);
    expect(report.merge.deals).toBe(1);
    expect(report.merge.assets).toBe(1);

    await withTenantTransaction(tenantId, async (db) => {
      const deal = await queryRows<{ agreement_version_id: string; calculation_snapshot: { note: string }; manufacturer_id: string }>(
        db,
        `SELECT agreement_version_id::text, calculation_snapshot, manufacturer_id::text FROM deals WHERE id = $1`,
        [dealId],
      );
      expect(deal[0]?.agreement_version_id).toBe(versionId);
      expect(deal[0]?.calculation_snapshot.note).toBe('ישן');
      const phoenix = await findManufacturerByName(db, 'הפניקס');
      const alias = await findManufacturerByName(db, 'אקסלנס');
      expect(alias?.id).toBe(phoenix?.id);
      expect(deal[0]?.manufacturer_id).toBe(phoenix?.id);
      const migdal = await queryRows<{ name_he: string; merged_into_manufacturer_id: string | null }>(
        db,
        `SELECT name_he, merged_into_manufacturer_id FROM manufacturers WHERE tenant_id = $1 AND name_he IN ('מגדל', 'מגדל שוקי הון') ORDER BY name_he`,
        [tenantId],
      );
      expect(migdal).toHaveLength(2);
      expect(migdal.every((row) => row.merged_into_manufacturer_id == null)).toBe(true);

      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, 'scope', 800000, 305085), ($1, $2, 'trailing', 400000, 338983)`,
        [tenantId, dealId],
      );
      await db.query(`UPDATE deals SET deal_date = '2026-06-01', calculation_snapshot = $2::jsonb WHERE id = $1`, [
        dealId,
        JSON.stringify({ ...snapshot, amounts: { ...snapshot.amounts, ongoingAnnualGrossAgorot: '200000' } }),
      ]);
      const forecast = await loadAnnualForecast(db, 2026);
      expect(forecast.rows).toHaveLength(1);
      expect(forecast.rows[0]?.scopeNetAgorot).toBe('305085');
      expect(forecast.rows[0]?.trailingNetAgorot).toBe('338983');
      expect(BigInt(forecast.rows[0]?.ongoingGrossAgorot ?? '0')).toBe(200000n);
      expect(BigInt(forecast.totals.totalNetAgorot)).toBe(
        305085n + 338983n + BigInt(forecast.rows[0]?.ongoingNetAgorot ?? '0'),
      );
      expect(BigInt(forecast.rows[0]?.ongoingNetAgorot ?? '0')).toBeGreaterThan(0n);
    });

    const named = await clientsService.createClient(tenantId, { fullName: 'רותי חיפוש', idNumber: '123456782' });
    const byName = await clientsService.listClients(tenantId, { q: 'רותי' });
    expect(byName.clients.map((client) => client.fullName)).toEqual(['רותי חיפוש']);
    const byId = await clientsService.listClients(tenantId, { q: '123456782' });
    expect(byId.clients.map((client) => client.id)).toEqual([named.id]);
    const partial = await clientsService.listClients(tenantId, { q: '12345' });
    expect(partial.clients.map((client) => client.id)).not.toContain(named.id);
    const hashed = idNumberBlindIndex('123456782');
    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ id_number_hash: string; id_number_ciphertext: string }>(
        db,
        `SELECT id_number_hash, id_number_ciphertext FROM clients WHERE id = $1`,
        [named.id],
      ),
    );
    expect(stored[0]?.id_number_hash).toBe(hashed);
    expect(stored[0]?.id_number_ciphertext).not.toContain('123456782');

    const chips = await clientsService.listClients(tenantId, {});
    const phoenixChip = chips.manufacturers.find((item) => item.nameHe === 'הפניקס');
    expect(phoenixChip?.count).toBe(1);
    expect(chips.manufacturers.some((item) => item.nameHe === 'אקסלנס')).toBe(false);
    const filtered = await clientsService.listClients(tenantId, { manufacturerId: phoenixChip?.id });
    expect(filtered.clients.map((client) => client.fullName)).toContain('לקוח ישן');
    expect(filtered.allCount).toBeGreaterThanOrEqual(filtered.total);

    await ensureRlsTester(getPool());
    const hashedVisible = await withTenantTransaction(tenantId, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const rows = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM clients WHERE id_number_hash = $1`,
        [hashed],
      );
      return rows[0]?.count ?? 0;
    });
    expect(hashedVisible).toBe(1);
    const hidden = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const clients = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM clients WHERE id_number_hash = $1 OR full_name ILIKE '%' || $2 || '%'`,
        [hashed, 'רותי'],
      );
      const aliases = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM manufacturer_aliases`);
      const makers = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM manufacturers WHERE name_he = 'הפניקס'`,
      );
      return {
        clients: clients[0]?.count ?? 0,
        aliases: aliases[0]?.count ?? 0,
        makers: makers[0]?.count ?? 0,
      };
    });
    expect(hidden).toEqual({ clients: 0, aliases: 0, makers: 0 });
  });
});
