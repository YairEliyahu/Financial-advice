import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../app/createApp.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction , withOwnerTenantTransaction } from '../../db/transaction.js';
import { hashPassword } from '../auth/password.js';
import { addMonths } from './deals.quote.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('phase 4 deal api', () => {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const clientId = randomUUID();
  const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const app = createApp();
  const cookie = `sl_session=${sessionId}`;

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rule_decisions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM partner_split_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clawback_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_legacy_codes WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM product_variants WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM deal_kinds WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_sources WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_statuses WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM institution_types WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM sessions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('snapshots a quote, ignores a later version, records a receipt, and claws back once', async () => {
    const passwordHash = await hashPassword('phase4-test-password');
    const year = 2300 + Math.floor(Math.random() * 400);
    const validFrom = `${year}-01-01`;
    const dealDate = `${year}-01-15`;
    const laterFrom = `${year}-06-01`;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name, clawback_enabled) VALUES ($1, 'פיילוט עסקאות', true)`, [tenantId]);
      await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
        userId,
        tenantId,
        phone,
        passwordHash,
      ]);
      await db.query(`INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`, [
        sessionId,
        userId,
        tenantId,
      ]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, $3::date, 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId, validFrom],
      );
      for (const maker of [
        ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
        ['הפניקס', 'INSURANCE'],
        ['כלל', 'INSURANCE'],
        ['הכשרה', 'INSURANCE'],
      ] as const) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), tenantId, maker[0], maker[1]],
        );
      }
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'נועה ברק', 'נועה ברק', 'ACTIVE')`,
        [clientId, tenantId],
      );
    });

    const catalog = await withTenantTransaction(tenantId, async (db) => {
      const products = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM products WHERE tenant_id = $1`,
        [tenantId],
      );
      const makers = await queryRows<{ id: string; name_he: string; institution_type_id: string | null }>(
        db,
        `SELECT id, name_he, institution_type_id FROM manufacturers WHERE tenant_id = $1`,
        [tenantId],
      );
      const kinds = await queryRows<{ id: string; name_he: string; counts_as_raise: boolean }>(
        db,
        `SELECT id, name_he, counts_as_raise FROM deal_kinds WHERE tenant_id = $1`,
        [tenantId],
      );
      const decisions = await queryRows<{ decision_key: string; status: string; value: string | null }>(
        db,
        `SELECT decision_key, status, value FROM rule_decisions WHERE tenant_id = $1`,
        [tenantId],
      );
      const rates = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM rate_rules WHERE tenant_id = $1`,
        [tenantId],
      );
      return { products, makers, kinds, decisions, rates: rates[0]?.count ?? 0 };
    });
    expect(catalog.rates, JSON.stringify(catalog)).toBeGreaterThan(0);
    const savings = catalog.products.find((item) => item.name_he === 'חיסכון');
    const phoenix = catalog.makers.find((item) => item.name_he === 'הפניקס');
    const internal = catalog.kinds.find((item) => item.name_he === 'ניוד פנימי');
    const base = catalog.decisions.find((item) => item.decision_key === 'clawback_base');
    expect(savings && phoenix && internal).toBeTruthy();
    expect(base).toMatchObject({ status: 'open', value: 'gross_incl_vat' });

    const created = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({
        clientId,
        manufacturerId: phoenix?.id,
        productId: savings?.id,
        dealKindId: internal?.id,
        dealDate,
        expectedAmount: '1000000',
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.deal.countsAsRaise).toBe(false);
    expect(created.body.deal.legacy).toBe(false);
    expect(created.body.deal.calculationSnapshot.amounts.scopeGrossAgorot).toBe('1000000');
    expect(created.body.deal.breakdown.map((line: { text: string }) => line.text).join('\n')).toContain('3,813.56');
    const snapshot = created.body.deal.calculationSnapshot;
    const dealId = created.body.deal.id as string;

    await withTenantTransaction(tenantId, async (db) => {
      const versionId = randomUUID();
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, $3::date, 0.18, 0.10, 0.50)`,
        [versionId, tenantId, laterFrom],
      );
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency
         ) VALUES ($1, $2, $3, 'scope', 'per_million', 99000, 'aum', 'one_time')`,
        [tenantId, versionId, savings?.id],
      );
    });
    const listed = await request(app).get('/api/deals').set('Cookie', cookie);
    const stored = listed.body.deals.find((deal: { id: string }) => deal.id === dealId);
    expect(stored.calculationSnapshot).toEqual(snapshot);
    expect(stored.explanations.scope).toBe(created.body.deal.explanations.scope);
    expect(stored.explanations.scope).toContain('3,813.56');
    expect(stored.explanations.scope).not.toContain('99,000');

    await withTenantTransaction(tenantId, async (db) => {
      const trapId = randomUUID();
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.20, 0.50)`,
        [trapId, tenantId],
      );
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency
         ) VALUES ($1, $2, $3, 'scope', 'per_million', 99000, 'aum', 'one_time')`,
        [tenantId, trapId, savings?.id],
      );
    });
    const absorbed = await request(app)
      .post(`/api/deals/${dealId}/absorb`)
      .set('Cookie', cookie)
      .send({ actualAmount: '1000000' });
    expect(absorbed.status, JSON.stringify(absorbed.body)).toBe(200);
    expect(absorbed.body.deal.calculationSnapshot.versionId).toBe(snapshot.versionId);
    expect(absorbed.body.deal.calculationSnapshot.amounts.scopeGrossAgorot).toBe('1000000');
    expect(absorbed.body.deal.explanations.scope).toContain('10%');
    expect(absorbed.body.deal.explanations.scope).toContain('3,813.56');
    expect(absorbed.body.deal.explanations.scope).not.toContain('20%');
    expect(absorbed.body.deal.legacy).toBe(false);

    const receipt = await request(app).patch(`/api/deals/${dealId}/receipt`).set('Cookie', cookie).send({ receivedAgorot: '250000' });
    expect(receipt.status).toBe(200);
    expect(receipt.body.deal.remainingAgorot).toBe('750000');

    const left = await request(app)
      .post(`/api/deals/${dealId}/client-left`)
      .set('Cookie', cookie)
      .send({ leftOn: `${year}-12-15` });
    expect(left.status).toBe(200);
    expect(left.body.applied).toBe(true);
    expect(left.body.line.amountAgorot).toBe('-1000000');
    expect(left.body.line.sourceLineId).toBeTruthy();
    const again = await request(app)
      .post(`/api/deals/${dealId}/client-left`)
      .set('Cookie', cookie)
      .send({ leftOn: `${year}-12-15` });
    expect(again.body.line.id).toBe(left.body.line.id);
    const clawbacks = await withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM commission_lines WHERE deal_id = $1 AND kind = 'clawback'`,
        [dealId],
      );
      const trailing = await queryRows<{ amount_agorot: string }>(
        db,
        `SELECT amount_agorot::text FROM commission_lines WHERE deal_id = $1 AND kind = 'trailing'`,
        [dealId],
      );
      return { count: rows[0]?.count ?? 0, trailing: trailing[0]?.amount_agorot ?? null };
    });
    expect(clawbacks.count).toBe(1);
    expect(clawbacks.trailing).not.toBeNull();

    const later = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({
        clientId,
        manufacturerId: phoenix?.id,
        productId: savings?.id,
        dealDate,
        expectedAmount: '1000000',
      });
    expect(later.status, JSON.stringify(later.body)).toBe(201);
    const laterId = later.body.deal.id as string;
    const noClawback = await request(app)
      .post(`/api/deals/${laterId}/client-left`)
      .set('Cookie', cookie)
      .send({ leftOn: addMonths(dealDate, 12) });
    expect(noClawback.body.applied).toBe(false);
    expect(noClawback.body.line).toBeNull();

    const legacyId = randomUUID();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, deal_date, expected_amount,
           expected_gross_scope, expected_net_scope, expected_gross_monthly_ongoing,
           recognized_gross_scope, recognized_net_scope, deal_status, reconciliation_status, absorbed_on, actual_amount
         ) VALUES (
           $1, $2, $3, $4, 'SAVINGS', '2023-05-01', 1000, 14000, 5338.98, 100,
           14000, 5338.98, 'ABSORBED', 'PENDING_REVIEW', '2023-05-02', 1000
         )`,
        [legacyId, tenantId, clientId, phoenix?.id],
      );
    });
    const legacyList = await request(app).get('/api/deals').set('Cookie', cookie);
    const legacy = legacyList.body.deals.find((deal: { id: string }) => deal.id === legacyId);
    expect(legacy.legacy).toBe(true);
    expect(legacy.calculationSnapshot).toBeNull();
    expect(legacy.explanations.scope).toBe('עסקה ישנה – החישוב נשמר לפני מנגנון ההסבר');
    expect(legacy.breakdown.map((line: { text: string }) => line.text).join('\n')).toContain('5,338.98');
    const reconciled = await request(app)
      .post(`/api/deals/${legacyId}/reconciliation`)
      .set('Cookie', cookie)
      .send({ status: 'MATCHED' });
    expect(reconciled.status).toBe(200);
    expect(reconciled.body.deal.legacy).toBe(true);
    expect(reconciled.body.deal.reconciliationStatus).toBe('MATCHED');
  }, 90000);
});
