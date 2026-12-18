import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { labels } from '../../../../shared/labels.js';
import { assertNotNeonHost } from '../../../../shared/refuseNeon.js';
import { applyDatabase } from '../../../db/apply.js';
import { closePool, getPool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withTenantTransaction } from '../../db/transaction.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { priceDeal } from '../deals/deals.pricing.js';
import { clawbackEnabled } from '../deals/deals.service.js';
import { findManufacturerByName } from '../manufacturers/manufacturers.model.js';
import { applyLiorAnswers } from '../settings/liorAnswers.js';
import * as settingsModel from '../settings/settings.model.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';

function quoteIdent(name: string): string {
  if (!/^[a-z0-9_]+$/.test(name)) {
    throw new Error('BAD_DATABASE_NAME');
  }
  return `"${name}"`;
}

function freshDatabaseName(connectionString: string): string {
  const source = new URL(connectionString).pathname.replace(/^\//, '').split('?')[0] ?? '';
  const base = source.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40);
  const name = `${base}_lior008`;
  if (!/test|e2e/.test(name) || name.length > 63) {
    throw new Error('fresh test database name must include test or e2e');
  }
  return name;
}

function databaseUrlFor(connectionString: string, database: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${database}`;
  return url.toString();
}

describe.skipIf(!databaseUrl)('Lior agreement on a fresh migrated database', () => {
  const tenantId = randomUUID();
  const today = jerusalemToday();
  let freshName = '';
  let freshUrl = '';

  beforeAll(async () => {
    assertNotNeonHost(databaseUrl, 'TEST_DATABASE_URL');
    freshName = freshDatabaseName(databaseUrl);
    freshUrl = databaseUrlFor(databaseUrl, freshName);
    assertNotNeonHost(freshUrl, 'TEST_DATABASE_URL');

    const admin = new pg.Client({ connectionString: databaseUrl });
    await admin.connect();
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [freshName],
    );
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(freshName)}`);
    await admin.query(`CREATE DATABASE ${quoteIdent(freshName)}`);
    await admin.end();

    await closePool();
    delete process.env.APP_DATABASE_URL;
    process.env.DATABASE_URL = freshUrl;
    process.env.MIGRATION_DATABASE_URL = freshUrl;
    await applyDatabase(getPool());
    await closePool();
    const appUrl = process.env.TEST_APP_DATABASE_URL?.trim();
    if (!appUrl) throw new Error('TEST_APP_DATABASE_URL is required');
    const runtime = new URL(appUrl);
    runtime.pathname = `/${freshName}`;
    process.env.APP_DATABASE_URL = runtime.toString();
    process.env.DATABASE_URL = runtime.toString();
  }, 60_000);

  afterAll(async () => {
    await closePool();
    process.env.DATABASE_URL = process.env.TEST_APP_DATABASE_URL?.trim() || databaseUrl;
    process.env.APP_DATABASE_URL = process.env.TEST_APP_DATABASE_URL?.trim() || '';
    process.env.MIGRATION_DATABASE_URL = databaseUrl;
    if (!freshName) return;
    const admin = new pg.Client({ connectionString: databaseUrl });
    await admin.connect();
    await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [freshName],
    );
    await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(freshName)}`);
    await admin.end();
  });

  it('quotes today on the open agreement and keeps clawback and hedge funds behind flags', async () => {
    const runtimeUrl = process.env.DATABASE_URL;
    const runtimeApp = process.env.APP_DATABASE_URL;
    delete process.env.APP_DATABASE_URL;
    process.env.DATABASE_URL = freshUrl;
    await closePool();
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת הסכם')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (
           id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate,
           meeting_quota, meeting_cost, vehicle_credit
         ) VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50, 10, 0, 0)`,
        [randomUUID(), tenantId],
      );
      for (const [name, type] of [
        ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
        ['הפניקס', 'INSURANCE'],
        ['אקסלנס', 'INSURANCE'],
        ['כלל', 'INSURANCE'],
        ['הכשרה', 'INSURANCE'],
      ] as const) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), tenantId, name, type],
        );
      }
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyLiorAnswers(db, tenantId, today);
    });
    if (runtimeApp) process.env.APP_DATABASE_URL = runtimeApp;
    process.env.DATABASE_URL = runtimeUrl;
    await closePool();

    const quote = await withTenantTransaction(tenantId, async (db) => {
      const versions = await settingsModel.listVersions(db);
      const open = versions.find((version) => version.validTo == null);
      const products = await settingsModel.listProducts(db);
      const savings = products.find((product) => product.nameHe === 'חיסכון');
      const portfolio = products.find((product) => product.nameHe === 'ניהול תיקים');
      const hachshara = await findManufacturerByName(db, 'הכשרה');
      const phoenix = await findManufacturerByName(db, 'הפניקס');
      const excellence = await findManufacturerByName(db, 'אקסלנס');
      const ibi = await findManufacturerByName(db, 'איביאי');
      const variants = await settingsModel.listVariants(db);
      const hiddenHedge = await queryRows<{ id: string; active: boolean }>(
        db,
        `SELECT id::text, active FROM product_variants WHERE name_he = 'קרן גידור בנאמנות'`,
      );
      const fees = await queryRows<{ active: number; inactive: number }>(
        db,
        `SELECT count(*) FILTER (WHERE active)::int AS active,
                count(*) FILTER (WHERE NOT active)::int AS inactive
         FROM rate_rules
         WHERE agreement_version_id = $1 AND kind = 'success_fee'`,
        [open?.id],
      );
      const clawback = await settingsModel.listClawback(db, open?.id ?? '');
      const visibleRates = await settingsModel.listRates(db, open?.id ?? '');
      const institutions = await settingsModel.listInstitutions(db);
      if (!open || !savings || !portfolio || !hachshara || !phoenix || !excellence || !ibi || !hiddenHedge[0]) {
        throw new Error('CATALOG');
      }
      const hachsharaQuote = await priceDeal(db, {
        productId: savings.id,
        manufacturerId: hachshara.id,
        dealDate: today,
        aumAmount: '1000000',
      });
      const phoenixQuote = await priceDeal(db, {
        productId: savings.id,
        manufacturerId: phoenix.id,
        dealDate: today,
        aumAmount: '1000000',
      });
      const hedgeQuote = await priceDeal(db, {
        productId: portfolio.id,
        variantId: hiddenHedge[0].id,
        manufacturerId: ibi.id,
        dealDate: today,
        aumAmount: '1000000',
      });
      return {
        versions,
        open,
        hachsharaQuote,
        phoenixQuote,
        hedgeQuote,
        variants,
        hiddenHedge: hiddenHedge[0],
        fees: fees[0],
        clawback,
        visibleRates,
        institutions,
        phoenixId: phoenix.id,
        excellenceId: excellence.id,
      };
    });

    const openVersions = quote.versions.filter((version) => version.validTo == null);
    expect(openVersions.map((version) => version.id)).toEqual([quote.open.id]);
    expect(quote.open.validFrom).toBe(today);
    expect(quote.versions.some((version) => version.validTo != null && version.validFrom < today)).toBe(true);

    expect(quote.hachsharaQuote.quote.versionId).toBe(quote.open.id);
    expect(quote.hachsharaQuote.quote.legacy.grossScope).toBe('8000.00');
    expect(quote.hachsharaQuote.quote.legacy.netScope).toBe('3050.85');
    expect(quote.hachsharaQuote.quote.figures.scopeGrossAgorot).toBe('800000');
    expect(quote.hachsharaQuote.quote.figures.scopeNetAgorot).toBe('305085');

    expect(quote.excellenceId).toBe(quote.phoenixId);
    expect(quote.institutions.some((institution) => institution.nameHe === 'אקסלנס')).toBe(false);
    expect(quote.institutions.some((institution) => institution.nameHe === 'הפניקס')).toBe(true);
    expect(quote.phoenixQuote.quote.versionId).toBe(quote.open.id);
    expect(quote.phoenixQuote.quote.legacy.netScope).toBe('3813.56');

    expect(await clawbackEnabled(tenantId)).toBe(false);
    expect(quote.clawback?.withinMonths).toBe(12);
    expect(quote.hiddenHedge.active).toBe(false);
    expect(quote.variants.some((variant) => variant.nameHe === 'קרן גידור בנאמנות')).toBe(false);
    expect(quote.fees).toEqual({ active: 0, inactive: expect.any(Number) });
    expect(quote.fees?.inactive).toBeGreaterThan(0);
    expect(quote.visibleRates.some((rate) => rate.kind === 'success_fee' || rate.variantName === 'קרן גידור בנאמנות')).toBe(false);
    expect(quote.hedgeQuote.quote.ready).toBe(true);
    expect(quote.hedgeQuote.quote.lines.some((line) => line.text.includes(labels.decision.success_fee_base))).toBe(false);
  }, 30_000);
});
