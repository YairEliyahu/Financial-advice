import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { parsePagination, readQueryValue } from '../pagination.js';
import * as feedbackService from './feedback.service.js';
import { createFeedbackSchema, patchFeedbackSchema } from './feedback.schema.js';

const idSchema = z.string().uuid();

function requireSession(req: { auth?: { tenantId: string; userId: string } | undefined }, res: { status: (code: number) => { json: (body: unknown) => void } }) {
  const tenantId = req.auth?.tenantId;
  const userId = req.auth?.userId;
  if (!tenantId || !userId) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return { tenantId, userId };
}

function queryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

export const feedbackRouter = Router();

feedbackRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const parsed = createFeedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'ההערה לא תקינה' });
      return;
    }
    const note = await feedbackService.createNote(session.tenantId, session.userId, {
      path: parsed.data.path,
      body: parsed.data.body,
      viewport: parsed.data.viewport,
      kind: parsed.data.kind ?? null,
    });
    res.status(201).json({ note });
  }),
);

feedbackRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const raw = queryValue(req.query.status);
    if (raw != null && raw !== '' && raw !== 'open' && raw !== 'done') {
      res.status(400).json({ error: 'סינון הסטטוס לא תקין' });
      return;
    }
    const search = z.string().trim().max(200).optional().safeParse(queryValue(req.query.q) ?? undefined);
    const pagination = parsePagination(req.query);
    if (!search.success) {
      res.status(400).json({ error: 'הסינון לא תקין' });
      return;
    }
    if (!pagination.ok) {
      res.status(400).json({ error: 'העימוד לא תקין' });
      return;
    }
    const status = raw === 'open' || raw === 'done' ? raw : null;
    res.json(
      await feedbackService.listNotes(session.tenantId, {
        status,
        ...(search.data ? { q: search.data } : {}),
        ...pagination.window,
      }),
    );
  }),
);

feedbackRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = patchFeedbackSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'עדכון ההערה לא תקין' });
      return;
    }
    res.json({ note: await feedbackService.setStatus(session.tenantId, id.data, parsed.data.status) });
  }),
);
