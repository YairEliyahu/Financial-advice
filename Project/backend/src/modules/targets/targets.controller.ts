import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { PRODUCT_TYPES } from '../commission/catalog.js';
import { jerusalemToday } from '../dashboard/dates.js';
import * as targetsService from './targets.service.js';

const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const monthSchema = z.string().regex(/^\d{4}-\d{2}$/);

function tenantId(req: { auth?: { tenantId: string } }, res: { status: (code: number) => { json: (body: unknown) => void } }) {
  if (!req.auth) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return req.auth.tenantId;
}

export const targetsRouter = Router();

targetsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const month = typeof req.query.month === 'string' && monthSchema.safeParse(req.query.month).success
      ? req.query.month
      : jerusalemToday().slice(0, 7);
    res.json(await targetsService.getTargets(tenant, month));
  }),
);

targetsRouter.put(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const parsed = z
      .object({
        month: monthSchema,
        productType: z.enum(PRODUCT_TYPES).nullable().optional(),
        oneTimeShekels: money,
        monthlyShekels: money,
        commissionShekels: money,
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי היעד לא תקינים' });
      return;
    }
    res.json(
      await targetsService.saveTargets(tenant, {
        month: parsed.data.month,
        productType: parsed.data.productType ?? null,
        oneTimeShekels: parsed.data.oneTimeShekels,
        monthlyShekels: parsed.data.monthlyShekels,
        commissionShekels: parsed.data.commissionShekels,
      }),
    );
  }),
);

targetsRouter.post(
  '/copy',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const parsed = z.object({ month: monthSchema }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'חודש לא תקין' });
      return;
    }
    res.json(await targetsService.copyPreviousTargets(tenant, parsed.data.month));
  }),
);
