import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { labels } from '../../../../shared/labels.js';
import { DomainError } from '../../domain/errors.js';
import { closePool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { closeClientAsset } from '../assets/assets.service.js';
import { loadScopeNet } from '../dashboard/dashboard.income.js';
import { jerusalemToday, jerusalemYearMonth, monthBounds } from '../dashboard/dates.js';
import { loadTrailingBook } from '../dashboard/trailingBook.js';
import { absorbDeal } from '../deals/deals.service.js';
import { createClient } from './clients.service.js';
import { clientCommissionSummary } from './clientCommissions.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('client card commissions', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const versionId = randomUUID();
  let savingsId = '';
  let pensionId = '';
  let phoenixId = '';
  let appointmentKindId = '';
  const clientIds: string[] = [];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await ensureRlsTester();
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'טננט עמלות כרטיס')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`, [
        randomUUID(),
        tenantId,
      ]);
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const products = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM products WHERE tenant_id = $1 AND name_he IN ('חיסכון', 'פנסיה')`,
        [tenantId],
      );
      const makers = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הפניקס'`, [
        tenantId,
      ]);
      const kinds = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'מינוי סוכן'`,
        [tenantId],
      );
      savingsId = products.find((row) => row.name_he === 'חיסכון')?.id ?? '';
      pensionId = products.find((row) => row.name_he === 'פנסיה')?.id ?? '';
      phoenixId = makers[0]?.id ?? '';
      appointmentKindId = kinds[0]?.id ?? '';
    });
  }, 60000);

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await withOwnerTenantTransaction(otherTenant, async (db) => {
      await db.query(`DELETE FROM tenants WHERE id = $1`, [otherTenant]);
    }).catch(() => undefined);
    await closePool();
  });

  it('shows dash scope for an existing product and absorbed scope for a gathering', async () => {
    const existing = await createClient(tenantId, {
      fullName: 'לקוח מוצר קיים כרטיס',
      idNumber: '901100001',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'E-CARD-1',
          balanceAgorot: 10_000_000,
          joinedOn: '2024-01-15',
          newGathering: false,
        },
      ],
    });
    const gathering = await createClient(tenantId, {
      fullName: 'לקוח גיוס כרטיס',
      idNumber: '901100002',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'N-CARD-1',
          balanceAgorot: 100_000_000,
          oneTimeDepositAgorot: 100_000_000,
          joinedOn: '2024-06-01',
          newGathering: true,
        },
      ],
    });
    clientIds.push(existing.id, gathering.id);
    const dealId = await withTenantTransaction(tenantId, async (db) => {
      const deals = await queryRows<{ id: string }>(db, `SELECT id FROM deals WHERE client_id = $1`, [gathering.id]);
      return deals[0]!.id;
    });
    await absorbDeal(tenantId, dealId, {}, { absorbedOn: '2024-06-01' });

    const existingCard = await clientCommissionSummary(tenantId, existing.id);
    const gatheringCard = await clientCommissionSummary(tenantId, gathering.id);

    expect(existingCard.rows).toHaveLength(1);
    expect(existingCard.rows[0]?.scopeKind).toBe('dash');
    expect(existingCard.rows[0]?.scopeNote).toContain('מוצר קיים');
    expect(existingCard.rows[0]?.scopeNetAgorot).toBeNull();
    expect(existingCard.rows[0]?.trailingKind).toBe('amount');
    expect(existingCard.rows[0]?.trailingNetAgorot).toBeGreaterThan(0);

    expect(gatheringCard.rows[0]?.scopeKind).toBe('amount');
    expect(gatheringCard.rows[0]?.scopeNetAgorot).toBe(381356);
    expect(gatheringCard.rows[0]?.absorbedDeals).toHaveLength(1);
  }, 60000);

  it('keeps pending deals out of absorbed scope and lists them in details', async () => {
    const client = await createClient(tenantId, {
      fullName: 'לקוח ממתין כרטיס',
      idNumber: '901100003',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'P-CARD-1',
          balanceAgorot: 5_000_000,
          joinedOn: '2024-02-01',
          newGathering: false,
        },
      ],
    });
    clientIds.push(client.id);
    const assetId = await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE client_id = $1`, [client.id]);
      const asset = assets[0]!.id;
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id, asset_id,
           deal_date, expected_amount, expected_gross_scope, expected_net_scope, deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'SAVINGS', $4, (SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש' LIMIT 1), $5,
           '2024-07-01', 100000, 10000, 3813.56, 'SUBMITTED', 'PENDING_INTAKE')`,
        [tenantId, client.id, phoenixId, savingsId, asset],
      );
      return asset;
    });

    const card = await clientCommissionSummary(tenantId, client.id);
    const row = card.rows.find((item) => item.assetId === assetId);
    expect(row?.scopeKind).toBe('dash');
    expect(row?.scopeNote).toContain('ממתינה');
    expect(row?.pendingDeals).toHaveLength(1);
    expect(row?.absorbedDeals).toHaveLength(0);
    expect(card.totals.scopeNetAgorot).toBe(0);
  }, 60000);

  it('sums several absorbed deals on one product and shows an unlinked deal row', async () => {
    const client = await createClient(tenantId, {
      fullName: 'לקוח כמה עסקאות',
      idNumber: '901100004',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'M-CARD-1',
          balanceAgorot: 20_000_000,
          oneTimeDepositAgorot: 100_000_000,
          joinedOn: '2024-06-01',
          newGathering: true,
        },
      ],
    });
    clientIds.push(client.id);
    const firstDealId = await withTenantTransaction(tenantId, async (db) => {
      const deals = await queryRows<{ id: string }>(db, `SELECT id FROM deals WHERE client_id = $1`, [client.id]);
      return deals[0]!.id;
    });
    await absorbDeal(tenantId, firstDealId, {}, { absorbedOn: '2024-06-01' });
    await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE client_id = $1`, [client.id]);
      const asset = assets[0]!.id;
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id, asset_id,
           deal_date, absorbed_on, expected_amount, actual_amount, recognized_gross_scope, recognized_net_scope,
           deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'SAVINGS', $4, (SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש' LIMIT 1), $5,
           '2024-08-01', '2024-08-15', 500000, 500000, 5000, 1906.78, 'ABSORBED', 'MATCHED')`,
        [tenantId, client.id, phoenixId, savingsId, asset],
      );
      const second = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deals WHERE client_id = $1 ORDER BY deal_date DESC LIMIT 1`,
        [client.id],
      );
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, 'scope', 500000, 190678)`,
        [tenantId, second[0]!.id],
      );
      await db.query(
        `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id, asset_id,
           deal_date, absorbed_on, expected_amount, actual_amount, recognized_gross_scope, recognized_net_scope,
           deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'SAVINGS', $4, (SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'כסף חדש' LIMIT 1), NULL,
           '2024-09-01', '2024-09-10', 800000, 800000, 8000, 3050.85, 'ABSORBED', 'MATCHED')`,
        [tenantId, client.id, phoenixId, savingsId],
      );
      const unlinked = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM deals WHERE client_id = $1 AND asset_id IS NULL`,
        [client.id],
      );
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, 'scope', 800000, 305085)`,
        [tenantId, unlinked[0]!.id],
      );
    });

    const card = await clientCommissionSummary(tenantId, client.id);
    const linked = card.rows.find((row) => row.assetId != null);
    const unlinked = card.rows.find((row) => row.unlinked);
    expect(linked?.absorbedDeals.length).toBeGreaterThanOrEqual(2);
    expect(linked?.scopeNetAgorot).toBe((linked?.absorbedDeals ?? []).reduce((sum, deal) => sum + (deal.scopeNetAgorot ?? 0), 0));
    expect(unlinked).toBeTruthy();
    expect(unlinked?.scopeNetAgorot).toBe(305085);
    expect(unlinked?.scopeNote).toContain('בלי מוצר מקושר');
  }, 60000);

  it('shows pension appointment as known zero and excludes closed products from trailing', async () => {
    const pensionClient = await createClient(tenantId, {
      fullName: 'לקוח פנסיה מינוי',
      idNumber: '901100005',
      products: [
        {
          institutionId: phoenixId,
          productId: pensionId,
          policyNumber: 'PEN-1',
          balanceAgorot: 50_000_000,
          joinedOn: '2024-03-01',
          newGathering: false,
          dealKindId: appointmentKindId,
        },
      ],
    });
    const closedClient = await createClient(tenantId, {
      fullName: 'לקוח מוצר סגור',
      idNumber: '901100006',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'CL-1',
          balanceAgorot: 10_000_000,
          joinedOn: '2023-01-01',
          newGathering: false,
        },
      ],
    });
    clientIds.push(pensionClient.id, closedClient.id);
    const closedAsset = await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE client_id = $1`, [closedClient.id]);
      return assets[0]!.id;
    });
    await closeClientAsset(tenantId, closedAsset, '2024-01-01');

    const pensionCard = await clientCommissionSummary(tenantId, pensionClient.id);
    expect(pensionCard.rows[0]?.trailingKind).toBe('zero');
    expect(pensionCard.rows[0]?.trailingNetAgorot).toBe(0);
    expect(pensionCard.rows[0]?.trailingNote).toBe(labels.pensionAppointmentNote);
    expect(pensionCard.rows[0]?.scopeKind).toBe('zero');
    expect(pensionCard.rows[0]?.scopeNote).toBe(labels.pensionAppointmentNote);

    const closedCard = await clientCommissionSummary(tenantId, closedClient.id);
    expect(closedCard.rows[0]?.trailingKind).toBe('dash');
    expect(closedCard.rows[0]?.trailingNote).toBe(labels.clientCard.closedNoTrailing);
  }, 60000);

  it('matches dashboard trailing and absorbed scope across several mixed clients', async () => {
    const mixedA = await createClient(tenantId, {
      fullName: 'לקוח פריטט א',
      idNumber: '901100101',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'PARITY-A1',
          balanceAgorot: 25_000_000,
          joinedOn: '2024-01-10',
          newGathering: false,
        },
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'PARITY-A2',
          balanceAgorot: 80_000_000,
          oneTimeDepositAgorot: 80_000_000,
          joinedOn: '2024-05-01',
          newGathering: true,
        },
      ],
    });
    const mixedB = await createClient(tenantId, {
      fullName: 'לקוח פריטט ב',
      idNumber: '901100102',
      products: [
        {
          institutionId: phoenixId,
          productId: pensionId,
          policyNumber: 'PARITY-B1',
          balanceAgorot: 40_000_000,
          joinedOn: '2024-02-01',
          newGathering: false,
          dealKindId: appointmentKindId,
        },
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'PARITY-B2',
          balanceAgorot: 12_000_000,
          joinedOn: '2023-11-01',
          newGathering: false,
        },
      ],
    });
    clientIds.push(mixedA.id, mixedB.id);
    const gatherDeal = await withTenantTransaction(tenantId, async (db) => {
      const deals = await queryRows<{ id: string }>(db, `SELECT id FROM deals WHERE client_id = $1`, [mixedA.id]);
      return deals[0]!.id;
    });
    await absorbDeal(tenantId, gatherDeal, {}, { absorbedOn: '2024-05-15' });

    const { year, month } = jerusalemYearMonth();
    const bounds = monthBounds(year, month);
    const periodStart = '2024-01-01';
    const periodEnd = '2030-01-01';

    const dashboard = await withTenantTransaction(tenantId, async (db) => {
      const book = await loadTrailingBook(db, bounds.start, bounds.end);
      const scope = await loadScopeNet(db, periodStart, periodEnd);
      const clients = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM clients WHERE tenant_id = $1 AND archived_at IS NULL AND merged_into_client_id IS NULL`,
        [tenantId],
      );
      return { book, scope, clients: clients.map((row) => row.id) };
    });

    expect(dashboard.clients.length).toBeGreaterThanOrEqual(2);

    let trailingSum = 0;
    let scopeSum = 0;
    for (const id of dashboard.clients) {
      const card = await clientCommissionSummary(tenantId, id);
      trailingSum += card.totals.trailingNetAgorot;
      const periodCard = await clientCommissionSummary(tenantId, id, { from: periodStart, to: periodEnd });
      scopeSum += periodCard.totals.scopeNetAgorot;
    }

    expect(trailingSum).toBe(dashboard.book.monthlyNetAgorot);
    expect(scopeSum / 100).toBeCloseTo(dashboard.scope.scopeNet, 2);

    const cardA = await clientCommissionSummary(tenantId, mixedA.id);
    expect(cardA.rows.length).toBeGreaterThanOrEqual(2);
    expect(cardA.rows.some((row) => row.scopeKind === 'amount')).toBe(true);
    expect(cardA.rows.some((row) => row.scopeKind === 'dash')).toBe(true);
    const cardB = await clientCommissionSummary(tenantId, mixedB.id);
    expect(cardB.rows.some((row) => row.trailingNote === labels.pensionAppointmentNote)).toBe(true);
  }, 120000);

  it('matches dashboard when an absorbed deal has only voided scope lines', async () => {
    const client = await createClient(tenantId, {
      fullName: 'לקוח שורות מבוטלות',
      idNumber: '901100201',
      products: [
        {
          institutionId: phoenixId,
          productId: savingsId,
          policyNumber: 'VOID-1',
          balanceAgorot: 9_000_000,
          joinedOn: '2024-04-01',
          newGathering: false,
        },
      ],
    });
    clientIds.push(client.id);
    const dealId = await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE client_id = $1`, [client.id]);
      const id = randomUUID();
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id, asset_id,
           deal_date, absorbed_on, expected_amount, actual_amount, recognized_gross_scope, recognized_net_scope,
           deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, $4, 'SAVINGS', $5,
           (SELECT id FROM deal_kinds WHERE tenant_id = $2 AND name_he = 'כסף חדש' LIMIT 1), $6,
           '2024-04-10', '2024-04-20', 800000, 800000, 8000, 3050.85, 'ABSORBED', 'MATCHED')`,
        [id, tenantId, client.id, phoenixId, savingsId, assets[0]!.id],
      );
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot, voided_at)
         VALUES ($1, $2, 'scope', 800000, 305085, now())`,
        [tenantId, id],
      );
      return id;
    });

    const periodStart = '2024-04-01';
    const periodEnd = '2024-05-01';
    const card = await clientCommissionSummary(tenantId, client.id, { from: periodStart, to: periodEnd });
    const dashboard = await withTenantTransaction(tenantId, async (db) => loadScopeNet(db, periodStart, periodEnd));
    const row = card.rows.find((item) => item.absorbedDeals.some((deal) => deal.dealId === dealId));
    // Same SQL shape as the dashboard: ignore voided lines, then fall back to recognized_net_scope.
    expect(row?.scopeNetAgorot).toBe(305085);
    expect(card.totals.scopeNetAgorot).toBe(305085);
    expect(dashboard.scopeNet).toBeCloseTo(3050.85, 2);
  }, 60000);

  it('agrees with the dashboard when a pension deal kind differs from the holding kind', async () => {
    const client = await createClient(tenantId, {
      fullName: 'לקוח פנסיה סוגים שונים',
      idNumber: '901100301',
      products: [
        {
          institutionId: phoenixId,
          productId: pensionId,
          policyNumber: 'PEN-MIX',
          balanceAgorot: 30_000_000,
          joinedOn: '2024-03-01',
          newGathering: false,
        },
      ],
    });
    clientIds.push(client.id);
    const { year, month } = jerusalemYearMonth();
    const bounds = monthBounds(year, month);
    const scopeStart = '2023-03-01';
    const scopeEnd = '2023-04-01';
    const read = () =>
      withTenantTransaction(tenantId, async (db) => ({
        trailing: (await loadTrailingBook(db, bounds.start, bounds.end)).monthlyNetAgorot,
        scope: (await loadScopeNet(db, scopeStart, scopeEnd)).scopeNet,
      }));
    const cardTrailing = async () => {
      const ids = await withTenantTransaction(tenantId, (db) =>
        queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE tenant_id = $1`, [tenantId]),
      );
      let sum = 0;
      for (const { id } of ids) sum += (await clientCommissionSummary(tenantId, id)).totals.trailingNetAgorot;
      return sum;
    };
    await withTenantTransaction(tenantId, async (db) => {
      const assets = await queryRows<{ id: string }>(db, `SELECT id FROM client_assets WHERE client_id = $1`, [client.id]);
      const insert = `INSERT INTO deals (
           tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id, asset_id,
           deal_date, absorbed_on, expected_amount, actual_amount, recognized_gross_scope, recognized_net_scope,
           deal_status, reconciliation_status
         ) VALUES ($1, $2, $3, 'PENSION', $4, (SELECT id FROM deal_kinds WHERE tenant_id = $1 AND name_he = $5), $6,
           $7, '2023-03-15', 100000, 100000, $8, $9, 'ABSORBED', 'MATCHED')`;
      const base = [tenantId, client.id, phoenixId, pensionId];
      await db.query(insert, [...base, 'מינוי סוכן', assets[0]!.id, '2023-03-01', 0, 0]);
      await db.query(insert, [...base, 'כסף חדש', assets[0]!.id, '2023-03-02', 1000, 381.36]);
      await db.query(insert, [...base, 'כסף חדש', null, '2023-03-03', 2000, 762.71]);
    });

    const dashboard = await read();
    const card = await clientCommissionSummary(tenantId, client.id, { from: scopeStart, to: scopeEnd });
    const linked = card.rows.find((row) => !row.unlinked);
    const unlinked = card.rows.find((row) => row.unlinked);
    expect(linked?.scopeNetAgorot).toBe(38136);
    expect(linked?.scopeKind).toBe('amount');
    expect(unlinked?.scopeNetAgorot).toBe(76271);
    expect(unlinked?.scopeNote).toBe(labels.clientCard.unlinkedDeal);
    expect(unlinked?.scopeHelp).toContain('762.71');
    expect(card.totals.scopeNetAgorot / 100).toBeCloseTo(dashboard.scope, 2);
    expect(linked?.trailingNote).not.toBe(labels.pensionAppointmentNote);
    expect(await cardTrailing()).toBe(dashboard.trailing);
  }, 120000);

  it('hides another tenant client commission summary', async () => {
    await withOwnerTenantTransaction(otherTenant, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'טננט אחר עמלות') ON CONFLICT DO NOTHING`, [otherTenant]);
    });
    const own = clientIds[0];
    expect(own).toBeTruthy();
    await expect(clientCommissionSummary(otherTenant, own!)).rejects.toBeInstanceOf(DomainError);
  }, 30000);

  it('keeps the scope oracles 3,050.85 and 3,813.56 on card figures', async () => {
    const card = await clientCommissionSummary(tenantId, clientIds[1]!);
    expect(card.rows.some((row) => row.scopeNetAgorot === 381356)).toBe(true);
    const multi = await withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE full_name = 'לקוח כמה עסקאות'`);
      return rows[0]?.id;
    });
    const multiCard = await clientCommissionSummary(tenantId, multi!);
    expect(multiCard.rows.some((row) => row.scopeNetAgorot === 305085)).toBe(true);
    expect(jerusalemToday().length).toBe(10);
  }, 30000);
});
