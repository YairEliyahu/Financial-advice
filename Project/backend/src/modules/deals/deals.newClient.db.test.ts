import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../app/createApp.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { hashPassword } from '../auth/password.js';
import { idNumberBlindIndex } from '../clients/idNumber.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const databaseName = databaseUrl ? new URL(databaseUrl).pathname.replace(/^\//, '').split('?')[0] : '';

describe.skipIf(!databaseUrl || databaseName !== 'shadow_test')('inline client on deal create', () => {
  const tenantId = randomUUID();
  const userId = randomUUID();
  const sessionId = randomUUID();
  const phone = `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  const app = createApp();
  const cookie = `sl_session=${sessionId}`;
  const personalId = '000000018';
  const partnershipId = '000000026';
  const failedId = '000000034';
  let savingsId = '';
  let structuredId = '';
  let phoenixId = '';
  let bankId = '';

  beforeAll(async () => {
    process.env.ID_ENCRYPTION_KEY = process.env.ID_ENCRYPTION_KEY || 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=';
    const passwordHash = await hashPassword('new-client-deal');
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'לקוח מעסקה')`, [tenantId]);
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
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [randomUUID(), tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      const rows = await queryRows<{ savings_id: string; structured_id: string; phoenix_id: string; bank_id: string }>(
        db,
        `SELECT savings.id AS savings_id,
                structured.id AS structured_id,
                phoenix.id AS phoenix_id,
                bank.id AS bank_id
         FROM products savings
         JOIN products structured ON structured.tenant_id = savings.tenant_id AND structured.name_he = 'מוצר מובנה'
         JOIN manufacturers phoenix ON phoenix.tenant_id = savings.tenant_id AND phoenix.name_he = 'הפניקס'
         JOIN manufacturers bank ON bank.tenant_id = savings.tenant_id AND bank.name_he = 'מנוהל בבנק (מחוץ למערכת)'
         WHERE savings.tenant_id = $1 AND savings.name_he = 'חיסכון'`,
        [tenantId],
      );
      const row = rows[0];
      if (!row) throw new Error('CATALOG');
      savingsId = row.savings_id;
      structuredId = row.structured_id;
      phoenixId = row.phoenix_id;
      bankId = row.bank_id;
    });
  });

  afterAll(async () => {
    if (!databaseUrl || databaseName !== 'shadow_test') return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  async function clientCount(idNumber: string): Promise<number> {
    const hash = idNumberBlindIndex(idNumber);
    const rows = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ count: number }>(
        db,
        `SELECT count(*)::int AS count FROM clients WHERE tenant_id = $2 AND id_number_hash = $1`,
        [hash, tenantId],
      ),
    );
    return rows[0]?.count ?? 0;
  }

  function savingsDeal(extra: Record<string, unknown> = {}) {
    return {
      manufacturerId: phoenixId,
      productId: savingsId,
      dealDate: '2026-12-02',
      expectedAmount: '1000000',
      ...extra,
    };
  }

  it('creates the client and the deal together, including גיוס אישי and the scope oracle', async () => {
    const created = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({
        ...savingsDeal(),
        newClient: { fullName: 'לקוח אישי בדיקה', idNumber: personalId, phone: null, acquisitionType: 'גיוס אישי' },
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.deal.breakdown.map((line: { text: string }) => line.text).join('\n')).toContain('3,813.56');
    const clientId = created.body.deal.clientId as string;
    const listed = await request(app).get('/api/clients?pageSize=50').set('Cookie', cookie);
    const client = listed.body.clients.find((row: { id: string }) => row.id === clientId);
    expect(client).toMatchObject({ fullName: 'לקוח אישי בדיקה', sourceLabel: 'גיוס אישי', phone: null });
    expect(client.idNumberMasked).toContain('0018');
    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ phone: string | null; source: string }>(
        db,
        `SELECT c.phone, src.name_he AS source
         FROM clients c
         JOIN client_sources src ON src.id = c.source_id
         WHERE c.id = $1`,
        [clientId],
      ),
    );
    expect(stored[0]).toEqual({ phone: null, source: 'גיוס אישי' });
  });

  it('creates one client and every deal in a batch for גיוס שותפות', async () => {
    const created = await request(app)
      .post('/api/deals/batch')
      .set('Cookie', cookie)
      .send({
        newClient: {
          fullName: 'לקוח שותפות בדיקה',
          idNumber: partnershipId,
          phone: '0509998877',
          source: 'גיוס שותפות',
        },
        deals: [savingsDeal({ note: 'ראשון', expectedAmount: '100000' }), savingsDeal({ note: 'שני', expectedAmount: '250000' })],
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.deals).toHaveLength(2);
    const clientId = created.body.deals[0].clientId as string;
    expect(created.body.deals[1].clientId).toBe(clientId);
    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{ clients: number; deals: number; phone: string; source: string }>(
        db,
        `SELECT (SELECT count(*)::int FROM clients WHERE id = $1) AS clients,
                (SELECT count(*)::int FROM deals WHERE client_id = $1) AS deals,
                c.phone,
                src.name_he AS source
         FROM clients c
         JOIN client_sources src ON src.id = c.source_id
         WHERE c.id = $1`,
        [clientId],
      ),
    );
    expect(stored[0]).toEqual({ clients: 1, deals: 2, phone: '0509998877', source: 'גיוס שותפות' });
  });

  it('rolls the new client back when a deal in the batch fails validation', async () => {
    const created = await request(app)
      .post('/api/deals/batch')
      .set('Cookie', cookie)
      .send({
        newClient: { fullName: 'לקוח שנכשל בדיקה', idNumber: failedId, acquisitionType: 'גיוס אישי' },
        deals: [
          savingsDeal(),
          {
            manufacturerId: bankId,
            productId: structuredId,
            dealDate: '2026-12-02',
            expectedAmount: '1000000',
            depositType: 'one_time',
            oneTimeAmount: '1000000',
            issuanceFeePct: '2',
          },
        ],
      });
    expect(created.status).toBeGreaterThanOrEqual(400);
    expect(await clientCount(failedId)).toBe(0);
  });

  it('rolls a single deal back when the issuance fee is below 3', async () => {
    const lowId = '000000042';
    const created = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({
        manufacturerId: bankId,
        productId: structuredId,
        dealDate: '2026-12-02',
        expectedAmount: '1000000',
        depositType: 'one_time',
        oneTimeAmount: '1000000',
        issuanceFeePct: '2.5',
        newClient: { fullName: 'לקוח עמלה נמוכה', idNumber: lowId, acquisitionType: 'גיוס שותפות' },
      });
    expect(created.status).toBe(422);
    expect(await clientCount(lowId)).toBe(0);
  });

  it('rejects a missing name, id, acquisition, both ids, neither id, and a duplicate id', async () => {
    const base = savingsDeal();
    const missingName = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({ ...base, newClient: { idNumber: '000000059', acquisitionType: 'גיוס אישי' } });
    expect(missingName.status).toBe(400);

    const missingId = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({ ...base, newClient: { fullName: 'לקוח בלי זהות', acquisitionType: 'גיוס אישי' } });
    expect(missingId.status).toBe(400);

    const missingAcquisition = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({ ...base, newClient: { fullName: 'לקוח בלי גיוס', idNumber: '000000067' } });
    expect(missingAcquisition.status).toBe(400);

    const neither = await request(app).post('/api/deals').set('Cookie', cookie).send(base);
    expect(neither.status).toBe(400);

    const existing = await request(app).get('/api/clients?q=000000018').set('Cookie', cookie);
    const clientId = existing.body.clients[0].id as string;
    const both = await request(app)
      .post('/api/deals')
      .set('Cookie', cookie)
      .send({
        ...base,
        clientId,
        newClient: { fullName: 'לקוח כפול בחירה', idNumber: '000000075', acquisitionType: 'גיוס אישי' },
      });
    expect(both.status).toBe(400);

    const duplicate = await request(app)
      .post('/api/deals/batch')
      .set('Cookie', cookie)
      .send({
        newClient: { fullName: 'לקוח זהות תפוסה', idNumber: personalId, acquisitionType: 'גיוס שותפות' },
        deals: [savingsDeal({ expectedAmount: '50000' })],
      });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('כבר קיים לקוח עם תעודת זהות זו');
    expect(duplicate.body.client).toEqual({ id: clientId, fullName: 'לקוח אישי בדיקה' });
    expect(await clientCount(personalId)).toBe(1);
    expect(await clientCount('000000075')).toBe(0);
    expect(await clientCount(failedId)).toBe(0);
  });
});
