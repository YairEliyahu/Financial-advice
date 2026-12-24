import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closePool } from '../../db/pool.js';
import { ensureRlsTester } from '../../db/rlsTester.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { realisticWideBook, wideBook, type WideClient } from '../../test/wideBook.js';
import { closeClientAsset, listClientAssets } from '../assets/assets.service.js';
import { formatAgorotWords } from '../commission/money.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { quoteTrailingNetAgorot } from '../dashboard/trailingBook.js';
import { copySplitGemelStudy } from '../settings/advisorRates.js';
import { CLIENT_SHEET, PRODUCT_SHEET, clientHeaders, productHeaders } from './bookImport.js';
import { commitWorkbook, correctedWorkbook, previewWorkbook } from './bookImport.service.js';
import { updateClient } from './clients.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

const book: WideClient[] = [
  {
    name: 'בדוי ראשון',
    signedOn: '01/03/2024',
    lastMeeting: '15/10/2026',
    products: {
      'קופת גמל': { company: 'מיטב', amount: 120000 },
      'פוליסת חיסכון': { company: 'הראל', amount: 45000, deposit: 'הוראת קבע+ניוד' },
      'מוצר מנוהל': { company: 'אלטשולר שחם', amount: 30000 },
    },
  },
  {
    name: 'דמה שנייה כהן',
    products: {
      'קרן פנסיה': { company: 'איילון', amount: 80000 },
      'גמל להשקעה': { company: 'מור', amount: 25000, deposit: 'כסף חדש' },
    },
  },
  { name: 'בדוי שלישי', products: { 'ניהול תיקים': { company: 'אנליסט', amount: 500000 } } },
];

async function seedTenant(tenantId: string): Promise<void> {
  // Production seeds catalog and rate rules as the owner. shadow_app cannot
  // DELETE from rate_rules, which seed_settings_trailing_for_current_tenant()
  // does while folding מוצר מנוהל into מוצר מובנה.
  await withOwnerTenantTransaction(tenantId, async (db) => {
    await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'ייבוא תיק סינתטי')`, [tenantId]);
    await db.query(
      `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
       VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
      [randomUUID(), tenantId],
    );
    for (const [name, type] of [
      ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
      ['הפניקס', 'INSURANCE'],
      ['כלל', 'INSURANCE'],
    ] as const) {
      await db.query(`INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`, [
        randomUUID(),
        tenantId,
        name,
        type,
      ]);
    }
    await db.query(`SELECT seed_settings_for_current_tenant()`);
    await copySplitGemelStudy(db, null);
  });
}

interface StoredDeal {
  product: string;
  deal_date: string;
  net_scope: string;
  on_version: boolean;
  scope_lines: number;
}

async function storedDeals(tenantId: string): Promise<StoredDeal[]> {
  return withTenantTransaction(tenantId, async (db) =>
    queryRows<StoredDeal>(
      db,
      `SELECT p.name_he AS product, d.deal_date::text AS deal_date, d.expected_net_scope::text AS net_scope,
              EXISTS (
                SELECT 1 FROM agreement_versions v
                WHERE v.id = d.agreement_version_id AND v.valid_from <= d.deal_date
                  AND (v.valid_to IS NULL OR v.valid_to >= d.deal_date)
              ) AS on_version,
              (SELECT count(*)::int FROM commission_lines l WHERE l.deal_id = d.id AND l.kind = 'scope') AS scope_lines
       FROM deals d
       JOIN client_assets a ON a.id = d.asset_id
       JOIN products p ON p.id = a.product_id
       WHERE d.tenant_id = $1
       ORDER BY p.name_he`,
      [tenantId],
    ),
  );
}

async function idsOf(tenantId: string, product: string, institution: string): Promise<{ productId: string; institutionId: string }> {
  return withTenantTransaction(tenantId, async (db) => {
    const rows = await queryRows<{ product_id: string; institution_id: string }>(
      db,
      `SELECT p.id AS product_id, m.id AS institution_id FROM products p, manufacturers m
       WHERE p.tenant_id = $1 AND p.name_he = $2 AND m.tenant_id = $1 AND m.name_he = $3`,
      [tenantId, product, institution],
    );
    return { productId: rows[0]!.product_id, institutionId: rows[0]!.institution_id };
  });
}

async function clearClients(tenantId: string): Promise<void> {
  let last: unknown;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      await withOwnerTenantTransaction(tenantId, async (db) => {
        await db.query(`DELETE FROM client_activity WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM client_asset_balances WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM commission_lines WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM deals WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM client_assets WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM clients WHERE tenant_id = $1`, [tenantId]);
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1 AND name_he = 'איילון'`, [tenantId]);
        await db.query(
          `DELETE FROM rate_rules WHERE tenant_id = $1 AND product_id IN (SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'מוצר מנוהל')`,
          [tenantId],
        );
        await db.query(`DELETE FROM products WHERE tenant_id = $1 AND name_he = 'מוצר מנוהל'`, [tenantId]);
      });
      return;
    } catch (error) {
      last = error;
      const message = error instanceof Error ? error.message : '';
      if (!message.includes('deadlock detected') || attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw last;
}

async function snapshot(tenantId: string) {
  return withTenantTransaction(tenantId, async (db) => {
    const one = async (sql: string) => (await queryRows<{ count: number }>(db, sql, [tenantId]))[0]?.count ?? 0;
    return {
      clients: await one(`SELECT count(*)::int AS count FROM clients WHERE tenant_id = $1`),
      assets: await one(`SELECT count(*)::int AS count FROM client_assets WHERE tenant_id = $1`),
      balances: await one(`SELECT count(*)::int AS count FROM client_asset_balances WHERE tenant_id = $1`),
      deals: await one(`SELECT count(*)::int AS count FROM deals WHERE tenant_id = $1`),
      commissionLines: await one(`SELECT count(*)::int AS count FROM commission_lines WHERE tenant_id = $1`),
      ayalon: await one(`SELECT count(*)::int AS count FROM manufacturers WHERE tenant_id = $1 AND name_he = 'איילון'`),
      managedType: await one(`SELECT count(*)::int AS count FROM products WHERE tenant_id = $1 AND name_he = 'מוצר מנוהל'`),
    };
  });
}

async function templateBook(clients: Array<Record<string, string>>, products: Array<Record<string, string | number>> = []): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const clientSheet = workbook.addWorksheet(CLIENT_SHEET);
  const productSheet = workbook.addWorksheet(PRODUCT_SHEET);
  clientSheet.addRow([...clientHeaders]);
  productSheet.addRow([...productHeaders]);
  for (const row of clients) clientSheet.addRow(clientHeaders.map((header) => row[header] ?? ''));
  for (const row of products) productSheet.addRow(productHeaders.map((header) => row[header] ?? ''));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const ayalonInsurer = { institutionTypes: { איילון: 'insurance' as const } };

describe.skipIf(!databaseUrl)('wide client book import', () => {
  const tenantId = randomUUID();
  const otherTenant = randomUUID();

  beforeAll(async () => {
    await seedTenant(tenantId);
  }, 30000);

  beforeEach(async () => {
    await clearClients(tenantId);
  });

  afterAll(async () => {
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  it('previews the advisor-shaped workbook with formula caches, not a missing name column', async () => {
    const preview = await previewWorkbook(tenantId, await realisticWideBook());
    expect(preview.format).toBe('wide');
    expect(preview.totals.clients).toBe(3);
    expect(preview.unknownInstitutions).toEqual(['הכשרה']);
    expect(preview.canCommit).toBe(false);
    expect(preview.namesSentence).toBeNull();
    expect(preview.lines.filter((line) => line.sheet === 'לקוחות').map((line) => line.title)).toEqual([
      'סינתטי פניקס',
      'סינתטי הכשרה',
      'סינתטי אפס',
    ]);
    const hakshara = preview.lines.find((line) => line.title === 'הכשרה · חיסכון');
    expect(hakshara?.status).toBe('error');
    expect(hakshara?.cells?.find((cell) => cell.header.includes('סכום'))?.value).toBe('1000000');
    expect(hakshara?.cells?.find((cell) => cell.header.includes('יצרן'))?.value).toBe('הכשרה');
  });

  it('commits the advisor-shaped workbook with products, AUM, and two new gatherings', async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type)
         SELECT $1, $2, 'הכשרה', 'INSURANCE'
         WHERE NOT EXISTS (SELECT 1 FROM manufacturers WHERE tenant_id = $2 AND name_he = 'הכשרה')`,
        [randomUUID(), tenantId],
      );
    });
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`SELECT seed_settings_for_current_tenant()`);
    });
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(
        `UPDATE rate_rules SET rate_value = 8000
         WHERE tenant_id = $1 AND kind = 'scope' AND institution_id IN (SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הכשרה')`,
        [tenantId],
      );
    });
    const stages: string[] = [];
    const summary = await commitWorkbook(tenantId, await realisticWideBook(), {
      onProgress: async (event) => {
        stages.push(event.stage);
      },
    });
    expect(summary.format).toBe('wide');
    expect(summary.namesSentence).toBeNull();
    expect(summary.clients).toBe(3);
    expect(summary.products).toBe(3);
    expect(summary.deals).toBe(2);
    expect(summary.aumLabel).toContain('2,050,000');
    expect(summary.gatheringLines.map((line) => line.scopeLabel).sort()).toEqual(['3,050.85 ₪', '3,813.56 ₪']);
    const compact = stages.filter((stage, index) => stage !== stages[index - 1]);
    expect(compact).toEqual(['read', 'check', 'clients', 'products', 'deals', 'dashboard']);
    const nets = (await storedDeals(tenantId)).map((deal) => Number(deal.net_scope).toFixed(2)).sort();
    expect(nets).toEqual(['3050.85', '3813.56']);
    expect((await snapshot(tenantId)).assets).toBe(3);
  });

  it('rolls back a wide import when saving products fails mid-way', async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type)
         SELECT $1, $2, 'הכשרה', 'INSURANCE'
         WHERE NOT EXISTS (SELECT 1 FROM manufacturers WHERE tenant_id = $2 AND name_he = 'הכשרה')`,
        [randomUUID(), tenantId],
      );
    });
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`SELECT seed_settings_for_current_tenant()`);
    });
    try {
      await expect(
        commitWorkbook(tenantId, await realisticWideBook(), { failAfter: { stage: 'products', count: 1 } }),
      ).rejects.toThrow('IMPORT_FAIL_AFTER');
      expect(await snapshot(tenantId)).toMatchObject({ clients: 0, assets: 0, deals: 0 });
    } finally {
      await withOwnerTenantTransaction(tenantId, async (db) => {
        await db.query(
          `DELETE FROM rate_rules WHERE tenant_id = $1 AND institution_id IN (SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הכשרה')`,
          [tenantId],
        );
        await db.query(`DELETE FROM manufacturers WHERE tenant_id = $1 AND name_he = 'הכשרה'`, [tenantId]);
      });
    }
  });

  it('loads the dashboard for 126 clients and 110 products in under two seconds', async () => {
    await withTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO clients (tenant_id, full_name, normalized_name, status, needs_review)
         SELECT $1, 'לקוח עומס ' || i, 'לקוח עומס ' || i, 'ACTIVE', false
         FROM generate_series(1, 126) AS i`,
        [tenantId],
      );
      await db.query(
        `INSERT INTO client_assets (tenant_id, client_id, product_id, institution_id, managed_by_me, opened_on)
         SELECT $1, c.id, p.id, m.id, true, '2026-01-01'
         FROM (
           SELECT id FROM clients WHERE tenant_id = $1 ORDER BY full_name LIMIT 110
         ) AS c
         JOIN products p ON p.tenant_id = $1 AND p.name_he = 'חיסכון'
         JOIN manufacturers m ON m.tenant_id = $1 AND m.name_he = 'הפניקס'`,
        [tenantId],
      );
    });
    const started = performance.now();
    const payload = await dashboard(tenantId, 2026, 12, 'month');
    const elapsed = performance.now() - started;
    expect(payload.clientCount).toBeGreaterThanOrEqual(126);
    console.log(`dashboard_126_clients_ms ${Math.round(elapsed)}`);
    expect(elapsed).toBeLessThan(2000);
  });

  it('previews the wide book with statuses, totals, the unknown company, and the catalog mapping', async () => {
    const preview = await previewWorkbook(tenantId, await wideBook(book));
    expect(preview.format).toBe('wide');
    expect(preview.canCommit).toBe(false);
    expect(preview.lines.filter((line) => line.status === 'error').map((line) => line.title)).toEqual(['איילון · פנסיה']);
    expect(preview.unknownInstitutionRows).toEqual([{ name: 'איילון', rows: [6] }]);
    const typed = await previewWorkbook(tenantId, await wideBook(book), { institutionTypes: { איילון: 'insurance' } });
    expect(typed.canCommit).toBe(true);
    expect(typed.lines.map((line) => line.status)).toEqual(Array(9).fill('new'));
    expect(preview.totals).toMatchObject({ clients: 3, products: 5, aumLabel: expect.stringContaining('720,000') });
    expect(typed.totals).toMatchObject({ clients: 3, products: 6, aumLabel: expect.stringContaining('800,000') });
    expect(preview.totals.missingSalaryRules).toBeGreaterThanOrEqual(1);
    expect(preview.unknownInstitutions).toEqual(['איילון']);
    expect(preview.productMapping).toEqual([
      { label: 'קופת גמל', catalogName: 'קופת גמל', added: false },
      { label: 'מוצר מנוהל', catalogName: 'מוצר מובנה', added: false },
      { label: 'פוליסת חיסכון', catalogName: 'חיסכון', added: false },
      { label: 'גמל להשקעה', catalogName: 'גמל להשקעה', added: false },
      { label: 'קרן פנסיה', catalogName: 'פנסיה', added: false },
      { label: 'ניהול תיקים', catalogName: 'ניהול תיקים', added: false },
    ]);
    expect(await snapshot(tenantId)).toMatchObject({ clients: 0, assets: 0, ayalon: 0, managedType: 0 });
  });

  it('needs a type for every new company and then creates it, the product type, and existing holdings only', async () => {
    const file = await wideBook(book);
    await expect(commitWorkbook(tenantId, file)).rejects.toMatchObject({ code: 'IMPORT_INVALID' });
    expect(await snapshot(tenantId)).toMatchObject({ clients: 0, assets: 0, ayalon: 0, managedType: 0 });

    const summary = await commitWorkbook(tenantId, file, ayalonInsurer);
    expect(summary).toMatchObject({
      clients: 3,
      products: 6,
      createdClients: 3,
      createdProducts: 6,
      createdInstitutions: 1,
      addedProductTypes: [],
      deals: 0,
    });
    expect(await snapshot(tenantId)).toEqual({
      clients: 3,
      assets: 6,
      balances: 6,
      deals: 0,
      commissionLines: 0,
      ayalon: 1,
      managedType: 0,
    });
    const stored = await withTenantTransaction(tenantId, async (db) => {
      const ayalon = await queryRows<{ manufacturer_type: string; type_name: string }>(
        db,
        `SELECT m.manufacturer_type, t.name_he AS type_name
         FROM manufacturers m JOIN institution_types t ON t.id = m.institution_type_id
         WHERE m.tenant_id = $1 AND m.name_he = 'איילון'`,
        [tenantId],
      );
      const client = await queryRows<{ full_name: string; joined_on: string | null; last_contact_on: string | null; id_number_hash: string | null }>(
        db,
        `SELECT full_name, joined_on::text, last_contact_on::text, id_number_hash FROM clients WHERE tenant_id = $1 AND full_name = 'בדוי ראשון'`,
        [tenantId],
      );
      const kinds = await queryRows<{ product: string; deposit_kind: string | null; policy_number: string | null }>(
        db,
        `SELECT p.name_he AS product, a.deposit_kind, a.policy_number
         FROM client_assets a JOIN products p ON p.id = a.product_id
         WHERE a.tenant_id = $1 ORDER BY p.name_he`,
        [tenantId],
      );
      return { ayalon: ayalon[0], client: client[0], kinds };
    });
    expect(stored.ayalon).toEqual({ manufacturer_type: 'INSURANCE', type_name: 'חברות ביטוח' });
    expect(stored.client).toEqual({ full_name: 'בדוי ראשון', joined_on: '2024-03-01', last_contact_on: '2026-10-15', id_number_hash: null });
    const withKind = stored.kinds.filter((row) => row.deposit_kind);
    expect(withKind).toHaveLength(2);
    expect(withKind).toEqual(
      expect.arrayContaining([
        { product: 'גמל להשקעה', deposit_kind: 'new_money', policy_number: null },
        { product: 'חיסכון', deposit_kind: 'standing_transfer', policy_number: null },
      ]),
    );
    expect(stored.kinds.every((row) => row.policy_number === null)).toBe(true);
  });

  it('re-imports the same file as all updates and duplicates nothing', async () => {
    const file = await wideBook(book);
    await commitWorkbook(tenantId, file, ayalonInsurer);
    const before = await snapshot(tenantId);
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.lines.map((line) => line.status)).toEqual(Array(9).fill('update'));
    expect(preview.unknownInstitutions).toEqual([]);
    expect(preview.productMapping.find((line) => line.label === 'מוצר מנוהל')).toEqual({
      label: 'מוצר מנוהל',
      catalogName: 'מוצר מובנה',
      added: false,
    });
    const again = await commitWorkbook(tenantId, file);
    expect(again).toMatchObject({ updatedClients: 3, updatedProducts: 6, createdClients: 0, createdProducts: 0, createdInstitutions: 0, deals: 0 });
    expect(await snapshot(tenantId)).toEqual(before);
  });

  it('blocks a name that appears twice without an ID and writes nothing', async () => {
    const twice = await wideBook([book[0]!, { ...book[2]!, name: 'בדוי  ראשון' }]);
    const preview = await previewWorkbook(tenantId, twice);
    expect(preview.canCommit).toBe(false);
    expect(preview.lines.filter((line) => line.sheet === 'לקוחות').map((line) => line.status)).toEqual(['error', 'error']);
    await expect(commitWorkbook(tenantId, twice, ayalonInsurer)).rejects.toMatchObject({ code: 'IMPORT_INVALID' });
    expect(await snapshot(tenantId)).toMatchObject({ clients: 0, assets: 0 });
  });

  it('matches the same client when an ID is added later in the card or in the template', async () => {
    await commitWorkbook(tenantId, await wideBook(book), ayalonInsurer);
    const ids = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ id: string; full_name: string }>(db, `SELECT id, full_name FROM clients WHERE tenant_id = $1`, [tenantId]),
    );
    const first = ids.find((row) => row.full_name === 'בדוי ראשון')!;
    const third = ids.find((row) => row.full_name === 'בדוי שלישי')!;

    await updateClient(tenantId, first.id, { idNumber: '1234566' });
    const template = await templateBook(
      [
        { 'ת"ז': '001234566', 'שם פרטי': 'בדוי', 'שם משפחה': 'ראשון', טלפון: '0501234567' },
        { 'ת"ז': '000000026', 'שם פרטי': 'בדוי', 'שם משפחה': 'שלישי' },
      ],
      [{ 'ת"ז לקוח': '000000026', חברה: 'אנליסט', 'סוג מוצר': 'ניהול תיקים', 'יתרה צבורה (₪)': 510000 }],
    );
    const preview = await previewWorkbook(tenantId, template);
    expect(preview.lines.map((line) => [line.title, line.status])).toEqual([
      ['בדוי ראשון', 'update'],
      ['בדוי שלישי', 'update'],
      ['אנליסט · ניהול תיקים', 'update'],
    ]);
    await commitWorkbook(tenantId, template);

    const after = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ id: string; full_name: string; phone: string | null; has_id: boolean }>(
        db,
        `SELECT id, full_name, phone, (id_number_hash IS NOT NULL) AS has_id FROM clients WHERE tenant_id = $1 ORDER BY full_name`,
        [tenantId],
      ),
    );
    expect(after).toHaveLength(3);
    expect(after.find((row) => row.id === first.id)).toMatchObject({ phone: '0501234567', has_id: true });
    expect(after.find((row) => row.id === third.id)).toMatchObject({ has_id: true });

    const rerun = await previewWorkbook(tenantId, await wideBook(book));
    expect(rerun.lines.filter((line) => line.sheet === 'לקוחות').map((line) => line.status)).toEqual(['update', 'update', 'update']);
    expect((await snapshot(tenantId)).clients).toBe(3);
  });

  it('does not claw back a holding imported from the wide book', async () => {
    await commitWorkbook(tenantId, await wideBook(book), ayalonInsurer);
    const assetId = await withTenantTransaction(tenantId, async (db) => {
      await db.query(`UPDATE tenants SET clawback_enabled = true WHERE id = $1`, [tenantId]);
      const rows = await queryRows<{ id: string }>(
        db,
        `SELECT a.id FROM client_assets a JOIN products p ON p.id = a.product_id WHERE a.tenant_id = $1 AND p.name_he = 'חיסכון'`,
        [tenantId],
      );
      return rows[0]!.id;
    });
    await closeClientAsset(tenantId, assetId, '2026-12-01');
    expect((await snapshot(tenantId)).commissionLines).toBe(0);
  });

  it('hides the imported clients, holdings, new company, and new product type from another tenant', async () => {
    await commitWorkbook(tenantId, await wideBook(book), ayalonInsurer);
    await ensureRlsTester();
    const seen = await withTenantTransaction(otherTenant, async (db) => {
      await db.query(`SET LOCAL ROLE shadow_rls_tester`);
      const count = async (sql: string) => (await queryRows<{ count: number }>(db, sql))[0]?.count ?? 0;
      return {
        clients: await count(`SELECT count(*)::int AS count FROM clients`),
        assets: await count(`SELECT count(*)::int AS count FROM client_assets`),
        ayalon: await count(`SELECT count(*)::int AS count FROM manufacturers WHERE name_he = 'איילון'`),
        managedType: await count(`SELECT count(*)::int AS count FROM products WHERE name_he = 'מוצר מנוהל'`),
      };
    });
    expect(seen).toEqual({ clients: 0, assets: 0, ayalon: 0, managedType: 0 });
  });

  it('rolls back the new company, the product type, and every client when a later write fails', async () => {
    const trigger = `wide_import_fail_${tenantId.replace(/-/g, '')}`;
    const morId = await withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ id: string }>(db, `SELECT id FROM manufacturers WHERE tenant_id = $1 AND name_he = 'מור'`, [tenantId]);
      return rows[0]!.id;
    });
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`
        CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.tenant_id = '${tenantId}'::uuid AND NEW.institution_id = '${morId}'::uuid THEN
            RAISE EXCEPTION 'synthetic failure';
          END IF;
          RETURN NEW;
        END $$`);
      await db.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON client_assets FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
    });
    try {
      await expect(commitWorkbook(tenantId, await wideBook(book), ayalonInsurer)).rejects.toThrow('synthetic failure');
      expect(await snapshot(tenantId)).toEqual({
        clients: 0,
        assets: 0,
        balances: 0,
        deals: 0,
        commissionLines: 0,
        ayalon: 0,
        managedType: 0,
      });
    } finally {
      await withOwnerTenantTransaction(tenantId, async (db) => {
        await db.query(`DROP TRIGGER IF EXISTS ${trigger} ON client_assets`);
        await db.query(`DROP FUNCTION IF EXISTS ${trigger}()`);
      });
    }
  });

  it('imports קופת גמל and קרן השתלמות at the same company without a policy number as two products with the base salary of the old type', async () => {
    const file = await wideBook([
      { name: 'בדוי פיצול', products: { 'קופת גמל': { company: 'הפניקס', amount: 100000 }, 'קרן השתלמות': { company: 'הפניקס', amount: 60000 } } },
    ]);
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(true);
    expect(preview.lines.map((line) => [line.title, line.status])).toEqual([
      ['בדוי פיצול', 'new'],
      ['הפניקס · קופת גמל', 'new'],
      ['הפניקס · קרן השתלמות', 'new'],
    ]);
    expect(preview.productMapping).toEqual([
      { label: 'קופת גמל', catalogName: 'קופת גמל', added: false },
      { label: 'קרן השתלמות', catalogName: 'קרן השתלמות', added: false },
    ]);
    const combined = await idsOf(tenantId, 'גמל והשתלמות', 'הפניקס');
    const expected = await withTenantTransaction(tenantId, async (db) => {
      const gemel = await quoteTrailingNetAgorot(db, { ...combined, balanceAgorot: 10_000_000n });
      const study = await quoteTrailingNetAgorot(db, { ...combined, balanceAgorot: 6_000_000n });
      return (gemel ?? 0) + (study ?? 0);
    });
    expect(expected).toBeGreaterThan(0);
    expect(preview.totals).toMatchObject({ products: 2, missingSalaryRules: 0, baseSalaryLabel: formatAgorotWords(BigInt(expected)) });

    await commitWorkbook(tenantId, file);
    const products = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ product: string; policy_number: string | null }>(
        db,
        `SELECT p.name_he AS product, a.policy_number FROM client_assets a JOIN products p ON p.id = a.product_id
         WHERE a.tenant_id = $1 ORDER BY p.name_he`,
        [tenantId],
      ),
    );
    expect(products).toEqual([
      { product: 'קופת גמל', policy_number: null },
      { product: 'קרן השתלמות', policy_number: null },
    ]);
  });

  const gatheringClient: WideClient = {
    name: 'בדוי גיוס',
    signedOn: '01/06/2026',
    gathering: 'כן',
    products: {
      'קופת גמל': { company: 'הפניקס', amount: 200000 },
      'פוליסת חיסכון': { company: 'הפניקס', amount: 100000, deposit: 'כסף חדש' },
    },
  };
  const withGathering = { withGatheringColumn: true } as const;

  it('marks every product of a client with גיוס חדש = כן, lets one row opt out, and creates deals dated by the signing date', async () => {
    const file = await wideBook([gatheringClient], withGathering);
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(true);
    const views = preview.lines.flatMap((line) => (line.gathering ? [line.gathering] : []));
    expect(views.map((view) => [view.eligible, view.newRecruitment, view.dealDate])).toEqual([
      [true, true, '2026-06-01'],
      [true, true, '2026-06-01'],
    ]);
    expect(preview.totals.gatherings).toBe(2);
    const [gemel, savings] = views;
    expect(gemel?.scopeNetLabel).toBeTruthy();
    expect(savings?.scopeNetLabel).toBeTruthy();

    const overrides = new Map([[gemel!.key, { newRecruitment: false }]]);
    const optedOut = await previewWorkbook(tenantId, file, { overrides });
    expect(optedOut.totals.gatherings).toBe(1);
    expect(optedOut.totals.gatheringScopeLabel).toBe(savings!.scopeNetLabel);

    const summary = await commitWorkbook(tenantId, file, { overrides });
    expect(summary).toMatchObject({ createdProducts: 2, deals: 1, gatheringScopeLabel: savings!.scopeNetLabel });
    const deals = await storedDeals(tenantId);
    expect(deals).toEqual([{ product: 'חיסכון', deal_date: '2026-06-01', net_scope: expect.any(String), on_version: true, scope_lines: 1 }]);
    expect(formatAgorotWords(BigInt(Math.round(Number(deals[0]!.net_scope) * 100)))).toBe(savings!.scopeNetLabel);
    const opened = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ product: string; opened_on: string }>(
        db,
        `SELECT p.name_he AS product, a.opened_on::text FROM client_assets a JOIN products p ON p.id = a.product_id
         WHERE a.tenant_id = $1 ORDER BY p.name_he`,
        [tenantId],
      ),
    );
    expect(opened).toEqual([
      { product: 'חיסכון', opened_on: '2026-06-01' },
      { product: 'קופת גמל', opened_on: '2026-06-01' },
    ]);
  });

  it('turns a client-level לא into a gathering for one row through the preview override', async () => {
    const file = await wideBook([{ ...gatheringClient, gathering: 'לא' }], withGathering);
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.totals.gatherings).toBe(0);
    const gemel = preview.lines.find((line) => line.title === 'הפניקס · קופת גמל')!.gathering!;
    expect(gemel).toMatchObject({ eligible: true, newRecruitment: false, dealDate: '2026-06-01' });
    const summary = await commitWorkbook(tenantId, file, {
      overrides: new Map([[gemel.key, { newRecruitment: true, dealDate: '2026-07-15' }]]),
    });
    expect(summary.deals).toBe(1);
    expect(await storedDeals(tenantId)).toEqual([
      expect.objectContaining({ product: 'קופת גמל', deal_date: '2026-07-15', on_version: true, scope_lines: 1 }),
    ]);
  });

  it('blocks a new gathering without a signing date until the preview supplies a deal date', async () => {
    const file = await wideBook([{ ...gatheringClient, signedOn: undefined }], withGathering);
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(false);
    const products = preview.lines.filter((line) => line.gathering);
    expect(products.map((line) => line.status)).toEqual(['error', 'error']);
    for (const line of products) {
      expect(line.gathering).toMatchObject({ newRecruitment: true, dealDate: null });
      expect(line.errors).toContainEqual({ header: 'תאריך חתימה', message: 'חסר תאריך חתימה לגיוס חדש' });
    }
    await expect(commitWorkbook(tenantId, file)).rejects.toMatchObject({ code: 'IMPORT_INVALID' });
    expect(await snapshot(tenantId)).toMatchObject({ clients: 0, assets: 0, deals: 0 });

    const overrides = new Map(products.map((line) => [line.gathering!.key, { dealDate: '2026-05-01' }]));
    const fixed = await previewWorkbook(tenantId, file, { overrides });
    expect(fixed.canCommit).toBe(true);
    expect((await commitWorkbook(tenantId, file, { overrides })).deals).toBe(2);
    expect((await storedDeals(tenantId)).map((deal) => deal.deal_date)).toEqual(['2026-05-01', '2026-05-01']);
  });

  it('re-uploads a gathering file as updates and never creates a second deal', async () => {
    const file = await wideBook([gatheringClient], withGathering);
    await commitWorkbook(tenantId, file);
    const before = await snapshot(tenantId);
    expect(before.deals).toBe(2);
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.lines.map((line) => line.status)).toEqual(['update', 'update', 'update']);
    expect(preview.lines.flatMap((line) => (line.gathering ? [line.gathering] : [])).map((view) => [view.eligible, view.newRecruitment])).toEqual([
      [false, false],
      [false, false],
    ]);
    expect(preview.totals.gatherings).toBe(0);
    const forced = new Map(preview.lines.flatMap((line) => (line.gathering ? [[line.gathering.key, { newRecruitment: true }] as const] : [])));
    const again = await commitWorkbook(tenantId, file, { overrides: forced });
    expect(again).toMatchObject({ updatedProducts: 2, createdProducts: 0, deals: 0 });
    expect(await snapshot(tenantId)).toEqual(before);
  });

  it('needs a monthly deposit for a new pension gathering, never derives it from the balance, and stores it on existing rows without commission', async () => {
    const pension: WideClient = {
      name: 'בדוי פנסיה',
      signedOn: '01/06/2026',
      gathering: 'כן',
      products: { 'קרן פנסיה': { company: 'כלל', amount: 80000 } },
    };
    const monthlyColumn = { ...withGathering, monthlyFor: ['קרן פנסיה'] as const };
    const pensionScope = formatAgorotWords(76_271n);
    const missing = await previewWorkbook(tenantId, await wideBook([pension], monthlyColumn));
    const line = missing.lines.find((item) => item.gathering)!;
    expect(line.status).toBe('error');
    expect(line.gathering).toMatchObject({ monthlyRequired: true, monthlyDeposit: null });
    expect(line.errors).toContainEqual({ header: 'קרן פנסיה – הפקדה חודשית', message: 'חסרה הפקדה חודשית לגיוס חדש בקרן פנסיה' });

    const overridden = await previewWorkbook(tenantId, await wideBook([pension], monthlyColumn), {
      overrides: new Map([[line.gathering!.key, { monthlyDeposit: '1500' }]]),
    });
    const priced = overridden.lines.find((item) => item.gathering)!;
    expect(priced.status).toBe('new');
    // 1,500 × 12 × 10% (insurer) ÷ 2 ÷ 1.18
    expect(priced.gathering?.scopeNetLabel).toBe(pensionScope);
    expect(overridden.totals.gatheringScopeLabel).toBe(pensionScope);

    const filled: WideClient = { ...pension, products: { 'קרן פנסיה': { company: 'כלל', amount: 80000, monthly: 1500 } } };
    const file = await wideBook([filled], monthlyColumn);
    const fromColumn = await previewWorkbook(tenantId, file);
    expect(fromColumn.lines.find((item) => item.gathering)?.gathering).toMatchObject({ monthlyDeposit: '1500', scopeNetLabel: pensionScope });
    expect(await commitWorkbook(tenantId, file)).toMatchObject({ deals: 1, gatheringScopeLabel: pensionScope });
    expect(await storedDeals(tenantId)).toEqual([expect.objectContaining({ product: 'פנסיה', net_scope: '762.71', scope_lines: 1 })]);

    const existing: WideClient = { name: 'בדוי ותיק', products: { 'קרן פנסיה': { company: 'כלל', amount: 90000, monthly: 2000 } } };
    const summary = await commitWorkbook(tenantId, await wideBook([existing], monthlyColumn));
    expect(summary.deals).toBe(0);
    const reading = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ balance: string; monthly: string | null }>(
        db,
        `SELECT b.balance_agorot::text AS balance, b.monthly_deposit_agorot::text AS monthly
         FROM client_asset_balances b JOIN client_assets a ON a.id = b.asset_id JOIN clients c ON c.id = a.client_id
         WHERE c.tenant_id = $1 AND c.full_name = 'בדוי ותיק'`,
        [tenantId],
      ),
    );
    expect(reading).toEqual([{ balance: '9000000', monthly: '200000' }]);
    expect((await storedDeals(tenantId)).length).toBe(1);
  });

  it('maps a managed-product amount without a company to the bank, with no commission, no base salary, and its own total', async () => {
    const file = await wideBook(
      [
        {
          name: 'בדוי בנק',
          signedOn: '01/06/2026',
          gathering: 'כן',
          products: { 'מוצר מנוהל': { amount: 50000 }, 'קופת גמל': { company: 'הפניקס', amount: 100000 } },
        },
      ],
      withGathering,
    );
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(true);
    const bank = preview.lines.find((line) => line.title.endsWith('· מוצר מובנה'))!;
    expect(bank).toMatchObject({ status: 'new', title: 'מנוהל בבנק (מחוץ למערכת) · מוצר מובנה', outsideSystem: true, errors: [] });
    expect(bank.gathering).toMatchObject({ eligible: false, newRecruitment: false });
    expect(preview.totals).toMatchObject({ outsideLabel: formatAgorotWords(5_000_000n), gatherings: 1, missingSalaryRules: 0 });
    expect(preview.totals.aumLabel).toBe(formatAgorotWords(10_000_000n));
    const gemelOnly = await previewWorkbook(
      tenantId,
      await wideBook([{ name: 'בדוי בנק', signedOn: '01/06/2026', gathering: 'כן', products: { 'קופת גמל': { company: 'הפניקס', amount: 100000 } } }], withGathering),
    );
    expect(preview.totals.baseSalaryLabel).toBe(gemelOnly.totals.baseSalaryLabel);
    expect(preview.totals.gatheringScopeLabel).toBe(gemelOnly.totals.gatheringScopeLabel);

    const summary = await commitWorkbook(tenantId, file);
    expect(summary).toMatchObject({ createdProducts: 2, deals: 1 });
    expect(summary.managedRuleWarnings).toEqual([]);
    expect(bank.status).not.toBe('error');
    expect((await storedDeals(tenantId)).map((deal) => deal.product)).toEqual(['קופת גמל']);
    const clientId = await withTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE tenant_id = $1 AND full_name = 'בדוי בנק'`, [tenantId]);
      return rows[0]!.id;
    });
    const card = await listClientAssets(tenantId, clientId);
    const bankAsset = card.assets.find((asset) => asset.outsideSystem)!;
    expect(bankAsset).toMatchObject({ managedByMe: false, institutionName: 'מנוהל בבנק (מחוץ למערכת)', managedLabel: 'מחוץ למערכת' });
    expect(card.totals).toMatchObject({ outsideAgorot: 5_000_000, managedAgorot: 10_000_000, externalAgorot: 0 });
    expect(card.totals.outsideExplanation).toContain(formatAgorotWords(5_000_000n));

    const board = (await dashboard(tenantId, 2026, 12, 'month')).board;
    const outside = board.kpis.find((kpi) => kpi.id === 'outside');
    expect(outside).toMatchObject({ label: 'נכסים מחוץ למערכת', value: 50000 });
    expect(outside?.explanation).toContain(formatAgorotWords(5_000_000n));
    expect(board.kpis.find((kpi) => kpi.id === 'aum')).toMatchObject({ value: 100000 });
  });

  it('blocks the import while errors remain, and a corrected re-upload is all updates', async () => {
    const buffer = await wideBook([
      { name: 'סינתטי תיקון', signedOn: '01/12/2027', products: { 'קופת גמל': { company: 'פניקס', amount: '₪ 1,200' } } },
    ]);
    const preview = await previewWorkbook(tenantId, buffer);
    expect(preview.canCommit).toBe(false);
    expect(preview.totals.suggestions).toBeGreaterThan(0);
    await expect(commitWorkbook(tenantId, buffer)).rejects.toMatchObject({ code: 'IMPORT_INVALID' });
    const cells = new Map<string, string>();
    for (const line of preview.lines) {
      for (const issue of line.issues ?? []) {
        if (issue.suggestion) cells.set(issue.key, issue.suggestion);
      }
    }
    await commitWorkbook(tenantId, buffer, { cells });
    const again = await previewWorkbook(tenantId, await correctedWorkbook(buffer, cells));
    expect(again.canCommit).toBe(true);
    expect(again.totals.problems).toBe(0);
    expect(again.lines.length).toBeGreaterThan(0);
    expect(again.lines.every((line) => line.status === 'update')).toBe(true);
  });

  it('counts imported new gatherings in dashboard scope and trailing, once', async () => {
    const file = await wideBook(
      [
        {
          name: 'בדוי גיוס דצמבר',
          signedOn: '05/12/2026',
          gathering: 'כן',
          products: {
            'ניהול תיקים': { company: 'אנליסט', amount: 400000 },
            'פוליסת חיסכון': { company: 'הפניקס', amount: 250000 },
          },
        },
      ],
      withGathering,
    );
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(true);
    expect(preview.totals.gatherings).toBe(2);
    const summary = await commitWorkbook(tenantId, file);
    expect(summary.deals).toBe(2);
    expect(summary.gatheringScopeLabel).toBe(preview.totals.gatheringScopeLabel);

    const stored = await withTenantTransaction(tenantId, async (db) =>
      queryRows<{ product: string; deal_status: string; deal_date: string; absorbed_on: string; has_snapshot: boolean; scope_net: string; recognized: string }>(
        db,
        `SELECT p.name_he AS product, d.deal_status, d.deal_date::text, d.absorbed_on::text,
                (d.calculation_snapshot IS NOT NULL) AS has_snapshot,
                (SELECT cl.net_agorot::text FROM commission_lines cl
                  WHERE cl.deal_id = d.id AND cl.kind = 'scope' AND cl.voided_at IS NULL) AS scope_net,
                d.recognized_net_scope::text AS recognized
         FROM deals d
         JOIN products p ON p.id = d.product_id
         WHERE d.tenant_id = $1
         ORDER BY p.name_he`,
        [tenantId],
      ),
    );
    expect(stored).toEqual([
      expect.objectContaining({ product: 'חיסכון', deal_status: 'ABSORBED', deal_date: '2026-12-05', absorbed_on: '2026-12-05', has_snapshot: true }),
      expect.objectContaining({ product: 'ניהול תיקים', deal_status: 'ABSORBED', deal_date: '2026-12-05', absorbed_on: '2026-12-05', has_snapshot: true }),
    ]);
    expect(stored.every((deal) => deal.scope_net != null && Number(deal.recognized) > 0)).toBe(true);

    const view = await dashboard(tenantId, 2026, 12, 'month');
    const scope = view.board.kpis.find((kpi) => kpi.id === 'scope')?.value;
    const trailing = view.board.kpis.find((kpi) => kpi.id === 'trailing')?.value;
    const scopeCard = view.cards.find((card) => card.id === 'scopeIncome')?.value;
    const salary = view.cards.find((card) => card.id === 'baseSalary')?.value;
    const aum = view.cards.find((card) => card.id === 'aum')?.value;
    const scopeShekels = Number(preview.totals.gatheringScopeLabel.replace(/[^\d.]/g, ''));
    const salaryShekels = Number(preview.totals.baseSalaryLabel.replace(/[^\d.]/g, ''));
    expect(scope).toBeCloseTo(scopeShekels, 2);
    expect(scopeCard).toBeCloseTo(scopeShekels, 2);
    expect(trailing).toBeCloseTo(salaryShekels, 2);
    expect(salary).toBeCloseTo(salaryShekels, 2);
    expect(aum).toBe(650000);

    const savingsTrail = await withTenantTransaction(tenantId, async (db) => {
      const ids = await queryRows<{ product_id: string; institution_id: string; balance: string }>(
        db,
        `SELECT a.product_id::text, a.institution_id::text, b.balance_agorot::text AS balance
         FROM client_assets a
         JOIN products p ON p.id = a.product_id
         JOIN client_asset_balances b ON b.asset_id = a.id
         WHERE a.tenant_id = $1 AND p.name_he = 'חיסכון'`,
        [tenantId],
      );
      const row = ids[0]!;
      return quoteTrailingNetAgorot(db, {
        productId: row.product_id,
        institutionId: row.institution_id,
        balanceAgorot: BigInt(row.balance),
      });
    });
    expect(savingsTrail).toBeGreaterThan(0);
    expect(salary! * 100).toBeGreaterThanOrEqual(savingsTrail!);

    const again = await commitWorkbook(tenantId, file);
    expect(again.deals).toBe(0);
    const second = await dashboard(tenantId, 2026, 12, 'month');
    expect(second.board.kpis.find((kpi) => kpi.id === 'scope')?.value).toBeCloseTo(scopeShekels, 2);
    expect(second.cards.find((card) => card.id === 'aum')?.value).toBe(650000);
  });

  it('keeps an empty company outside the managed-product column an error', async () => {
    const preview = await previewWorkbook(tenantId, await wideBook([{ name: 'בדוי חסר', products: { 'קופת גמל': { amount: 1000 } } }]));
    expect(preview.canCommit).toBe(false);
    expect(preview.lines.find((line) => line.status === 'error')?.outsideSystem).toBeFalsy();
  });

  it('blocks a wide file with one bad amount, then accepts an edited row and a skipped row', async () => {
    const rows = [
      {
        name: 'בדוי תקין',
        signedOn: '01/06/2026',
        gathering: 'כן',
        products: { 'קופת גמל': { company: 'הפניקס', amount: 100000 } },
      },
      {
        name: 'בדוי שגוי',
        signedOn: '01/06/2026',
        gathering: 'כן',
        products: { 'קופת גמל': { company: 'הפניקס', amount: 'לא-מספר' } },
      },
    ];
    const file = await wideBook(rows, { withGatheringColumn: true });
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(false);
    const broken = preview.lines.find((line) => line.status === 'error' && line.skipKey.startsWith('product:'));
    const amount = broken?.cells?.find((cell) => cell.key.endsWith('יתרה צבורה (₪)'));
    expect(broken?.errors.length).toBeGreaterThan(0);
    expect(amount?.key).toBeTruthy();
    await expect(commitWorkbook(tenantId, file)).rejects.toMatchObject({ code: 'IMPORT_INVALID' });

    const fixed = await previewWorkbook(tenantId, file, { cells: new Map([[amount!.key, '50000']]) });
    expect(fixed.lines.filter((line) => line.status === 'error')).toEqual([]);
    expect(fixed.canCommit).toBe(true);
    const summary = await commitWorkbook(tenantId, file, { cells: new Map([[amount!.key, '50000']]) });
    expect(summary).toMatchObject({ clients: 2, products: 2, deals: 2 });
    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ name: string; status: string; balance: string }>(
        db,
        `SELECT c.full_name AS name, d.deal_status AS status, a.balance_hint AS balance
         FROM clients c
         JOIN client_assets asset ON asset.client_id = c.id
         JOIN deals d ON d.client_id = c.id
         JOIN LATERAL (
           SELECT (b.balance_agorot / 100)::text AS balance_hint
           FROM client_asset_balances b WHERE b.asset_id = asset.id ORDER BY b.as_of DESC LIMIT 1
         ) a ON true
         WHERE c.tenant_id = $1
         ORDER BY c.full_name`,
        [tenantId],
      ),
    );
    expect(stored.map((row) => row.status)).toEqual(['ABSORBED', 'ABSORBED']);
    expect(stored.map((row) => Number(row.balance)).sort((left, right) => left - right)).toEqual([50000, 100000]);
  });

  it('skips the bad wide row and commits only the valid one', async () => {
    const file = await wideBook(
      [
        { name: 'בדוי נשאר', signedOn: '01/06/2026', products: { 'קופת גמל': { company: 'הפניקס', amount: 80000 } } },
        { name: 'בדוי נשאר', signedOn: '02/06/2026', products: { 'קופת גמל': { company: 'הפניקס', amount: 20000 } } },
      ],
      { withGatheringColumn: true },
    );
    const preview = await previewWorkbook(tenantId, file);
    expect(preview.canCommit).toBe(false);
    const clients = preview.lines.filter((line) => line.sheet === 'לקוחות' && line.status === 'error');
    expect(clients).toHaveLength(2);
    const skipped = await previewWorkbook(tenantId, file, { skipped: new Set([clients[1]!.skipKey]) });
    expect(skipped.lines.filter((line) => line.status === 'error')).toEqual([]);
    expect(skipped.canCommit).toBe(true);
    expect(skipped.lines.filter((line) => line.status === 'skipped').length).toBeGreaterThan(0);
    await commitWorkbook(tenantId, file, { skipped: new Set([clients[1]!.skipKey]) });
    const names = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ full_name: string; balance: string }>(
        db,
        `SELECT c.full_name, (b.balance_agorot / 100)::text AS balance
         FROM clients c
         JOIN client_assets a ON a.client_id = c.id
         JOIN client_asset_balances b ON b.asset_id = a.id
         WHERE c.tenant_id = $1`,
        [tenantId],
      ),
    );
    expect(names).toHaveLength(1);
    expect(names[0]?.full_name).toBe('בדוי נשאר');
    expect(Number(names[0]?.balance)).toBe(80000);
  });
});
