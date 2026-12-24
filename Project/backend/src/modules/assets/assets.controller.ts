import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import * as assetsService from './assets.service.js';
import * as balanceService from '../balances/balances.service.js';
import {
  assetInputError,
  balanceSchema,
  closeAssetSchema,
  createAssetSchema,
  isoDate,
  updateAssetSchema,
} from './assets.schema.js';

function requireUser(
  req: { auth?: { tenantId: string } | undefined },
  res: { status: (code: number) => { json: (body: unknown) => void } },
) {
  const tenantId = req.auth?.tenantId;
  if (!tenantId) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return tenantId;
}

function queryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function openingFrom(data: z.infer<typeof createAssetSchema>): assetsService.CreateAssetInput['opening'] {
  const hasOpening =
    data.asOf !== undefined ||
    data.balanceAgorot !== undefined ||
    data.monthlyDepositAgorot !== undefined ||
    data.oneTimeDepositAgorot !== undefined ||
    data.managementFeeRate !== undefined;
  if (!hasOpening) {
    return null;
  }
  return assetsService.toBalanceInput({
    asOf: data.asOf ?? data.openedOn,
    ...(data.balanceAgorot !== undefined ? { balanceAgorot: data.balanceAgorot } : {}),
    ...(data.monthlyDepositAgorot !== undefined ? { monthlyDepositAgorot: data.monthlyDepositAgorot } : {}),
    ...(data.oneTimeDepositAgorot !== undefined ? { oneTimeDepositAgorot: data.oneTimeDepositAgorot } : {}),
    ...(data.managementFeeRate !== undefined ? { managementFeeRate: data.managementFeeRate } : {}),
  });
}

export const clientAssetsRouter = Router();

clientAssetsRouter.get(
  '/:id/assets',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const query = z.object({ asOf: isoDate.optional() }).safeParse({ asOf: queryValue(req.query.asOf) });
    if (!id.success || !query.success) {
      res.status(400).json({ error: 'פרטי הנכס לא תקינים' });
      return;
    }
    const payload = query.data.asOf
      ? await assetsService.listClientAssets(tenantId, id.data, query.data.asOf)
      : await assetsService.listClientAssets(tenantId, id.data);
    res.json(payload);
  }),
);

clientAssetsRouter.post(
  '/:id/assets',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = createAssetSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({
        error: parsed.success ? 'פרטי הנכס לא תקינים' : assetInputError(parsed.error, 'פרטי הנכס לא תקינים'),
      });
      return;
    }
    const asset = await assetsService.createClientAsset(tenantId, id.data, {
      productId: parsed.data.productId,
      institutionId: parsed.data.institutionId,
      variantId: parsed.data.variantId ?? null,
      trackName: parsed.data.trackName ?? null,
      investmentTrackId: parsed.data.investmentTrackId ?? null,
      managedByMe: parsed.data.managedByMe ?? true,
      powerOfAttorney: parsed.data.powerOfAttorney === true,
      openedOn: parsed.data.openedOn,
      opening: openingFrom(parsed.data),
    });
    res.status(201).json({ asset });
  }),
);

clientAssetsRouter.post(
  '/:id/balances',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = z
      .object({
        asOf: isoDate,
        rows: z.array(z.object({ assetId: z.string().uuid(), balanceAgorot: z.number().int().nonnegative() })).min(1).max(200),
      })
      .safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי היתרות לא תקינים' });
      return;
    }
    const progress = await balanceService.updateClientBalances(tenantId, id.data, parsed.data);
    const payload = await assetsService.listClientAssets(tenantId, id.data);
    res.json({ ...payload, progressLabel: progress.label });
  }),
);

export const assetsRouter = Router();

assetsRouter.get(
  '/:id/balances',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const query = z.object({ asOf: isoDate.optional() }).safeParse({ asOf: queryValue(req.query.asOf) });
    if (!id.success || !query.success) {
      res.status(400).json({ error: 'פרטי היתרה לא תקינים' });
      return;
    }
    const payload = query.data.asOf
      ? await assetsService.listAssetBalances(tenantId, id.data, query.data.asOf)
      : await assetsService.listAssetBalances(tenantId, id.data);
    res.json(payload);
  }),
);

assetsRouter.post(
  '/:id/balances',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = balanceSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({
        error: parsed.success ? 'פרטי היתרה לא תקינים' : assetInputError(parsed.error, 'פרטי היתרה לא תקינים'),
      });
      return;
    }
    const asset = await assetsService.addAssetBalance(
      tenantId,
      id.data,
      assetsService.toBalanceInput({
        asOf: parsed.data.asOf,
        ...(parsed.data.balanceAgorot !== undefined ? { balanceAgorot: parsed.data.balanceAgorot } : {}),
        ...(parsed.data.monthlyDepositAgorot !== undefined ? { monthlyDepositAgorot: parsed.data.monthlyDepositAgorot } : {}),
        ...(parsed.data.oneTimeDepositAgorot !== undefined ? { oneTimeDepositAgorot: parsed.data.oneTimeDepositAgorot } : {}),
        ...(parsed.data.managementFeeRate !== undefined ? { managementFeeRate: parsed.data.managementFeeRate } : {}),
      }),
    );
    res.status(201).json({ asset });
  }),
);

assetsRouter.post(
  '/:id/cancel-preview',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = closeAssetSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי הסגירה לא תקינים' });
      return;
    }
    const preview = await assetsService.previewCancelAsset(tenantId, id.data, parsed.data.closedOn);
    res.json({ preview });
  }),
);

assetsRouter.post(
  '/:id/restore',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הנכס לא תקינים' });
      return;
    }
    const asset = await assetsService.restoreClientAsset(tenantId, id.data);
    res.json({ asset });
  }),
);

async function forgetMistakenAsset(
  req: { auth?: { tenantId: string } | undefined; params: { id?: string } },
  res: { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void },
) {
  const tenantId = requireUser(req, res);
  if (!tenantId) return;
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: 'פרטי הנכס לא תקינים' });
    return;
  }
  await assetsService.forgetClientAsset(tenantId, id.data);
  res.json({ ok: true });
}

assetsRouter.post('/:id/mistake', asyncHandler(forgetMistakenAsset));

assetsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const mode = queryValue(req.query.mode);
    if (mode != null && mode !== 'mistake') {
      res.status(400).json({ error: 'פרטי המחיקה לא תקינים' });
      return;
    }
    await forgetMistakenAsset(req, res);
  }),
);

assetsRouter.post(
  '/:id/close',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = closeAssetSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי הסגירה לא תקינים' });
      return;
    }
    const asset = await assetsService.closeClientAsset(tenantId, id.data, parsed.data.closedOn);
    res.json({ asset });
  }),
);

assetsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = updateAssetSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({
        error: parsed.success ? 'פרטי הנכס לא תקינים' : assetInputError(parsed.error, 'פרטי הנכס לא תקינים'),
      });
      return;
    }
    const data = parsed.data;
    const asset = await assetsService.updateClientAsset(tenantId, id.data, {
      ...(data.productId !== undefined ? { productId: data.productId } : {}),
      ...(data.institutionId !== undefined ? { institutionId: data.institutionId } : {}),
      ...(data.variantId !== undefined ? { variantId: data.variantId } : {}),
      ...(data.trackName !== undefined ? { trackName: data.trackName } : {}),
      ...(data.investmentTrackId !== undefined ? { investmentTrackId: data.investmentTrackId } : {}),
      ...(data.managedByMe !== undefined ? { managedByMe: data.managedByMe } : {}),
      ...(data.powerOfAttorney !== undefined ? { powerOfAttorney: data.powerOfAttorney } : {}),
      ...(data.openedOn !== undefined ? { openedOn: data.openedOn } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
    });
    res.json({ asset });
  }),
);
