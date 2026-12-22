import { randomUUID } from 'node:crypto';
import { DomainError } from '../../domain/errors.js';
import { withTenantTransaction } from '../../db/transaction.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { syncPortfolioTask } from '../balances/balances.model.js';
import { pageWindow } from '../pagination.js';
import { remindOnFromLead, type RemindLead } from './remind.js';
import * as tasksModel from './tasks.model.js';
import type { TaskDue } from './tasks.model.js';

export interface TaskView extends tasksModel.TaskRecord {
  overdue: boolean;
  progressLabel: string | null;
}

function present(task: tasksModel.TaskRecord, today: string, progressLabel: string | null = null): TaskView {
  return {
    ...task,
    overdue: task.doneAt == null && task.dueOn < today,
    progressLabel: task.portfolioQuarter ? progressLabel : null,
  };
}

async function requireClient(db: Parameters<typeof tasksModel.clientExists>[0], clientId: string) {
  if (!(await tasksModel.clientExists(db, clientId))) {
    throw new DomainError('CLIENT_NOT_FOUND');
  }
}

async function requireActiveKind(db: Parameters<typeof tasksModel.findTaskKind>[0], taskKindId: string) {
  const kind = await tasksModel.findTaskKind(db, taskKindId);
  if (!kind) throw new DomainError('TASK_KIND_NOT_FOUND');
  if (!kind.active) throw new DomainError('TASK_KIND_INACTIVE');
  return kind;
}

export async function listDue(
  tenantId: string,
  due: TaskDue,
  now = new Date(),
  page: { q?: string; limit?: number; offset?: number; page?: number; pageSize?: number } = {},
) {
  const today = jerusalemToday(now);
  const window = pageWindow(page);
  return withTenantTransaction(tenantId, async (db) => {
    const progress = await syncPortfolioTask(db, today);
    const listed = await tasksModel.listTasksByDue(db, due, today, {
      ...(page.q ? { q: page.q } : {}),
      limit: window.limit,
      offset: window.offset,
    });
    return {
      today,
      tasks: listed.tasks.map((task) => present(task, today, task.portfolioQuarter === progress.key ? progress.label : null)),
      total: listed.total,
      limit: window.limit,
      offset: window.offset,
    };
  });
}

export async function listForClient(tenantId: string, clientId: string, now = new Date()) {
  const today = jerusalemToday(now);
  return withTenantTransaction(tenantId, async (db) => {
    await requireClient(db, clientId);
    const tasks = await tasksModel.listClientTasks(db, clientId);
    const contact = await tasksModel.clientContact(db, clientId);
    return { today, ...contact, tasks: tasks.map((task) => present(task, today)) };
  });
}

export async function createTask(
  tenantId: string,
  input: {
    clientId: string | null;
    taskKindId: string;
    title: string;
    dueOn: string;
    assetId: string | null;
    remindOn?: string | null;
    remindLead?: RemindLead;
  },
  now = new Date(),
) {
  const today = jerusalemToday(now);
  const remindOn = input.remindOn !== undefined ? input.remindOn : remindOnFromLead(input.dueOn, input.remindLead);
  return withTenantTransaction(tenantId, async (db) => {
    if (input.clientId) await requireClient(db, input.clientId);
    if (input.assetId && !input.clientId) throw new DomainError('ASSET_NOT_FOUND');
    await requireActiveKind(db, input.taskKindId);
    if (input.assetId && input.clientId && !(await tasksModel.assetBelongsToClient(db, input.assetId, input.clientId))) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    const task = await tasksModel.insertTask(db, tenantId, {
      clientId: input.clientId,
      assetId: input.assetId,
      taskKindId: input.taskKindId,
      title: input.title,
      dueOn: input.dueOn,
      remindOn,
    });
    if (input.clientId) {
      await tasksModel.refreshClientContact(db, input.clientId, null);
      const contact = await tasksModel.clientContact(db, input.clientId);
      return { task: present(task, today), ...contact };
    }
    return { task: present(task, today), lastContactOn: null, nextContactOn: null };
  });
}

export async function createForClient(
  tenantId: string,
  clientId: string,
  input: {
    taskKindId: string;
    title: string;
    dueOn: string;
    assetId: string | null;
    remindOn?: string | null;
    remindLead?: RemindLead;
  },
  now = new Date(),
) {
  return createTask(tenantId, { ...input, clientId }, now);
}

export async function patchForClient(
  tenantId: string,
  clientId: string,
  taskId: string,
  input: {
    title?: string;
    taskKindId?: string;
    dueOn?: string;
    remindOn?: string | null;
    assetId?: string | null;
    done?: boolean;
  },
  now = new Date(),
) {
  const today = jerusalemToday(now);
  return withTenantTransaction(tenantId, async (db) => {
    await requireClient(db, clientId);
    const existing = await tasksModel.findTask(db, taskId);
    if (!existing || existing.clientId !== clientId) {
      throw new DomainError('TASK_NOT_FOUND');
    }
    if (input.taskKindId) {
      await requireActiveKind(db, input.taskKindId);
    }
    if (input.assetId && !(await tasksModel.assetBelongsToClient(db, input.assetId, clientId))) {
      throw new DomainError('ASSET_NOT_FOUND');
    }
    const completing = input.done === true && existing.doneAt == null;
    const task = await tasksModel.updateTask(db, taskId, input);
    if (!task) throw new DomainError('TASK_NOT_FOUND');
    await tasksModel.refreshClientContact(db, clientId, completing ? today : null);
    const contact = await tasksModel.clientContact(db, clientId);
    return { task: present(task, today), ...contact };
  });
}

export async function completePortfolioTask(tenantId: string, taskId: string, now = new Date()) {
  const today = jerusalemToday(now);
  return withTenantTransaction(tenantId, async (db) => {
    const existing = await tasksModel.findTask(db, taskId);
    if (!existing || existing.clientId) throw new DomainError('TASK_NOT_FOUND');
    const task = await tasksModel.updateTask(db, taskId, { done: true });
    if (!task) throw new DomainError('TASK_NOT_FOUND');
    return { task: present(task, today, null) };
  });
}

export async function listKinds(tenantId: string) {
  return withTenantTransaction(tenantId, (db) => tasksModel.listTaskKinds(db));
}

export async function createKind(tenantId: string, nameHe: string) {
  const key = `custom_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  return withTenantTransaction(tenantId, (db) => tasksModel.insertTaskKind(db, tenantId, nameHe, key));
}

export async function updateKind(
  tenantId: string,
  id: string,
  input: { nameHe?: string; active?: boolean; sort?: number },
) {
  const row = await withTenantTransaction(tenantId, (db) => tasksModel.updateTaskKind(db, id, input));
  if (!row) throw new DomainError('TASK_KIND_NOT_FOUND');
  return row;
}
