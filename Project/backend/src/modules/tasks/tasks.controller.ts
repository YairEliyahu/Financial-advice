import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../app/asyncHandler.js';
import { parsePagination, readQueryValue } from '../pagination.js';
import { REMIND_LEADS, remindOnFromLead } from './remind.js';
import * as tasksService from './tasks.service.js';

const idSchema = z.string().uuid();
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dueSchema = z.enum(['today', 'overdue', 'upcoming']);

function requireTenant(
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

const remindLeadSchema = z.enum(REMIND_LEADS);

const createSchema = z.object({
  clientId: idSchema.nullable().optional(),
  taskKindId: idSchema,
  title: z.string().trim().min(1).max(200),
  dueOn: dateSchema,
  assetId: idSchema.nullable().optional(),
  remindOn: dateSchema.nullable().optional(),
  remindLead: remindLeadSchema.optional(),
});

const patchSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    taskKindId: idSchema.optional(),
    dueOn: dateSchema.optional(),
    remindOn: dateSchema.nullable().optional(),
    remindLead: remindLeadSchema.optional(),
    assetId: idSchema.nullable().optional(),
    done: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'empty' });

const kindSchema = z.object({
  nameHe: z.string().trim().min(2).max(80),
  active: z.boolean().optional(),
  sort: z.number().int().min(0).max(1000).optional(),
});

export const tasksRouter = Router();

tasksRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const parsed = dueSchema.safeParse(queryValue(req.query.due) ?? 'today');
    const search = z.string().trim().max(120).optional().safeParse(queryValue(req.query.q) ?? undefined);
    const pagination = parsePagination(req.query);
    if (!parsed.success || !search.success) {
      res.status(400).json({ error: 'סינון התאריך לא תקין' });
      return;
    }
    if (!pagination.ok) {
      res.status(400).json({ error: 'העימוד לא תקין' });
      return;
    }
    res.json(
      await tasksService.listDue(tenantId, parsed.data, new Date(), {
        ...(search.data ? { q: search.data } : {}),
        ...pagination.window,
      }),
    );
  }),
);

tasksRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'פרטי המשימה לא תקינים' });
      return;
    }
    const created = await tasksService.createTask(tenantId, {
      clientId: parsed.data.clientId ?? null,
      taskKindId: parsed.data.taskKindId,
      title: parsed.data.title,
      dueOn: parsed.data.dueOn,
      assetId: parsed.data.assetId ?? null,
      ...(parsed.data.remindOn !== undefined ? { remindOn: parsed.data.remindOn } : {}),
      ...(parsed.data.remindLead !== undefined ? { remindLead: parsed.data.remindLead } : {}),
    });
    res.status(201).json(created);
  }),
);

tasksRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = z.object({ done: z.literal(true) }).safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'עדכון המשימה לא תקין' });
      return;
    }
    res.json(await tasksService.completePortfolioTask(tenantId, id.data));
  }),
);

export const clientTasksRouter = Router();

clientTasksRouter.get(
  '/:id/tasks',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ error: 'הלקוח לא תקין' });
      return;
    }
    res.json(await tasksService.listForClient(tenantId, id.data));
  }),
);

clientTasksRouter.post(
  '/:id/tasks',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = createSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      res.status(400).json({ error: 'פרטי המשימה לא תקינים' });
      return;
    }
    const created = await tasksService.createForClient(tenantId, id.data, {
      taskKindId: parsed.data.taskKindId,
      title: parsed.data.title,
      dueOn: parsed.data.dueOn,
      assetId: parsed.data.assetId ?? null,
      ...(parsed.data.remindOn !== undefined ? { remindOn: parsed.data.remindOn } : {}),
      ...(parsed.data.remindLead !== undefined ? { remindLead: parsed.data.remindLead } : {}),
    });
    res.status(201).json(created);
  }),
);

clientTasksRouter.patch(
  '/:id/tasks/:taskId',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const taskId = idSchema.safeParse(req.params.taskId);
    const parsed = patchSchema.safeParse(req.body);
    if (!id.success || !taskId.success || !parsed.success) {
      res.status(400).json({ error: 'עדכון המשימה לא תקין' });
      return;
    }
    const patch = parsed.data;
    const remindOn =
      patch.remindOn !== undefined
        ? patch.remindOn
        : patch.remindLead !== undefined && patch.dueOn
          ? remindOnFromLead(patch.dueOn, patch.remindLead)
          : undefined;
    res.json(
      await tasksService.patchForClient(tenantId, id.data, taskId.data, {
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.taskKindId !== undefined ? { taskKindId: patch.taskKindId } : {}),
        ...(patch.dueOn !== undefined ? { dueOn: patch.dueOn } : {}),
        ...(remindOn !== undefined ? { remindOn } : {}),
        ...(patch.assetId !== undefined ? { assetId: patch.assetId } : {}),
        ...(patch.done !== undefined ? { done: patch.done } : {}),
      }),
    );
  }),
);

export const taskKindsRouter = Router();

taskKindsRouter.get(
  '/task-kinds',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    res.json({ taskKinds: await tasksService.listKinds(tenantId) });
  }),
);

taskKindsRouter.post(
  '/task-kinds',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const parsed = kindSchema.pick({ nameHe: true }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'שם סוג המשימה לא תקין' });
      return;
    }
    res.status(201).json({ taskKind: await tasksService.createKind(tenantId, parsed.data.nameHe) });
  }),
);

taskKindsRouter.patch(
  '/task-kinds/:id',
  asyncHandler(async (req, res) => {
    const tenantId = requireTenant(req, res);
    if (!tenantId) return;
    const id = idSchema.safeParse(req.params.id);
    const parsed = kindSchema.partial().safeParse(req.body);
    if (!id.success || !parsed.success || Object.keys(parsed.data).length === 0) {
      res.status(400).json({ error: 'עדכון סוג המשימה לא תקין' });
      return;
    }
    const input: { nameHe?: string; active?: boolean; sort?: number } = {};
    if (parsed.data.nameHe != null) input.nameHe = parsed.data.nameHe;
    if (parsed.data.active != null) input.active = parsed.data.active;
    if (parsed.data.sort != null) input.sort = parsed.data.sort;
    res.json({ taskKind: await tasksService.updateKind(tenantId, id.data, input) });
  }),
);
