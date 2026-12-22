import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './createApp.js';

const app = createApp();

describe('API', () => {
  it('GET /health returns ok', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it('rejects a login body without a phone and password', async () => {
    const response = await request(app).post('/api/auth/login').send({});
    expect(response.status).toBe(400);
  });

  it('rejects the current user without a session cookie', async () => {
    const response = await request(app).get('/api/auth/me');
    expect(response.status).toBe(401);
  });

  it('rejects logout without a session cookie', async () => {
    const response = await request(app).post('/api/auth/logout');
    expect(response.status).toBe(401);
  });

  it('rejects tenant routes without a session cookie', async () => {
    const routes = [
      '/api/clients',
      '/api/deals',
      '/api/dashboard',
      '/api/expected-deals',
      '/api/targets',
      '/api/forecast',
      '/api/agreements/current',
      '/api/manufacturers',
      '/api/commission/products',
      '/api/settings/products',
      '/api/settings/institutions',
      '/api/settings/sources',
      '/api/settings/statuses',
      '/api/settings/deal-kinds',
      '/api/settings/versions',
      '/api/clients/export',
      '/api/clients/00000000-0000-4000-8000-000000000001',
    ];
    for (const route of routes) {
      const response = await request(app).get(route);
      expect(response.status).toBe(401);
    }
    const preview = await request(app).post('/api/commission/preview').send({});
    expect(preview.status).toBe(401);
    const quote = await request(app).post('/api/settings/quote').send({});
    expect(quote.status).toBe(401);
    const rateUpdate = await request(app)
      .put('/api/settings/versions/00000000-0000-4000-8000-000000000099/rates')
      .send({});
    expect(rateUpdate.status).toBe(401);
    const clientUpdate = await request(app)
      .patch('/api/clients/00000000-0000-4000-8000-000000000001')
      .send({ fullName: 'לקוח לדוגמה', status: 'ACTIVE' });
    expect(clientUpdate.status).toBe(401);
    const clientImport = await request(app).post('/api/clients/import');
    expect(clientImport.status).toBe(401);
    const clientMerge = await request(app)
      .post('/api/clients/00000000-0000-4000-8000-000000000001/merge')
      .send({ absorbClientId: '00000000-0000-4000-8000-000000000002' });
    expect(clientMerge.status).toBe(401);
    const clientArchive = await request(app).post('/api/clients/00000000-0000-4000-8000-000000000001/archive');
    expect(clientArchive.status).toBe(401);
    const clientRestore = await request(app).post('/api/clients/00000000-0000-4000-8000-000000000001/restore');
    expect(clientRestore.status).toBe(401);
    const dealUpdate = await request(app)
      .patch('/api/deals/00000000-0000-4000-8000-000000000002')
      .send({ reconciliationStatus: 'PENDING_REVIEW' });
    expect(dealUpdate.status).toBe(401);
    const ranged = await request(app).get('/api/dashboard?range=quarter');
    expect(ranged.status).toBe(401);
    const assetList = await request(app).get('/api/clients/00000000-0000-4000-8000-000000000001/assets');
    expect(assetList.status).toBe(401);
    const assetCreate = await request(app)
      .post('/api/clients/00000000-0000-4000-8000-000000000001/assets')
      .send({});
    expect(assetCreate.status).toBe(401);
    const balanceList = await request(app).get('/api/assets/00000000-0000-4000-8000-000000000003/balances');
    expect(balanceList.status).toBe(401);
    const balanceCreate = await request(app)
      .post('/api/assets/00000000-0000-4000-8000-000000000003/balances')
      .send({});
    expect(balanceCreate.status).toBe(401);
    const assetEdit = await request(app)
      .patch('/api/assets/00000000-0000-4000-8000-000000000003')
      .send({ trackName: '100' });
    expect(assetEdit.status).toBe(401);
    const assetClose = await request(app)
      .post('/api/assets/00000000-0000-4000-8000-000000000003/close')
      .send({ closedOn: '2026-01-01' });
    expect(assetClose.status).toBe(401);
    const taskList = await request(app).get('/api/tasks?due=today');
    expect(taskList.status).toBe(401);
    const taskCreateOffice = await request(app).post('/api/tasks').send({});
    expect(taskCreateOffice.status).toBe(401);
    const reminderList = await request(app).get('/api/reminders');
    expect(reminderList.status).toBe(401);
    const clientTasks = await request(app).get('/api/clients/00000000-0000-4000-8000-000000000001/tasks');
    expect(clientTasks.status).toBe(401);
    const taskCreate = await request(app)
      .post('/api/clients/00000000-0000-4000-8000-000000000001/tasks')
      .send({});
    expect(taskCreate.status).toBe(401);
    const taskPatch = await request(app)
      .patch('/api/clients/00000000-0000-4000-8000-000000000001/tasks/00000000-0000-4000-8000-000000000004')
      .send({ done: true });
    expect(taskPatch.status).toBe(401);
    const kindList = await request(app).get('/api/settings/task-kinds');
    expect(kindList.status).toBe(401);
    const feedbackList = await request(app).get('/api/feedback');
    expect(feedbackList.status).toBe(401);
    const feedbackCreate = await request(app).post('/api/feedback').send({ body: 'הערה' });
    expect(feedbackCreate.status).toBe(401);
    const feedbackPatch = await request(app)
      .patch('/api/feedback/00000000-0000-4000-8000-000000000005')
      .send({ status: 'done' });
    expect(feedbackPatch.status).toBe(401);
  });

  it('rejects client and deal updates without a session', async () => {
    const malformed = await request(app).patch('/api/clients/not-a-uuid').send({ fullName: 'לקוח' });
    expect(malformed.status).toBe(401);
    const emptyDeal = await request(app).patch('/api/deals/00000000-0000-4000-8000-000000000002').send({});
    expect(emptyDeal.status).toBe(401);
    expect(emptyDeal.body).toEqual({ error: 'נדרשת התחברות' });
  });
});
