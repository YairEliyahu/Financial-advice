import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { DomainError } from '../../domain/errors.js';
import { parsePagination } from '../pagination.js';
import * as clientsService from './clients.service.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optionalDate = dateSchema.nullable().optional();
const optionalText = z.string().trim().max(500).nullable().optional();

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
  sort: z.enum(['name', 'age', 'joined']).optional(),
  archived: z.enum(['true', 'false']).optional(),
  quietMonths: z.enum(['3', '6']).optional(),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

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
      res.status(400).json({ error: 'פרטי הלקוח לא תקינים' });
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
      res.status(400).json({ error: 'פרטי הלקוח לא תקינים' });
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
      ...(parsed.data.needsReview !== undefined ? { needsReview: parsed.data.needsReview } : {}),
    });
    res.json({ client });
  }),
);
