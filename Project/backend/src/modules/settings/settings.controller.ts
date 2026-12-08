import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import * as settingsService from './settings.service.js';

const nameSchema = z.object({ nameHe: z.string().trim().min(2).max(120) });
const idSchema = z.string().uuid();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const decimalSchema = z.string().regex(/^\d+(\.\d+)?$/);
const kindSchema = z.enum(['scope', 'ongoing_deposits', 'trailing', 'success_fee']);

function authTenant(res: { status: (code: number) => { json: (body: unknown) => void } }, tenantId: string | undefined) {
  if (!tenantId) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return tenantId;
}

export const settingsRouter = Router();

settingsRouter.get(
  '/products',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    res.json(await settingsService.listProducts(tenantId));
  }),
);

settingsRouter.post(
  '/products',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const parsed = nameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'שם המוצר לא תקין' });
      return;
    }
    res.status(201).json({ product: await settingsService.createProduct(tenantId, parsed.data.nameHe) });
  }),
);

settingsRouter.patch(
  '/products/:id',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = nameSchema.partial().extend({ active: z.boolean().optional() }).safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי המוצר לא תקינים' });
      return;
    }
    const input: { nameHe?: string; active?: boolean } = {};
    if (parsed.data.nameHe != null) input.nameHe = parsed.data.nameHe;
    if (parsed.data.active != null) input.active = parsed.data.active;
    res.json({ product: await settingsService.updateProduct(tenantId, id.data, input) });
  }),
);

settingsRouter.get(
  '/institutions',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    res.json(await settingsService.listInstitutions(tenantId));
  }),
);

settingsRouter.post(
  '/institutions',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const parsed = nameSchema.extend({ institutionTypeId: z.string().uuid().nullable() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי המוסד לא תקינים' });
      return;
    }
    res.status(201).json({ institution: await settingsService.createInstitution(tenantId, parsed.data) });
  }),
);

settingsRouter.patch(
  '/institutions/:id',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = z
      .object({
        nameHe: z.string().trim().min(2).max(120).optional(),
        institutionTypeId: z.string().uuid().nullable().optional(),
      })
      .safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי המוסד לא תקינים' });
      return;
    }
    const input: { nameHe?: string; institutionTypeId?: string | null } = {};
    if (parsed.data.nameHe != null) input.nameHe = parsed.data.nameHe;
    if (parsed.data.institutionTypeId !== undefined) input.institutionTypeId = parsed.data.institutionTypeId;
    res.json({ institution: await settingsService.updateInstitution(tenantId, id.data, input) });
  }),
);

function namedRoutes(path: 'sources' | 'statuses' | 'deal-kinds') {
  const list =
    path === 'sources'
      ? settingsService.listSources
      : path === 'statuses'
        ? settingsService.listStatuses
        : settingsService.listDealKinds;
  const create =
    path === 'sources'
      ? (tenantId: string, body: { nameHe: string; countsAsRaise?: boolean | undefined }) =>
          settingsService.createSource(tenantId, body.nameHe)
      : path === 'statuses'
        ? (tenantId: string, body: { nameHe: string; countsAsRaise?: boolean | undefined }) =>
            settingsService.createStatus(tenantId, body.nameHe)
        : (tenantId: string, body: { nameHe: string; countsAsRaise?: boolean | undefined }) =>
            settingsService.createDealKind(tenantId, { nameHe: body.nameHe, countsAsRaise: body.countsAsRaise ?? true });
  const update =
    path === 'sources'
      ? (tenantId: string, id: string, body: { nameHe?: string | undefined; countsAsRaise?: boolean | undefined }) =>
          settingsService.updateSource(tenantId, id, body.nameHe ?? '')
      : path === 'statuses'
        ? (tenantId: string, id: string, body: { nameHe?: string | undefined; countsAsRaise?: boolean | undefined }) =>
            settingsService.updateStatus(tenantId, id, body.nameHe ?? '')
        : (tenantId: string, id: string, body: { nameHe?: string | undefined; countsAsRaise?: boolean | undefined }) => {
            const input: { nameHe?: string; countsAsRaise?: boolean } = {};
            if (body.nameHe != null) input.nameHe = body.nameHe;
            if (body.countsAsRaise != null) input.countsAsRaise = body.countsAsRaise;
            return settingsService.updateDealKind(tenantId, id, input);
          };
  const key = path === 'deal-kinds' ? 'dealKinds' : path;

  settingsRouter.get(
    `/${path}`,
    asyncHandler(async (req, res) => {
      const tenantId = authTenant(res, req.auth?.tenantId);
      if (!tenantId) return;
      res.json({ [key]: await list(tenantId) });
    }),
  );
  settingsRouter.post(
    `/${path}`,
    asyncHandler(async (req, res) => {
      const tenantId = authTenant(res, req.auth?.tenantId);
      if (!tenantId) return;
      const parsed = nameSchema.extend({ countsAsRaise: z.boolean().optional() }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'השם לא תקין' });
        return;
      }
      res.status(201).json(await create(tenantId, parsed.data));
    }),
  );
  settingsRouter.patch(
    `/${path}/:id`,
    asyncHandler(async (req, res) => {
      const tenantId = authTenant(res, req.auth?.tenantId);
      if (!tenantId) return;
      const id = idSchema.safeParse(req.params.id);
      const parsed = nameSchema.partial().extend({ countsAsRaise: z.boolean().optional() }).safeParse(req.body);
      if (!id.success || !parsed.success || parsed.data.nameHe == null && path !== 'deal-kinds') {
        res.status(400).json({ error: 'העדכון לא תקין' });
        return;
      }
      res.json(await update(tenantId, id.data, parsed.data));
    }),
  );
}

namedRoutes('sources');
namedRoutes('statuses');
namedRoutes('deal-kinds');

settingsRouter.get(
  '/investment-tracks',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    res.json({ tracks: await settingsService.listInvestmentTracks(tenantId) });
  }),
);

settingsRouter.post(
  '/investment-tracks',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const parsed = nameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'שם המסלול לא תקין' });
      return;
    }
    res.status(201).json({ track: await settingsService.createInvestmentTrack(tenantId, parsed.data.nameHe) });
  }),
);

settingsRouter.patch(
  '/investment-tracks/:id',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = nameSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'שם המסלול לא תקין' });
      return;
    }
    res.json({ track: await settingsService.renameInvestmentTrack(tenantId, id.data, parsed.data.nameHe) });
  }),
);

settingsRouter.get(
  '/versions',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    res.json({ versions: await settingsService.listVersions(tenantId) });
  }),
);

settingsRouter.get(
  '/versions/:id',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'מזהה הגרסה לא תקין' });
      return;
    }
    res.json(await settingsService.getVersion(tenantId, id.data));
  }),
);

settingsRouter.post(
  '/versions',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const parsed = z.object({ validFrom: dateSchema }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'תאריך הגרסה לא תקין' });
      return;
    }
    res.status(201).json(await settingsService.openVersion(tenantId, parsed.data.validFrom));
  }),
);

const rateWriteSchema = z.object({
  ruleId: idSchema.nullable().optional(),
  productId: idSchema,
  variantId: idSchema.nullable().optional(),
  institutionTypeId: idSchema.nullable().optional(),
  institutionId: idSchema.nullable().optional(),
  kind: kindSchema,
  rateType: z.enum(['per_million', 'percent', 'fixed', 'none']),
  rateValue: decimalSchema.nullable(),
  capShekels: decimalSchema.nullable().optional(),
  calculationBase: z.enum(['aum', 'annual_deposits', 'premium']).nullable().optional(),
  paymentFrequency: z.enum(['one_time', 'annual', 'monthly']),
  requiresManualAmount: z.boolean().optional(),
});

settingsRouter.put(
  '/rates',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const parsed = rateWriteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'התעריף לא תקין' });
      return;
    }
    res.json(
      await settingsService.saveRate(tenantId, parsed.data.ruleId ?? null, {
        productId: parsed.data.productId,
        variantId: parsed.data.variantId ?? null,
        institutionTypeId: parsed.data.institutionTypeId ?? null,
        institutionId: parsed.data.institutionId ?? null,
        kind: parsed.data.kind,
        rateType: parsed.data.rateType,
        rateValue: parsed.data.rateType === 'none' ? null : parsed.data.rateValue,
        capShekels: parsed.data.capShekels ?? null,
        calculationBase: parsed.data.calculationBase ?? null,
        paymentFrequency: parsed.data.paymentFrequency,
        requiresManualAmount: parsed.data.requiresManualAmount ?? false,
      }),
    );
  }),
);

settingsRouter.delete(
  '/rates/:id',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'התעריף לא תקין' });
      return;
    }
    res.json(await settingsService.removeRate(tenantId, id.data));
  }),
);

settingsRouter.put(
  '/versions/:id/rates',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = z.object({ ruleId: idSchema, rateValue: decimalSchema }).safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'התעריף לא תקין' });
      return;
    }
    res.json(await settingsService.replaceRate(tenantId, id.data, parsed.data.ruleId, parsed.data.rateValue));
  }),
);

settingsRouter.put(
  '/versions/:id/splits',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = z.object({ rate: decimalSchema, productId: idSchema.nullable().optional() }).safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'חלק השותף לא תקין' });
      return;
    }
    res.json(await settingsService.replaceSplit(tenantId, id.data, parsed.data.rate, parsed.data.productId ?? null));
  }),
);

settingsRouter.put(
  '/versions/:id/clawback',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = z.object({ withinMonths: z.number().int().positive(), percent: decimalSchema }).safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'כלל ההחזר לא תקין' });
      return;
    }
    res.json(await settingsService.replaceClawback(tenantId, id.data, parsed.data));
  }),
);

settingsRouter.put(
  '/clawback-tiers',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const parsed = z
      .object({
        tiers: z.array(
          z.object({
            fromMonth: z.number().int().nonnegative(),
            toMonth: z.number().int().positive().nullable(),
            percent: decimalSchema,
            productScope: z.enum(['pension', 'provident', 'study_fund', 'investment_provident', 'savings']),
            institutionId: idSchema.nullable(),
          }),
        ),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'כלל ההחזר לא תקין' });
      return;
    }
    res.json(await settingsService.saveClawbackTiers(tenantId, parsed.data.tiers));
  }),
);

settingsRouter.put(
  '/versions/:id/decisions',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = z
      .object({
        key: z.enum([
          'scope_precedence',
          'success_fee_base',
          'annual_payment_month',
          'phoenix_entity',
          'migdal_entity',
          'clawback_base',
          'pension_ongoing_base',
        ]),
        status: z.enum(['open', 'decided']),
        value: z.string().trim().min(1).max(80).nullable(),
      })
      .refine((value) => value.key !== 'clawback_base' || value.value === 'gross_incl_vat' || value.value === 'agent_net', {
        message: 'clawback base',
      })
      .safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'ההחלטה לא תקינה' });
      return;
    }
    res.json(await settingsService.replaceDecision(tenantId, id.data, parsed.data));
  }),
);

settingsRouter.post(
  '/quote',
  asyncHandler(async (req, res) => {
    const tenantId = authTenant(res, req.auth?.tenantId);
    if (!tenantId) return;
    const parsed = z
      .object({
        productId: idSchema,
        variantId: idSchema.nullable().optional(),
        institutionId: idSchema,
        kind: kindSchema,
        dealDate: dateSchema,
        baseAgorot: z.string().regex(/^\d+$/),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'בקשת החישוב לא תקינה' });
      return;
    }
    res.json({
      quote: await settingsService.quote(tenantId, {
        productId: parsed.data.productId,
        variantId: parsed.data.variantId ?? null,
        institutionId: parsed.data.institutionId,
        kind: parsed.data.kind,
        dealDate: parsed.data.dealDate,
        baseAgorot: parsed.data.baseAgorot,
      }),
    });
  }),
);
