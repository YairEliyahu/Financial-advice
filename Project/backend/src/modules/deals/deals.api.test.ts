import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app/createApp.js';

describe('phase 4 deal routes', () => {
  it('requires auth for preview, receipt, and client-left', async () => {
    const app = createApp();
    const id = '00000000-0000-4000-8000-000000000099';
    expect((await request(app).post('/api/commission/preview').send({})).status).toBe(401);
    expect((await request(app).patch(`/api/deals/${id}/receipt`).send({ receivedAgorot: '100' })).status).toBe(401);
    expect((await request(app).post(`/api/deals/${id}/client-left`).send({ leftOn: '2026-01-01' })).status).toBe(401);
  });
});
