import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import * as portfolioService from './portfolio.service.js';

function tenantId(req: { auth?: { tenantId: string } }, res: { status: (code: number) => { json: (body: unknown) => void } }) {
  if (!req.auth) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return req.auth.tenantId;
}

function queryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

const breakdownQuery = z.object({
  dimension: z.enum(['company', 'product']).optional(),
  companyId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
});

export const portfolioRouter = Router();

portfolioRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    const parsed = breakdownQuery.safeParse({
      dimension: queryValue(req.query.dimension),
      companyId: queryValue(req.query.companyId),
      productId: queryValue(req.query.productId),
    });
    if (!parsed.success) {
      res.status(400).json({ error: 'הסינון לא תקין' });
      return;
    }
    res.json(
      await portfolioService.portfolioBreakdown(tenant, {
        dimension: parsed.data.dimension ?? 'company',
        companyId: parsed.data.companyId ?? null,
        productId: parsed.data.productId ?? null,
      }),
    );
  }),
);

export const birthdaysRouter = Router();

birthdaysRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenant = tenantId(req, res);
    if (!tenant) return;
    res.json(await portfolioService.birthdaysThisWeek(tenant));
  }),
);
