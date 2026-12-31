import { INHERITANCE_APPOINTMENT, INHERITANCE_TRANSFER } from '../../../../shared/appointment.js';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { listProducts, PRODUCT_TYPES } from '../commission/catalog.js';
import { monthBounds, yearBounds } from '../dashboard/dates.js';
import { parsePagination, readQueryValue } from '../pagination.js';
import * as dealsService from './deals.service.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.union([z.number().finite().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]);
const agorot = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]);

const depositType = z.enum(['monthly', 'one_time', 'both']);

const previewObject = z.object({
  manufacturerId: z.string().uuid(),
  productType: z.enum(PRODUCT_TYPES).optional(),
  productId: z.string().uuid().optional(),
  variantId: z.string().uuid().nullable().optional(),
  dealKindId: z.string().uuid().optional(),
  assetId: z.string().uuid().nullable().optional(),
  investmentTrackId: z.string().uuid().nullable().optional(),
  dealDate: dateSchema,
  expectedAmount: money.optional(),
  calculationBaseAmount: money.optional(),
  manualAmount: money.optional(),
  clientId: z.string().uuid().optional(),
  depositType: depositType.optional(),
  oneTimeAmount: money.optional(),
  monthlyDeposit: money.optional(),
  topUp: z.boolean().optional(),
  issuanceFeePct: z.union([z.number().finite().nonnegative(), z.string().regex(/^\d+(\.\d{1,3})?$/)]).nullable().optional(),
  inheritanceOrigin: z.enum([INHERITANCE_TRANSFER, INHERITANCE_APPOINTMENT]).nullable().optional(),
});

const previewSchema = previewObject
  .refine((value) => value.productId != null || value.productType != null, {
    message: 'product',
  })
  .refine((value) => value.expectedAmount != null || value.depositType != null, { message: 'amount' });

const dealExtras = {
  note: z.string().trim().max(2000).optional(),
  policyNumber: z.string().trim().max(80).optional(),
};

const recruitmentSource = z.enum(['גיוס אישי', 'גיוס שותפות']);

const newClientSchema = z
  .object({
    fullName: z.string().trim().min(1).max(120),
    idNumber: z.string().trim().min(4).max(20),
    phone: z.union([z.string().trim().max(40), z.null()]).optional(),
    acquisitionType: recruitmentSource.optional(),
    source: recruitmentSource.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.acquisitionType == null && value.source == null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'acquisition', path: ['acquisitionType'] });
    }
  })
  .transform((value) => ({
    fullName: value.fullName,
    idNumber: value.idNumber,
    phone: value.phone && value.phone.trim() !== '' ? value.phone.trim() : null,
    acquisitionType: (value.acquisitionType ?? value.source)!,
  }));

function exactlyOneClient(value: { clientId?: string | undefined; newClient?: unknown }): boolean {
  return (value.clientId != null) !== (value.newClient != null);
}

const createSchema = previewObject
  .extend({
    clientId: z.string().uuid().optional(),
    newClient: newClientSchema.optional(),
    followUpId: z.string().uuid().optional(),
    absorbImmediately: z.boolean().optional(),
    ...dealExtras,
  })
  .refine(exactlyOneClient, { message: 'client' })
  .refine((value) => value.productId != null || value.productType != null, { message: 'product' })
  .refine((value) => value.expectedAmount != null || value.depositType != null, { message: 'amount' });

const batchItemSchema = previewObject
  .extend(dealExtras)
  .refine((value) => value.productId != null || value.productType != null, { message: 'product' })
  .refine((value) => value.expectedAmount != null || value.depositType != null, { message: 'amount' });

const batchEnvelope = z
  .object({
    clientId: z.string().uuid().optional(),
    newClient: newClientSchema.optional(),
    followUpId: z.string().uuid().optional(),
    absorbImmediately: z.boolean().optional(),
    deals: z.array(z.unknown()).min(1).max(12),
  })
  .refine(exactlyOneClient, { message: 'client' });

const absorbSchema = z.object({
  actualAmount: money.optional(),
  calculationBaseAmount: money.optional(),
  manualAmount: money.optional(),
  depositType: depositType.optional(),
  oneTimeAmount: money.optional(),
  monthlyDeposit: money.optional(),
  absorbedOn: dateSchema.optional(),
});

const reconcileSchema = z.object({
  status: z.enum(['MATCHED', 'DISCREPANCY']),
  note: z.string().trim().max(2000).optional(),
});

const patchSchema = z
  .object({
    clientId: z.string().uuid().optional(),
    manufacturerId: z.string().uuid().optional(),
    productType: z.enum(PRODUCT_TYPES).optional(),
    productId: z.string().uuid().optional(),
    variantId: z.string().uuid().nullable().optional(),
    dealKindId: z.string().uuid().optional(),
    investmentTrackId: z.string().uuid().nullable().optional(),
    assetId: z.string().uuid().nullable().optional(),
    dealDate: dateSchema.optional(),
    expectedAmount: money.optional(),
    calculationBaseAmount: money.nullable().optional(),
    manualAmount: money.nullable().optional(),
    depositType: depositType.optional(),
    oneTimeAmount: money.nullable().optional(),
    monthlyDeposit: money.nullable().optional(),
    reconciliationStatus: z.enum(['PENDING_REVIEW', 'MATCHED', 'DISCREPANCY']).optional(),
    note: z.string().trim().max(2000).nullable().optional(),
    actualAmount: money.optional(),
    issuanceFeePct: z.union([z.number().finite().nonnegative(), z.string().regex(/^\d+(\.\d{1,3})?$/)]).nullable().optional(),
    inheritanceOrigin: z.enum([INHERITANCE_TRANSFER, INHERITANCE_APPOINTMENT]).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'empty' });

const receiptSchema = z.object({ receivedAgorot: agorot });
const clientLeftSchema = z.object({ leftOn: dateSchema });

function quoteFrom(data: z.infer<typeof previewSchema>): dealsService.QuoteRequest {
  return {
    ...(data.productType != null ? { productType: data.productType } : {}),
    ...(data.productId != null ? { productId: data.productId } : {}),
    ...(data.variantId !== undefined ? { variantId: data.variantId } : {}),
    ...(data.dealKindId != null ? { dealKindId: data.dealKindId } : {}),
    ...(data.investmentTrackId !== undefined ? { investmentTrackId: data.investmentTrackId } : {}),
    ...(data.assetId !== undefined ? { assetId: data.assetId } : {}),
    ...(data.clientId != null ? { clientId: data.clientId } : {}),
    manufacturerId: data.manufacturerId,
    dealDate: data.dealDate,
    aumAmount: data.expectedAmount ?? data.oneTimeAmount ?? '0',
    ...(data.calculationBaseAmount != null ? { calculationBaseAmount: data.calculationBaseAmount } : {}),
    ...(data.manualAmount != null ? { manualAmount: data.manualAmount } : {}),
    ...(data.depositType != null ? { depositType: data.depositType } : {}),
    ...(data.oneTimeAmount != null ? { oneTimeAmount: data.oneTimeAmount } : {}),
    ...(data.monthlyDeposit != null ? { monthlyDeposit: data.monthlyDeposit } : {}),
    ...(data.topUp != null ? { topUp: data.topUp } : {}),
    ...(data.issuanceFeePct != null ? { issuanceFeePct: data.issuanceFeePct } : {}),
    ...(data.inheritanceOrigin !== undefined ? { inheritanceOrigin: data.inheritanceOrigin } : {}),
  };
}

export const dealsRouter = Router();

dealsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const month = typeof req.query.month === 'string' ? req.query.month : '';
    const year = typeof req.query.year === 'string' ? req.query.year : '';
    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      res.status(400).json({ error: 'העימוד לא תקין' });
      return;
    }
    const search = z.string().trim().max(120).optional().safeParse(readQueryValue(req.query.q) ?? undefined);
    const manufacturer = z.string().uuid().optional().safeParse(readQueryValue(req.query.manufacturerId) ?? undefined);
    const status = z.enum(['SUBMITTED', 'ABSORBED', 'CHURNED']).optional().safeParse(readQueryValue(req.query.dealStatus) ?? undefined);
    const clientsRaw = readQueryValue(req.query.clients);
    const clientIds =
      typeof clientsRaw === 'string' && clientsRaw.trim() !== ''
        ? clientsRaw
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean)
        : [];
    const clients = z.array(z.string().uuid()).max(50).safeParse(clientIds);
    if (!search.success || !manufacturer.success || !status.success || !clients.success) {
      res.status(400).json({ error: 'הסינון לא תקין' });
      return;
    }
    let range: { start: string; end: string } | undefined;
    if (month !== '') {
      if (!/^\d{4}-\d{2}$/.test(month)) {
        res.status(400).json({ error: 'חודש לא תקין' });
        return;
      }
      const monthNumber = Number(month.slice(5, 7));
      if (monthNumber < 1 || monthNumber > 12) {
        res.status(400).json({ error: 'חודש לא תקין' });
        return;
      }
      range = monthBounds(Number(month.slice(0, 4)), monthNumber);
    } else if (year !== '') {
      if (!/^\d{4}$/.test(year)) {
        res.status(400).json({ error: 'שנה לא תקינה' });
        return;
      }
      range = yearBounds(Number(year));
    }
    const page = await dealsService.listDeals(auth.tenantId, {
      ...(range ? { range } : {}),
      ...(search.data ? { q: search.data } : {}),
      ...(manufacturer.data ? { manufacturerId: manufacturer.data } : {}),
      ...(status.data ? { dealStatus: status.data } : {}),
      ...(clients.data.length > 0 ? { clientIds: clients.data } : {}),
      ...pagination.window,
    });
    const features = await dealsService.clawbackEnabled(auth.tenantId);
    res.json({ ...page, clawbackEnabled: features });
  }),
);

dealsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי העסקה לא תקינים' });
      return;
    }
    const deal = await dealsService.createDeal(
      auth.tenantId,
      {
        ...quoteFrom(parsed.data),
        ...(parsed.data.clientId != null ? { clientId: parsed.data.clientId } : {}),
        ...(parsed.data.newClient != null ? { newClient: parsed.data.newClient } : {}),
        ...(parsed.data.note != null ? { note: parsed.data.note } : {}),
        ...(parsed.data.policyNumber != null ? { policyNumber: parsed.data.policyNumber } : {}),
      },
      parsed.data.followUpId,
      { absorbImmediately: parsed.data.absorbImmediately === true },
    );
    res.status(201).json({ deal });
  }),
);

dealsRouter.post(
  '/batch',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const envelope = batchEnvelope.safeParse(req.body);
    if (!envelope.success) {
      res.status(400).json({ error: 'פרטי העסקה לא תקינים' });
      return;
    }
    const deals = [];
    for (let index = 0; index < envelope.data.deals.length; index += 1) {
      const parsed = batchItemSchema.safeParse(envelope.data.deals[index]);
      if (!parsed.success) {
        res.status(400).json({ error: `מוצר ${index + 1}: פרטי העסקה לא תקינים` });
        return;
      }
      deals.push(parsed.data);
    }
    const created = await dealsService.createDealsBatch(auth.tenantId, {
      ...(envelope.data.clientId != null ? { clientId: envelope.data.clientId } : {}),
      ...(envelope.data.newClient != null ? { newClient: envelope.data.newClient } : {}),
      ...(envelope.data.followUpId ? { followUpId: envelope.data.followUpId } : {}),
      absorbImmediately: envelope.data.absorbImmediately === true,
      deals: deals.map((item) => ({
        ...quoteFrom(item),
        ...(item.note != null ? { note: item.note } : {}),
        ...(item.policyNumber != null ? { policyNumber: item.policyNumber } : {}),
      })),
    });
    res.status(201).json({ deals: created });
  }),
);

dealsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = patchSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי העדכון לא תקינים' });
      return;
    }
    const data = parsed.data;
    const deal = await dealsService.updateDeal(auth.tenantId, id.data, {
      ...(data.clientId != null ? { clientId: data.clientId } : {}),
      ...(data.manufacturerId != null ? { manufacturerId: data.manufacturerId } : {}),
      ...(data.productType != null ? { productType: data.productType } : {}),
      ...(data.productId != null ? { productId: data.productId } : {}),
      ...(data.variantId !== undefined ? { variantId: data.variantId } : {}),
      ...(data.dealKindId != null ? { dealKindId: data.dealKindId } : {}),
      ...(data.inheritanceOrigin !== undefined ? { inheritanceOrigin: data.inheritanceOrigin } : {}),
    ...(data.investmentTrackId !== undefined ? { investmentTrackId: data.investmentTrackId } : {}),
      ...(data.assetId !== undefined ? { assetId: data.assetId } : {}),
      ...(data.dealDate != null ? { dealDate: data.dealDate } : {}),
      ...(data.expectedAmount != null ? { expectedAmount: data.expectedAmount } : {}),
      ...(data.calculationBaseAmount !== undefined ? { calculationBaseAmount: data.calculationBaseAmount } : {}),
      ...(data.manualAmount !== undefined ? { manualAmount: data.manualAmount } : {}),
      ...(data.depositType != null ? { depositType: data.depositType } : {}),
      ...(data.oneTimeAmount !== undefined ? { oneTimeAmount: data.oneTimeAmount } : {}),
      ...(data.monthlyDeposit !== undefined ? { monthlyDeposit: data.monthlyDeposit } : {}),
      ...(data.reconciliationStatus != null ? { reconciliationStatus: data.reconciliationStatus } : {}),
      ...(data.note !== undefined ? { note: data.note } : {}),
      ...(data.actualAmount != null ? { actualAmount: data.actualAmount } : {}),
      ...(data.issuanceFeePct != null ? { issuanceFeePct: data.issuanceFeePct } : {}),
    });
    res.json({ deal });
  }),
);

dealsRouter.post(
  '/:id/absorb',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = absorbSchema.safeParse(req.body ?? {});
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'סכום הקליטה לא תקין' });
      return;
    }
    const deal = await dealsService.absorbDeal(
      auth.tenantId,
      id.data,
      {
        ...(parsed.data.actualAmount != null ? { actualAmount: parsed.data.actualAmount } : {}),
        ...(parsed.data.calculationBaseAmount != null
          ? { calculationBaseAmount: parsed.data.calculationBaseAmount }
          : {}),
        ...(parsed.data.manualAmount != null ? { manualAmount: parsed.data.manualAmount } : {}),
        ...(parsed.data.depositType != null ? { depositType: parsed.data.depositType } : {}),
        ...(parsed.data.oneTimeAmount != null ? { oneTimeAmount: parsed.data.oneTimeAmount } : {}),
        ...(parsed.data.monthlyDeposit != null ? { monthlyDeposit: parsed.data.monthlyDeposit } : {}),
      },
      parsed.data.absorbedOn ? { absorbedOn: parsed.data.absorbedOn } : {},
    );
    res.json({ deal });
  }),
);

dealsRouter.patch(
  '/:id/receipt',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = receiptSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'סכום ההתקבלות לא תקין' });
      return;
    }
    const received = typeof parsed.data.receivedAgorot === 'number' ? String(parsed.data.receivedAgorot) : parsed.data.receivedAgorot;
    const deal = await dealsService.recordReceipt(auth.tenantId, id.data, received);
    res.json({ deal });
  }),
);

dealsRouter.post(
  '/:id/client-left',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = clientLeftSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'תאריך העזיבה לא תקין' });
      return;
    }
    const result = await dealsService.clientLeft(auth.tenantId, id.data, parsed.data.leftOn);
    res.json(result);
  }),
);

dealsRouter.post(
  '/:id/reconciliation',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = reconcileSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'סימון ההלימה לא תקין' });
      return;
    }
    if (parsed.data.status === 'DISCREPANCY' && (parsed.data.note ?? '').length === 0) {
      res.status(422).json({ error: 'לפער צריך לכתוב הערה' });
      return;
    }
    const deal = await dealsService.reconcileDeal(auth.tenantId, id.data, {
      status: parsed.data.status,
      note: parsed.data.note ?? null,
    });
    res.json({ deal });
  }),
);

export const commissionRouter = Router();

commissionRouter.get('/products', (_req, res) => {
  res.json({ products: listProducts() });
});

commissionRouter.post(
  '/preview',
  asyncHandler(async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'נדרשת התחברות' });
      return;
    }
    const parsed = previewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'נתוני התצוגה המקדימה לא תקינים' });
      return;
    }
    const preview = await dealsService.preview(auth.tenantId, quoteFrom(parsed.data));
    res.json(preview);
  }),
);
