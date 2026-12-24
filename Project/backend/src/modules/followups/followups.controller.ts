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
        clientId: z.string().uuid().optional(),
        prospectName: z.string().max(120).optional(),
        prospectPhone: z.string().max(40).nullable().optional(),
        meetingOn: day,
        potentialShekels: money.optional(),
        nextMeetingOn: day.nullable().optional(),
        note: z.string().max(2000).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי הפולואפ לא תקינים' });
      return;
    }
    const prospectName = parsed.data.prospectName?.trim() ?? '';
    if (!parsed.data.clientId && !prospectName) {
      res.status(400).json({ error: 'צריך שם מתעניין או לקוח קיים' });
      return;
    }
    res.status(201).json({
      followUp: await followUps.createFollowUp(tenant, {
        clientId: parsed.data.clientId ?? null,
        prospectName: prospectName || null,
        prospectPhone: parsed.data.prospectPhone ?? null,
        meetingOn: parsed.data.meetingOn,
        potentialShekels: parsed.data.potentialShekels ?? '0',
        nextMeetingOn: parsed.data.nextMeetingOn ?? null,
        note: parsed.data.note ?? null,
      }),
    });
  }),
);

followUpsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = z
      .object({
        nextMeetingOn: day.nullable().optional(),
        note: z.string().max(2000).nullable().optional(),
      })
      .safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי הפולואפ לא תקינים' });
      return;
    }
    res.json({
      followUp: await followUps.updateFollowUp(tenant, id.data, {
        ...(parsed.data.nextMeetingOn !== undefined ? { nextMeetingOn: parsed.data.nextMeetingOn } : {}),
        ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
      }),
    });
  }),
);

followUpsRouter.post(
  '/:id/won',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הפולואפ לא תקינים' });
      return;
    }
    res.json(await followUps.markFollowUpWon(tenant, id.data));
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
