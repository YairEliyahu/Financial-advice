import { INHERITANCE_APPOINTMENT, INHERITANCE_TRANSFER } from '../../../../shared/appointment.js';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { DomainError } from '../../domain/errors.js';
import { parsePagination } from '../pagination.js';
import * as clientsService from './clients.service.js';
import { MAX_IMPORT_BYTES, type RowOverride } from './bookImport.js';
import * as bookImportService from './bookImport.service.js';
import { e2eImportHook, wantsNdjson, writeImportStream } from './bookImport.stream.js';
import * as balanceService from '../balances/balances.service.js';
import { previewFormProduct } from './clientFormProducts.js';
import { clientCommissionSummary } from './clientCommissions.js';
import { withTenantTransaction } from '../../db/transaction.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optionalDate = dateSchema.nullable().optional();
const optionalText = z.string().trim().max(500).nullable().optional();
const agorotField = z.number().int().nonnegative();

const formProductSchema = z.object({
  assetId: z.string().uuid().optional(),
  institutionId: z.string().uuid(),
  productId: z.string().uuid(),
  policyNumber: z.string().trim().max(80).nullable().optional(),
  investmentTrackId: z.string().uuid().nullable().optional(),
  balanceAgorot: agorotField.nullable().optional(),
  monthlyDepositAgorot: agorotField.nullable().optional(),
  oneTimeDepositAgorot: agorotField.nullable().optional(),
  joinedOn: optionalDate,
  newGathering: z.boolean().optional(),
  powerOfAttorney: z.boolean().optional(),
  dealKindId: z.string().uuid().optional(),
  inheritanceOrigin: z.enum([INHERITANCE_TRANSFER, INHERITANCE_APPOINTMENT]).nullable().optional(),
});

function productRowErrors(error: z.ZodError): Array<{ index: number; message: string }> | null {
  const rows: Array<{ index: number; message: string }> = [];
  for (const issue of error.issues) {
    if (issue.path[0] !== 'products' || typeof issue.path[1] !== 'number') continue;
    const field = issue.path[2];
    const negative = issue.code === 'too_small' && (field === 'balanceAgorot' || field === 'monthlyDepositAgorot' || field === 'oneTimeDepositAgorot');
    const message =
      field === 'policyNumber'
        ? 'מספר הפוליסה ארוך מדי'
        : negative
          ? 'סכום לא יכול להיות שלילי'
          : 'פרטי המוצר לא תקינים';
    if (!rows.some((row) => row.index === issue.path[1] && row.message === message)) {
      rows.push({ index: issue.path[1], message });
    }
  }
  return rows.length > 0 ? rows : null;
}

export const createClientSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  idNumber: z.string().trim().min(4).max(20).optional(),
  birthDate: dateSchema.optional(),
  isBasePortfolio: z.boolean().optional(),
  phone: optionalText,
  email: z.string().trim().email().max(200).nullable().optional().or(z.literal('')),
  joinedOn: optionalDate,
  sourceId: z.string().uuid().nullable().optional(),
  statusId: z.string().uuid().nullable().optional(),
  notes: optionalText,
  lastContactOn: optionalDate,
  nextContactOn: optionalDate,
  nextActionText: z.string().trim().max(120).nullable().optional().or(z.literal('')),
  nextActionDate: optionalDate,
  products: z.array(formProductSchema).max(100).optional(),
});

const updateSchema = createClientSchema
  .partial()
  .extend({
    birthDate: dateSchema.nullable().optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    needsReview: z.literal(false).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'empty' });

const listQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  sourceId: z.string().uuid().optional(),
  statusId: z.string().uuid().optional(),
  needsReview: z.enum(['true', 'false']).optional(),
  manufacturerId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  sort: z.enum(['name', 'age', 'joined', 'nextAction']).optional(),
  archived: z.enum(['true', 'false']).optional(),
  quietMonths: z.enum(['3', '6']).optional(),
  staleQuarter: z.enum(['true', 'false']).optional(),
  overdueNextAction: z.enum(['true', 'false']).optional(),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

const workbookUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMPORT_BYTES },
});

const institutionTypesSchema = z.record(z.string().trim().min(1).max(120), z.enum(['insurance', 'investment_house']));

function parseInstitutionTypes(raw: unknown): Record<string, 'insurance' | 'investment_house'> | null {
  if (raw == null || raw === '') return {};
  if (typeof raw !== 'string') return null;
  try {
    const parsed = institutionTypesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const rowOverridesSchema = z.record(
  z.string().trim().min(1).max(200),
  z
    .object({
      newRecruitment: z.boolean().optional(),
      dealDate: z.string().trim().max(10).nullable().optional(),
      monthlyDeposit: z.string().trim().max(30).nullable().optional(),
    })
    .strict(),
);

function parseRowOverrides(raw: unknown): Map<string, RowOverride> | null {
  if (raw == null || raw === '') return new Map();
  if (typeof raw !== 'string') return null;
  try {
    const parsed = rowOverridesSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    return new Map(
      Object.entries(parsed.data).map(([key, value]) => [
        key,
        {
          ...(value.newRecruitment !== undefined ? { newRecruitment: value.newRecruitment } : {}),
          ...(value.dealDate !== undefined ? { dealDate: value.dealDate } : {}),
          ...(value.monthlyDeposit !== undefined ? { monthlyDeposit: value.monthlyDeposit } : {}),
        },
      ]),
    );
  } catch {
    return null;
  }
}

const BAD_OVERRIDES = 'השינויים בתצוגה המקדימה לא תקינים';

const cellEditsSchema = z.record(z.string().trim().min(1).max(200), z.string().max(500));
const ignoredSchema = z.array(z.string().trim().min(1).max(200)).max(2000);

function parseCellEdits(raw: unknown): Map<string, string> | null {
  if (raw == null || raw === '') return new Map();
  if (typeof raw !== 'string') return null;
  try {
    const parsed = cellEditsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || Object.keys(parsed.data).length > 2000) return null;
    return new Map(Object.entries(parsed.data));
  } catch {
    return null;
  }
}

function parseIgnored(raw: unknown): Set<string> | null {
  if (raw == null || raw === '') return new Set();
  if (typeof raw !== 'string') return null;
  try {
    const parsed = ignoredSchema.safeParse(JSON.parse(raw));
    return parsed.success ? new Set(parsed.data) : null;
  } catch {
    return null;
  }
}

function readWorkbook(
  req: Parameters<ReturnType<typeof workbookUpload.single>>[0],
  res: { status: (code: number) => { json: (body: unknown) => void } },
  next: (error?: unknown) => void,
): void {
  workbookUpload.single('file')(req, res as never, (error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'הקובץ גדול מ-5MB' });
      return;
    }
    next(error);
  });
}

function queryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function listFilter(query: z.infer<typeof listQuerySchema>): clientsService.ClientListQuery {
  const filter: clientsService.ClientListQuery = {};
  if (query.q) filter.q = query.q;
  if (query.sourceId) filter.sourceId = query.sourceId;
  if (query.statusId) filter.statusId = query.statusId;
  if (query.needsReview != null) filter.needsReview = query.needsReview === 'true';
  if (query.manufacturerId) filter.manufacturerId = query.manufacturerId;
  if (query.productId) filter.productId = query.productId;
  if (query.sort) filter.sort = query.sort;
  if (query.archived === 'true') filter.archived = true;
  if (query.quietMonths === '3' || query.quietMonths === '6') filter.quietMonths = Number(query.quietMonths) as 3 | 6;
  if (query.staleQuarter === 'true') filter.staleQuarter = true;
  if (query.overdueNextAction === 'true') filter.overdueNextAction = true;
  return filter;
}

function requireUser(req: { auth?: { tenantId: string } | undefined }, res: { status: (code: number) => { json: (body: unknown) => void } }) {
  const tenantId = req.auth?.tenantId;
  if (!tenantId) {
    res.status(401).json({ error: 'נדרשת התחברות' });
    return null;
  }
  return tenantId;
}

export const clientsRouter = Router();

clientsRouter.get(
  '/export',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const parsed = listQuerySchema.safeParse({
      q: queryValue(req.query.q),
      sourceId: queryValue(req.query.sourceId),
      statusId: queryValue(req.query.statusId),
      needsReview: queryValue(req.query.needsReview),
      manufacturerId: queryValue(req.query.manufacturerId),
      productId: queryValue(req.query.productId),
      sort: queryValue(req.query.sort),
      archived: queryValue(req.query.archived),
      quietMonths: queryValue(req.query.quietMonths),
      staleQuarter: queryValue(req.query.staleQuarter),
      overdueNextAction: queryValue(req.query.overdueNextAction),
    });
    if (!parsed.success) {
      res.status(400).json({ error: 'הסינון לא תקין' });
      return;
    }
    const file = await clientsService.exportClients(tenantId, listFilter(parsed.data));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''%D7%9C%D7%A7%D7%95%D7%97%D7%95%D7%AA.xlsx");
    res.send(file);
  }),
);

clientsRouter.get(
  '/import-template',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const file = await bookImportService.buildTenantTemplate(tenantId);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''%D7%99%D7%99%D7%91%D7%95%D7%90-%D7%9C%D7%A7%D7%95%D7%97%D7%95%D7%AA.xlsx");
    res.send(file);
  }),
);

clientsRouter.post(
  '/import-preview',
  readWorkbook,
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'צריך לבחור קובץ אקסל' });
      return;
    }
    if (!file.originalname.toLowerCase().endsWith('.xlsx')) {
      throw new DomainError('IMPORT_FILE_TYPE');
    }
    const institutionTypes = parseInstitutionTypes(req.body?.institutionTypes);
    const overrides = parseRowOverrides(req.body?.overrides);
    const cells = parseCellEdits(req.body?.cells);
    const ignored = parseIgnored(req.body?.ignored);
    const skipped = parseIgnored(req.body?.skipped);
    if (!institutionTypes || !overrides || !cells || !ignored || !skipped) {
      res.status(400).json({ error: BAD_OVERRIDES });
      return;
    }
    const hook = e2eImportHook(req);
    const run = async (onProgress?: (event: import('./importProgress.js').ImportProgress) => Promise<void>) => {
      if (await balanceService.isBalanceWorkbook(file.buffer)) {
        await onProgress?.({ stage: 'read', label: 'קורא את הקובץ', done: 1, total: 1, percent: 50 });
        const preview = await balanceService.previewBalanceWorkbook(tenantId, file.buffer);
        await onProgress?.({
          stage: 'check',
          label: `בודק שורות (${preview.lines.length}/${preview.lines.length})`,
          done: preview.lines.length,
          total: preview.lines.length,
          percent: 100,
        });
        return preview;
      }
      return bookImportService.previewWorkbook(tenantId, file.buffer, {
        overrides,
        cells,
        ignored,
        skipped,
        institutionTypes,
        ...(onProgress ? { onProgress } : {}),
      });
    };
    if (wantsNdjson(req)) {
      await writeImportStream(req, res, 'preview', hook.paceMs, async (onProgress) => ({ preview: await run(onProgress) }));
      return;
    }
    res.json({ preview: await run() });
  }),
);

clientsRouter.post(
  '/import-corrected',
  readWorkbook,
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'צריך לבחור קובץ אקסל' });
      return;
    }
    if (!file.originalname.toLowerCase().endsWith('.xlsx')) {
      throw new DomainError('IMPORT_FILE_TYPE');
    }
    const cells = parseCellEdits(req.body?.cells);
    if (!cells) {
      res.status(400).json({ error: BAD_OVERRIDES });
      return;
    }
    const buffer = await bookImportService.correctedWorkbook(file.buffer, cells);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="import-corrected.xlsx"');
    res.send(buffer);
  }),
);

clientsRouter.post(
  '/import-commit',
  readWorkbook,
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'צריך לבחור קובץ אקסל' });
      return;
    }
    if (!file.originalname.toLowerCase().endsWith('.xlsx')) {
      throw new DomainError('IMPORT_FILE_TYPE');
    }
    const institutionTypes = parseInstitutionTypes(req.body?.institutionTypes);
    if (!institutionTypes) {
      res.status(400).json({ error: 'סוגי החברות החדשות לא תקינים' });
      return;
    }
    const overrides = parseRowOverrides(req.body?.overrides);
    const cells = parseCellEdits(req.body?.cells);
    const ignored = parseIgnored(req.body?.ignored);
    const skipped = parseIgnored(req.body?.skipped);
    if (!overrides || !cells || !ignored || !skipped) {
      res.status(400).json({ error: BAD_OVERRIDES });
      return;
    }
    const approvedRaw = Number(req.body?.approvedFixes);
    const approvedFixes = Number.isInteger(approvedRaw) && approvedRaw >= 0 && approvedRaw <= 5000 ? approvedRaw : 0;
    const hook = e2eImportHook(req);
    const run = async (onProgress?: (event: import('./importProgress.js').ImportProgress) => Promise<void>) => {
      if (await balanceService.isBalanceWorkbook(file.buffer)) {
        await onProgress?.({ stage: 'read', label: 'קורא את הקובץ', done: 1, total: 1, percent: 20 });
        await onProgress?.({ stage: 'dashboard', label: 'מעדכן דאשבורד', done: 0, total: 1, percent: 80 });
        const summary = await balanceService.commitBalanceWorkbook(tenantId, file.buffer);
        await onProgress?.({ stage: 'dashboard', label: 'מעדכן דאשבורד', done: 1, total: 1, percent: 100 });
        return summary;
      }
      return bookImportService.commitWorkbook(tenantId, file.buffer, {
        institutionTypes,
        overrides,
        cells,
        ignored,
        skipped,
        approvedFixes,
        fileName: file.originalname,
        ...(hook.failAfter ? { failAfter: hook.failAfter } : {}),
        ...(onProgress ? { onProgress } : {}),
      });
    };
    if (wantsNdjson(req)) {
      await writeImportStream(req, res, 'commit', hook.paceMs, async (onProgress) => ({ summary: await run(onProgress) }));
      return;
    }
    const summary = await run();
    res.status(201).json({ summary });
  }),
);

clientsRouter.post(
  '/import',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'צריך לבחור קובץ אקסל' });
      return;
    }
    if (!file.originalname.toLowerCase().endsWith('.xlsx')) {
      throw new DomainError('IMPORT_FILE_TYPE');
    }
    const summary = await clientsService.importClientWorkbook(tenantId, file.buffer, file.originalname);
    res.status(201).json({ summary });
  }),
);

clientsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const parsed = listQuerySchema.safeParse({
      q: queryValue(req.query.q),
      sourceId: queryValue(req.query.sourceId),
      statusId: queryValue(req.query.statusId),
      needsReview: queryValue(req.query.needsReview),
      manufacturerId: queryValue(req.query.manufacturerId),
      productId: queryValue(req.query.productId),
      sort: queryValue(req.query.sort),
      archived: queryValue(req.query.archived),
      quietMonths: queryValue(req.query.quietMonths),
      staleQuarter: queryValue(req.query.staleQuarter),
      overdueNextAction: queryValue(req.query.overdueNextAction),
    });
    const pagination = parsePagination(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'הסינון לא תקין' });
      return;
    }
    if (!pagination.ok) {
      res.status(400).json({ error: 'העימוד לא תקין' });
      return;
    }
    const page = await clientsService.listClients(tenantId, { ...listFilter(parsed.data), ...pagination.window });
    res.json(page);
  }),
);

clientsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const parsed = createClientSchema.safeParse(req.body);
    if (!parsed.success) {
      const rows = productRowErrors(parsed.error);
      res.status(rows ? 422 : 400).json(rows ? { error: 'יש שגיאות במוצרים', rows } : { error: 'פרטי הלקוח לא תקינים' });
      return;
    }
    const email = parsed.data.email === '' ? null : parsed.data.email;
    const client = await clientsService.createClient(tenantId, {
      fullName: parsed.data.fullName,
      isBasePortfolio: parsed.data.isBasePortfolio ?? false,
      ...(parsed.data.idNumber != null ? { idNumber: parsed.data.idNumber } : {}),
      ...(parsed.data.birthDate != null ? { birthDate: parsed.data.birthDate } : {}),
      ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone } : {}),
      ...(email !== undefined ? { email } : {}),
      ...(parsed.data.joinedOn !== undefined ? { joinedOn: parsed.data.joinedOn } : {}),
      ...(parsed.data.sourceId !== undefined ? { sourceId: parsed.data.sourceId } : {}),
      ...(parsed.data.statusId !== undefined ? { statusId: parsed.data.statusId } : {}),
      ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
      ...(parsed.data.lastContactOn !== undefined ? { lastContactOn: parsed.data.lastContactOn } : {}),
      ...(parsed.data.nextContactOn !== undefined ? { nextContactOn: parsed.data.nextContactOn } : {}),
      ...(parsed.data.nextActionText !== undefined ? { nextActionText: parsed.data.nextActionText || null } : {}),
      ...(parsed.data.nextActionDate !== undefined ? { nextActionDate: parsed.data.nextActionDate } : {}),
      ...(parsed.data.products != null ? { products: parsed.data.products } : {}),
    });
    res.status(201).json({ client });
  }),
);

clientsRouter.post(
  '/product-preview',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const parsed = formProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי המוצר לא תקינים' });
      return;
    }
    const preview = await withTenantTransaction(tenantId, (db) => previewFormProduct(db, parsed.data));
    res.json({ preview });
  }),
);

clientsRouter.get(
  '/balance-export',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const file = await balanceService.exportCurrentBalances(tenantId);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''%D7%99%D7%AA%D7%A8%D7%95%D7%AA.xlsx");
    res.send(file);
  }),
);

const contactSchema = z
  .object({
    happenedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().trim().max(120).nullable().optional(),
  })
  .refine((value) => {
    const [year, month, day] = value.happenedOn.split('-').map(Number);
    const probe = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
    return probe.getUTCFullYear() === year && probe.getUTCMonth() === (month ?? 0) - 1 && probe.getUTCDate() === day;
  });

clientsRouter.post(
  '/:id/contact',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = contactSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'תאריך הקשר לא תקין' });
      return;
    }
    const client = await clientsService.recordContact(tenantId, id.data, {
      happenedOn: parsed.data.happenedOn,
      note: parsed.data.note ?? null,
    });
    res.status(201).json({ client });
  }),
);

clientsRouter.get(
  '/:id/activity',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הלקוח לא תקינים' });
      return;
    }
    res.json({ events: await clientsService.clientActivity(tenantId, id.data) });
  }),
);

clientsRouter.get(
  '/:id/commissions',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const range = z
      .object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .safeParse({
        from: Array.isArray(req.query.from) ? req.query.from[0] : req.query.from,
        to: Array.isArray(req.query.to) ? req.query.to[0] : req.query.to,
      });
    if (!id.success || !range.success) {
      res.status(400).json({ error: 'פרטי הלקוח לא תקינים' });
      return;
    }
    const summary = await clientCommissionSummary(tenantId, id.data, {
      ...(range.data.from ? { from: range.data.from } : {}),
      ...(range.data.to ? { to: range.data.to } : {}),
    });
    res.json(summary);
  }),
);

clientsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הלקוח לא תקינים' });
      return;
    }
    const client = await clientsService.getClient(tenantId, id.data);
    res.json({ client });
  }),
);

clientsRouter.post(
  '/:id/left',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = z.object({ leftOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי העזיבה לא תקינים' });
      return;
    }
    const client = await clientsService.clientLeft(tenantId, id.data, parsed.data.leftOn);
    res.json({ client });
  }),
);

clientsRouter.post(
  '/:id/archive',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הלקוח לא תקינים' });
      return;
    }
    const client = await clientsService.archiveClient(tenantId, id.data);
    res.json({ client });
  }),
);

clientsRouter.post(
  '/:id/restore',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'פרטי הלקוח לא תקינים' });
      return;
    }
    const client = await clientsService.restoreClient(tenantId, id.data);
    res.json({ client });
  }),
);

clientsRouter.post(
  '/:id/merge',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ absorbClientId: z.string().uuid() }).safeParse(req.body);
    if (!id.success || !body.success) {
      res.status(400).json({ error: 'פרטי המיזוג לא תקינים' });
      return;
    }
    const client = await clientsService.mergeClients(tenantId, id.data, body.data.absorbClientId);
    res.json({ client });
  }),
);

clientsRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const tenantId = requireUser(req, res);
    if (!tenantId) return;
    const id = z.string().uuid().safeParse(req.params.id);
    const parsed = updateSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      const rows = parsed.success ? null : productRowErrors(parsed.error);
      res.status(rows ? 422 : 400).json(rows ? { error: 'יש שגיאות במוצרים', rows } : { error: 'פרטי הלקוח לא תקינים' });
      return;
    }
    const email = parsed.data.email === '' ? null : parsed.data.email;
    const client = await clientsService.updateClient(tenantId, id.data, {
      ...(parsed.data.fullName != null ? { fullName: parsed.data.fullName } : {}),
      ...(parsed.data.idNumber != null ? { idNumber: parsed.data.idNumber } : {}),
      ...(parsed.data.birthDate !== undefined ? { birthDate: parsed.data.birthDate } : {}),
      ...(parsed.data.isBasePortfolio != null ? { isBasePortfolio: parsed.data.isBasePortfolio } : {}),
      ...(parsed.data.status != null ? { status: parsed.data.status } : {}),
      ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone } : {}),
      ...(email !== undefined ? { email } : {}),
      ...(parsed.data.joinedOn !== undefined ? { joinedOn: parsed.data.joinedOn } : {}),
      ...(parsed.data.sourceId !== undefined ? { sourceId: parsed.data.sourceId } : {}),
      ...(parsed.data.statusId !== undefined ? { statusId: parsed.data.statusId } : {}),
      ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
      ...(parsed.data.lastContactOn !== undefined ? { lastContactOn: parsed.data.lastContactOn } : {}),
      ...(parsed.data.nextContactOn !== undefined ? { nextContactOn: parsed.data.nextContactOn } : {}),
      ...(parsed.data.nextActionText !== undefined ? { nextActionText: parsed.data.nextActionText || null } : {}),
      ...(parsed.data.nextActionDate !== undefined ? { nextActionDate: parsed.data.nextActionDate } : {}),
      ...(parsed.data.needsReview !== undefined ? { needsReview: parsed.data.needsReview } : {}),
      ...(parsed.data.products != null ? { products: parsed.data.products } : {}),
    });
    res.json({ client });
  }),
);
