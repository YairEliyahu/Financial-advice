import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { getOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import * as clientsService from '../clients/clients.service.js';
import { birthdaysThisWeek, portfolioBreakdown } from './portfolio.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

describe.skipIf(!databaseUrl)('portfolio breakdown and birthdays', () => {
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const phoenix = randomUUID();
  const excellence = randomUUID();
  const clal = randomUUID();
  const savings = randomUUID();
  const pension = randomUUID();
  const active1 = randomUUID();
  const active2 = randomUUID();
  const archived = randomUUID();
  const merged = randomUUID();
  const january = randomUUID();
  const june = randomUUID();
  const leap = randomUUID();
  const archivedBirthday = randomUUID();
  const outsider = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    for (const tenant of [tenantA, tenantB]) {
      await withOwnerTenantTransaction(tenant, async (db) => {
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM products WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1`, [tenant]);
        await db.query(`DELETE FROM tenants WHERE id = $1`, [tenant]);
      }).catch(() => undefined);
    }
    await closePool();
  });

  it('aggregates active balances, merges הפניקס with אקסלנס, and keeps tenants apart', async () => {
    const migration = await readFile(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../db/migrations/013_client_birth_date.sql'),
      'utf8',
    );
    await getOwnerPool().query(migration);
    await ensureRlsTester();

    await withTenantTransaction(tenantA, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פילוח א')`, [tenantA]);
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES
         ($1, $4, 'הפניקס', 'INSURANCE'),
         ($2, $4, 'אקסלנס', 'INSURANCE'),
         ($3, $4, 'כלל', 'INSURANCE')`,
        [phoenix, excellence, clal, tenantA],
      );
      await db.query(`UPDATE manufacturers SET merged_into_manufacturer_id = $2 WHERE id = $1`, [excellence, phoenix]);
      await db.query(
        `INSERT INTO products (id, tenant_id, name_he, active) VALUES
         ($1, $3, 'חיסכון', true),
         ($2, $3, 'פנסיה', true)`,
        [savings, pension, tenantA],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, phone, birth_date) VALUES
         ($1, $5, 'לקוח פעיל', 'לקוח פעיל', 'ACTIVE', '0501111111', '1990-01-02'),
         ($2, $5, 'לקוח שני', 'לקוח שני', 'ACTIVE', NULL, '1990-06-01'),
         ($3, $5, 'לקוח בארכיון', 'לקוח בארכיון', 'ACTIVE', '0502222222', '1990-01-02'),
         ($4, $5, 'לקוח ממוזג', 'לקוח ממוזג', 'ACTIVE', NULL, '1992-02-29')`,
        [active1, active2, archived, merged, tenantA],
      );
      await db.query(`UPDATE clients SET archived_at = now() WHERE id = $1`, [archived]);
      await db.query(`UPDATE clients SET merged_into_client_id = $2 WHERE id = $1`, [merged, active1]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, phone, birth_date) VALUES
         ($1, $4, 'ינואר', 'ינואר', 'ACTIVE', '050-3334455', '1990-01-02'),
         ($2, $4, 'יוני', 'יוני', 'ACTIVE', NULL, '1990-06-01'),
         ($3, $4, 'פברואר', 'פברואר', 'ACTIVE', NULL, '1992-02-29')`,
        [january, june, leap, tenantA],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, birth_date, archived_at)
         VALUES ($1, $2, 'ארכיון הולדת', 'ארכיון הולדת', 'ACTIVE', '1990-01-02', now())`,
        [archivedBirthday, tenantA],
      );

      const phoenixSavings = randomUUID();
      const excellenceSavings = randomUUID();
      const clalPension = randomUUID();
      const emptyPension = randomUUID();
      const closed = randomUUID();
      const transferred = randomUUID();
      const archivedAsset = randomUUID();
      const mergedAsset = randomUUID();
      await db.query(
        `INSERT INTO client_assets (id, tenant_id, client_id, product_id, institution_id, managed_by_me, status, opened_on, closed_on)
         VALUES
         ($1, $9, $10, $11, $12, true, 'active', '2024-01-01', NULL),
         ($2, $9, $10, $11, $13, true, 'active', '2024-01-01', NULL),
         ($3, $9, $14, $15, $16, true, 'active', '2024-01-01', NULL),
         ($4, $9, $10, $15, $12, false, 'active', '2024-01-01', NULL),
         ($5, $9, $10, $11, $16, true, 'closed', '2024-01-01', '2024-06-01'),
         ($6, $9, $14, $11, $16, true, 'transferred', '2024-01-01', NULL),
         ($7, $9, $17, $11, $12, true, 'active', '2024-01-01', NULL),
         ($8, $9, $18, $11, $12, true, 'active', '2024-01-01', NULL)`,
        [
          phoenixSavings,
          excellenceSavings,
          clalPension,
          emptyPension,
          closed,
          transferred,
          archivedAsset,
          mergedAsset,
          tenantA,
          active1,
          savings,
          phoenix,
          excellence,
          active2,
          pension,
          clal,
          archived,
          merged,
        ],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES
         ($1, $2, '2024-01-01', 1000),
         ($1, $2, '2024-06-01', 60000),
         ($1, $3, '2024-06-01', 40000),
         ($1, $4, '2024-06-01', 100000),
         ($1, $5, '2024-06-01', 50000),
         ($1, $6, '2024-06-01', 999999),
         ($1, $7, '2024-06-01', 888888)`,
        [tenantA, phoenixSavings, excellenceSavings, clalPension, closed, archivedAsset, mergedAsset],
      );
    });

    await withTenantTransaction(tenantB, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'פילוח ב')`, [tenantB]);
      const maker = randomUUID();
      const product = randomUUID();
      const asset = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'כלל', 'INSURANCE')`,
        [maker, tenantB],
      );
      await db.query(`INSERT INTO products (id, tenant_id, name_he, active) VALUES ($1, $2, 'חיסכון', true)`, [product, tenantB]);
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status, birth_date) VALUES ($1, $2, 'זר', 'זר', 'ACTIVE', '1990-01-02')`,
        [outsider, tenantB],
      );
      await db.query(
        `INSERT INTO client_assets (id, tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
         VALUES ($1, $2, $3, $4, $5, true, '2024-01-01')`,
        [asset, tenantB, outsider, product, maker],
      );
      await db.query(
        `INSERT INTO client_asset_balances (tenant_id, asset_id, as_of, balance_agorot) VALUES ($1, $2, '2024-06-01', 777)`,
        [tenantB, asset],
      );
    });

    const byCompany = await portfolioBreakdown(tenantA, { dimension: 'company' });
    expect(byCompany.totalAgorot).toBe(200_000);
    expect(byCompany.totalClients).toBe(2);
    expect(byCompany.totalHoldings).toBe(4);
    expect(byCompany.totalPercent).toBe(100);
    expect(byCompany.rows.map((row) => row.name)).toEqual(['הפניקס', 'כלל']);
    const phoenixRow = byCompany.rows.find((row) => row.name === 'הפניקס');
    const clalRow = byCompany.rows.find((row) => row.name === 'כלל');
    expect(phoenixRow).toMatchObject({ amountAgorot: 100_000, clientCount: 1, holdingCount: 3, percent: 50, amountLabel: '1,000 ₪' });
    expect(clalRow).toMatchObject({ amountAgorot: 100_000, clientCount: 1, holdingCount: 1, percent: 50 });
    expect(byCompany.rows.some((row) => row.name === 'אקסלנס')).toBe(false);
    expect(byCompany.explanation).toContain('הפניקס ואקסלנס');

    const byProduct = await portfolioBreakdown(tenantA, { dimension: 'product' });
    expect(byProduct.rows.map((row) => row.name)).toEqual(['חיסכון', 'פנסיה']);
    expect(byProduct.rows.find((row) => row.name === 'חיסכון')).toMatchObject({ amountAgorot: 100_000, clientCount: 1, holdingCount: 2, percent: 50 });
    expect(byProduct.rows.find((row) => row.name === 'פנסיה')).toMatchObject({ amountAgorot: 100_000, clientCount: 2, holdingCount: 2, percent: 50 });

    const phoenixOnly = await portfolioBreakdown(tenantA, { dimension: 'product', companyId: phoenix });
    expect(phoenixOnly.totalAgorot).toBe(100_000);
    expect(phoenixOnly.rows.find((row) => row.name === 'חיסכון')?.percent).toBe(100);
    expect(phoenixOnly.rows.find((row) => row.name === 'פנסיה')).toMatchObject({ amountAgorot: 0, holdingCount: 1, percent: 0 });

    const savingsOnly = await portfolioBreakdown(tenantA, { dimension: 'company', productId: savings });
    expect(savingsOnly.rows).toEqual([
      expect.objectContaining({ id: phoenix, name: 'הפניקס', amountAgorot: 100_000, percent: 100, clientCount: 1, holdingCount: 2 }),
    ]);

    const otherBook = await portfolioBreakdown(tenantB, { dimension: 'company' });
    expect(otherBook.totalAgorot).toBe(777);
    expect(otherBook.rows).toHaveLength(1);

    const hidden = await withTenantTransaction(tenantB, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const assets = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM client_assets`);
      const people = await queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM clients WHERE full_name = 'לקוח פעיל'`,
      );
      return { assets: assets[0]?.count ?? 0, people: people[0]?.count ?? 0 };
    });
    expect(hidden).toEqual({ assets: 1, people: 0 });

    const filtered = await clientsService.listClients(tenantA, { manufacturerId: phoenix });
    expect(filtered.clients.map((client) => client.fullName)).toContain('לקוח פעיל');
    expect(filtered.clients.map((client) => client.fullName)).not.toContain('לקוח שני');
    const pensionClients = await clientsService.listClients(tenantA, { productId: pension });
    expect(pensionClients.clients.map((client) => client.fullName).sort()).toEqual(['לקוח פעיל', 'לקוח שני']);

    const yearWrap = await birthdaysThisWeek(tenantA, '2026-12-30');
    expect(yearWrap.birthdays.map((item) => item.fullName)).toEqual(['ינואר', 'לקוח פעיל']);
    expect(yearWrap.birthdays[0]).toMatchObject({
      occursOn: '2027-01-02',
      ageTurning: 37,
      telHref: 'tel:0503334455',
      whatsAppHref: 'https://wa.me/972503334455',
    });
    const leapDay = await birthdaysThisWeek(tenantA, '2026-02-27');
    expect(leapDay.birthdays.map((item) => item.fullName)).toEqual(['פברואר']);
    expect(leapDay.birthdays[0]).toMatchObject({ occursOn: '2026-02-28', ageTurning: 34 });

    const outsiderWeek = await birthdaysThisWeek(tenantB, '2026-12-30');
    expect(outsiderWeek.birthdays.map((item) => item.fullName)).toEqual(['זר']);
  }, 30000);
});
