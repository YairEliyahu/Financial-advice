import { INHERITANCE_APPOINTMENT, INHERITANCE_TRANSFER } from '../../../../shared/appointment.js';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { PRODUCT_TYPES } from '../commission/catalog.js';
import { parsePagination, readQueryValue } from '../pagination.js';
import * as expectedService from './expected.service.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.string().regex(/^\d+(\.\d{1,2})?$/);

const estimateObject = z.object({
  companyId: z.string().uuid(),
  productId: z.string().uuid().optional(),
  productType: z.enum(PRODUCT_TYPES).optional(),
  depositKind: z.enum(['one_time', 'monthly']),
  amountShekels: money,
  expectedDate: dateSchema,
  clientId: z.string().uuid().optional(),
  issuanceFeePct: z.union([z.number().finite().nonnegative(), z.string().regex(/^\d+(\.\d{1,3})?$/)]).nullable().optional(),
  dealKindId: z.string().uuid().optional(),
  inheritanceOrigin: z.enum([INHERITANCE_TRANSFER, INHERITANCE_APPOINTMENT]).nullable().optional(),
});

const estimateSchema = estimateObject.refine((value) => value.productId != null || value.productType != null, { message: 'product' });

const createSchema = estimateObject
  .extend({
    clientId: z.string().uuid(),
    fromCompanyId: z.string().uuid().nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((value) => value.productId != null || value.productType != null, { message: 'product' });

function tenantId(req: { auth?: { tenantId: string } }, res: { status: (code: number) => { json: (body: unknown) => void } }) {
  if (!req.auth) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return req.auth.tenantId;
}

export const expectedRouter = Router();

expectedRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const pagination = parsePagination(req.query);
    const search = z.string().trim().max(120).optional().safeParse(readQueryValue(req.query.q) ?? undefined);
    const status = z.enum(['expected', 'in_progress', 'executed', 'cancelled']).optional().safeParse(readQueryValue(req.query.status) ?? undefined);
    if (!pagination.ok) {
      res.status(400).json({ error: 'העימוד לא תקין' });
      return;
    }
    if (!search.success || !status.success) {
      res.status(400).json({ error: 'הסינון לא תקין' });
      return;
    }
    res.json(
      await expectedService.listExpectedDeals(tenant, {
        ...(search.data ? { q: search.data } : {}),
        ...(status.data ? { status: status.data } : {}),
        limit: pagination.window.limit,
        offset: pagination.window.offset,
      }),
    );
  }),
);

expectedRouter.post(
  '/estimate',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const parsed = estimateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי העסקה הצפויה לא תקינים' });
      return;
    }
    res.json(await expectedService.estimateExpected(tenant, parsed.data));
  }),
);

expectedRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי העסקה הצפויה לא תקינים' });
      return;
    }
    const deal = await expectedService.createExpectedDeal(tenant, parsed.data);
    res.status(201).json({ deal });
  }),
);

expectedRouter.post(
  '/:id/execute',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ actualAmount: money }).safeParse(req.body);
    if (!id.success || !body.success) {
      res.status(400).json({ error: 'צריך סכום שנקלט' });
      return;
    }
    res.json({ deal: await expectedService.executeExpectedDeal(tenant, id.data, body.data.actualAmount) });
  }),
);

expectedRouter.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'העסקה הצפויה לא נמצאה' });
      return;
    }
    res.json({ deal: await expectedService.cancelExpectedDeal(tenant, id.data) });
  }),
);

expectedRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ status: z.enum(['expected', 'in_progress']) }).safeParse(req.body);
    if (!id.success || !body.success) {
      res.status(400).json({ error: 'סטטוס לא תקין' });
      return;
    }
    res.json({ deal: await expectedService.setExpectedStatus(tenant, id.data, body.data.status) });
  }),
);
