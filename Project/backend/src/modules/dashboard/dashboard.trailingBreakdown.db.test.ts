import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { hashPassword } from '../auth/password.js';
import { parseDecimal, trailingPocketAgorot } from '../commission/money.js';
import { monthlyTrailingGrossAgorot } from './trailingBook.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('dashboard trailing breakdown', () => {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const password = 'trailing-breakdown-pass';
  const clientId = randomUUID();
  const makerId = randomUUID();
  const savingsId = randomUUID();
  const studyId = randomUUID();
  const portfolioId = randomUUID();
  const versionId = randomUUID();
  const savingsAsset = randomUUID();
  const studyAsset = randomUUID();
  const portfolioAsset = randomUUID();
  const zeroAsset = randomUUID();
  const app = createApp();

  afterAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`DELETE FROM sessions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM users WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM rate_rules WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM agreement_versions WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenantId]);
      await db.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    }).catch(() => undefined);
    await closePool();
  });

  it('returns a per-product trailing breakdown whose sum matches the monthly trailing total', async () => {
    const passwordHash = await hashPassword(password);
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פירוט נפרעים')`, [tenantId]);
      await db.query(`INSERT INTO users (id, tenant_id, phone, password_hash) VALUES ($1, $2, $3, $4)`, [
        userId,
        tenantId,
        phone,
        passwordHash,
      ]);
      await db.query(
        `INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
        [sessionId, userId, tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [makerId, tenantId],
      );
      await db.query(
        `INSERT INTO products (id, tenant_id, name_he) VALUES ($1, $4, 'חיסכון'), ($2, $4, 'השתלמות'), ($3, $4, 'ניהול תיקים')`,
        [savingsId, studyId, portfolioId, tenantId],
      );
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      await db.query(
        `INSERT INTO rate_rules (
           tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value, calculation_base, payment_frequency, trailing_partner_split
         ) VALUES
         ($1, $2, $3, 'trailing', 'percent', 0.004, 'aum', 'monthly', false),
         ($1, $2, $4, 'trailing', 'percent', 0.003, 'aum', 'monthly', false),
         ($1, $2, $5, 'trailing', 'percent', 0.0035, 'aum', 'monthly', true)`,
        [tenantId, versionId, savingsId, studyId, portfolioId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status) VALUES ($1, $2, 'לקוח נפרעים', 'לקוח נפרעים', 'ACTIVE')`,
        [clientId, tenantId],
      );
      await db.query(
        `INSERT INTO client_assets (
           id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on
         ) VALUES
         ($1, $5, $6, $7, $8, true, 'active', '2026-01-01'),
         ($2, $5, $6, $9, $8, true, 'active', '2026-01-01'),
         ($3, $5, $6, $7, $8, true, 'active', '2026-01-01'),
         ($4, $5, $6, $10, $8, true, 'active', '2026-01-01')`,
        [savingsAsset, studyAsset, zeroAsset, portfolioAsset, tenantId, clientId, savingsId, makerId, studyId, portfolioId],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES
         ($1, $2, '2026-11-01', 10000000),
         ($1, $3, '2026-11-01', 5000000),
         ($1, $4, '2026-11-01', 0),
         ($1, $5, '2026-11-01', 89458300)`,
        [tenantId, savingsAsset, studyAsset, zeroAsset, portfolioAsset],
      );
    });

    const cookie = `sl_session=${sessionId}`;
    const response = await request(app).get('/api/dashboard?month=2026-12&range=month').set('Cookie', cookie);
    expect(response.status).toBe(200);
    const trailing = (response.body.board.kpis as Array<{ id: string; value: number }>).find((kpi) => kpi.id === 'trailing');
    expect(trailing).toBeTruthy();
    const lines = response.body.trailingBreakdown as Array<{
      productNameHe: string;
      holdingsCount: number;
      balanceAgorot: number;
      monthlyTrailingAgorot: number;
      effectiveMonthlyPct: number;
    }>;
    expect(Array.isArray(lines)).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
    const sumAgorot = lines.reduce((sum, line) => sum + line.monthlyTrailingAgorot, 0);
    expect(sumAgorot).toBe(Math.round((trailing?.value ?? 0) * 100));
    expect(lines.map((line) => line.productNameHe).sort()).toEqual(['השתלמות', 'חיסכון', 'ניהול תיקים'].sort());
    for (const line of lines) {
      expect(line.holdingsCount).toBeGreaterThan(0);
      expect(line.balanceAgorot).toBeGreaterThan(0);
      expect(line.monthlyTrailingAgorot).toBeGreaterThan(0);
      expect(line.effectiveMonthlyPct).toBeGreaterThan(0);
    }
    const savingsLine = lines.find((line) => line.productNameHe === 'חיסכון');
    const studyLine = lines.find((line) => line.productNameHe === 'השתלמות');
    const portfolioLine = lines.find((line) => line.productNameHe === 'ניהול תיקים');
    const savingsNet = Number(
      trailingPocketAgorot(monthlyTrailingGrossAgorot(10_000_000n, '0.004'), parseDecimal('0.18'), parseDecimal('0.10')),
    );
    const studyNet = Number(
      trailingPocketAgorot(monthlyTrailingGrossAgorot(5_000_000n, '0.003'), parseDecimal('0.18'), parseDecimal('0.10')),
    );
    const portfolioUnsplit = Number(
      trailingPocketAgorot(monthlyTrailingGrossAgorot(89_458_300n, '0.0035'), parseDecimal('0.18'), parseDecimal('0.10')),
    );
    const portfolioSplit = Number(
      trailingPocketAgorot(
        monthlyTrailingGrossAgorot(89_458_300n, '0.0035'),
        parseDecimal('0.18'),
        parseDecimal('0.10'),
        parseDecimal('0.50'),
      ),
    );
    expect(savingsLine?.monthlyTrailingAgorot).toBe(savingsNet);
    expect(studyLine?.monthlyTrailingAgorot).toBe(studyNet);
    expect(portfolioLine?.monthlyTrailingAgorot).toBe(portfolioSplit);
    expect(portfolioLine?.monthlyTrailingAgorot).toBe(9950);
    expect(portfolioSplit).toBeLessThan(portfolioUnsplit);
    expect(Math.abs(portfolioUnsplit - portfolioSplit * 2)).toBeLessThanOrEqual(1);
    const stored = await withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets`);
      return rows[0]?.count ?? 0;
    });
    expect(stored).toBe(4);
  });
});
