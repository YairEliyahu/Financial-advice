import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import * as followUps from './followups.service.js';

const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function tenantId(req: { auth?: { tenantId: string } }, res: { status: (code: number) => { json: (body: unknown) => void } }) {
  if (!req.auth) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return req.auth.tenantId;
}

export const followUpsRouter = Router();

followUpsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const status = z.enum(['open', 'won', 'lost']).safeParse(req.query.status);
    const archived = req.query.archived === '1';
    res.json({
      followUps: await followUps.listFollowUps(tenant, {
        ...(status.success ? { status: status.data } : {}),
        archived,
      }),
    });
  }),
);

followUpsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const parsed = z
      .object({
        clientId: z.string().uuid(),
        meetingOn: day,
        potentialShekels: money,
        nextMeetingOn: day.nullable().optional(),
        note: z.string().max(2000).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי הפולואפ לא תקינים' });
      return;
    }
    res.status(201).json({
      followUp: await followUps.createFollowUp(tenant, {
        clientId: parsed.data.clientId,
        meetingOn: parsed.data.meetingOn,
        potentialShekels: parsed.data.potentialShekels,
        nextMeetingOn: parsed.data.nextMeetingOn ?? null,
        note: parsed.data.note ?? null,
      }),
    });
  }),
);

followUpsRouter.post(
  '/:id/lost',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הפולואפ לא תקינים' });
      return;
    }
    res.json({ followUp: await followUps.markFollowUpLost(tenant, id.data) });
  }),
);

followUpsRouter.post(
  '/:id/archive',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הפולואפ לא תקינים' });
      return;
    }
    res.json({ followUp: await followUps.archiveFollowUp(tenant, id.data) });
  }),
);
