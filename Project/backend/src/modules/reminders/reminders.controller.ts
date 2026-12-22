import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import * as remindersService from './reminders.service.js';

const dismissSchema = z.object({
  kind: z.enum(['task', 'birthday', 'action', 'follow_up']),
  entityId: z.string().uuid(),
  occursOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

function requireSession(
  req: { auth?: { tenantId: string; userId: string } | undefined },
  res: { status: (code: number) => { json: (body: unknown) => void } },
) {
  const tenantId = req.auth?.tenantId;
  const userId = req.auth?.userId;
  if (!tenantId || !userId) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return { tenantId, userId };
}

export const remindersRouter = Router();

remindersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    res.json(await remindersService.listReminders(session.tenantId, session.userId));
  }),
);

remindersRouter.post(
  '/dismiss',
  asyncHandler(async (req, res) => {
    const session = requireSession(req, res);
    if (!session) return;
    const parsed = dismissSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי התזכורת לא תקינים' });
      return;
    }
    res.json(await remindersService.dismissReminder(session.tenantId, session.userId, parsed.data));
  }),
);
