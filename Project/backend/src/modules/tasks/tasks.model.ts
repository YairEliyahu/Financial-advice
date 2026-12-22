import { queryRows, type Db } from '../../db/transaction.js';
import { likePattern } from '../pagination.js';

export type TaskDue = 'today' | 'overdue' | 'upcoming';

export interface TaskKindRecord {
  id: string;
  nameHe: string;
  sort: number;
  active: boolean;
}

export interface TaskRecord {
  id: string;
  clientId: string | null;
  clientName: string;
  assetId: string | null;
  assetLabel: string | null;
  taskKindId: string;
  kindName: string;
  title: string;
  dueOn: string;
  remindOn: string | null;
  doneAt: string | null;
  createdAt: string;
  portfolioQuarter: string | null;
}

interface TaskRow {
  id: string;
  client_id: string | null;
  client_name: string | null;
  asset_id: string | null;
  asset_label: string | null;
  task_kind_id: string;
  kind_name: string;
  title: string;
  due_on: string;
  remind_on: string | null;
  done_at: Date | string | null;
  created_at: Date | string;
  portfolio_quarter: string | null;
}

function mapTask(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name ?? '',
    assetId: row.asset_id,
    assetLabel: row.asset_label,
    taskKindId: row.task_kind_id,
    kindName: row.kind_name,
    title: row.title,
    dueOn: row.due_on,
    remindOn: row.remind_on,
    doneAt: row.done_at == null ? null : new Date(row.done_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
    portfolioQuarter: row.portfolio_quarter,
  };
}

const TENANT = `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

const TASK_SELECT = `
  SELECT
    t.id,
    t.client_id,
    c.full_name AS client_name,
    t.asset_id,
    CASE
      WHEN t.asset_id IS NULL THEN NULL
      ELSE p.name_he || ' · ' || m.name_he
    END AS asset_label,
    t.task_kind_id,
    k.name_he AS kind_name,
    t.title,
    t.due_on::text AS due_on,
    t.remind_on::text AS remind_on,
    t.done_at,
    t.created_at,
    t.portfolio_quarter
  FROM tasks t
  LEFT JOIN clients c ON c.id = t.client_id
  JOIN task_kinds k ON k.id = t.task_kind_id
  LEFT JOIN client_assets a ON a.id = t.asset_id
  LEFT JOIN products p ON p.id = a.product_id
  LEFT JOIN manufacturers m ON m.id = a.institution_id
`;

export async function listTaskKinds(db: Db): Promise<TaskKindRecord[]> {
  const rows = await queryRows<{ id: string; name_he: string; sort: number; active: boolean }>(
    db,
    `SELECT id, name_he, sort, active FROM task_kinds WHERE ${TENANT} ORDER BY sort, name_he`,
  );
  return rows.map((row) => ({ id: row.id, nameHe: row.name_he, sort: row.sort, active: row.active }));
}

export async function insertTaskKind(db: Db, tenantId: string, nameHe: string, key: string): Promise<TaskKindRecord> {
  const rows = await queryRows<{ id: string; name_he: string; sort: number; active: boolean }>(
    db,
    `INSERT INTO task_kinds (tenant_id, name_he, key, sort, active)
     VALUES ($1, $2, $3, (SELECT coalesce(max(sort), 0) + 1 FROM task_kinds WHERE ${TENANT}), true)
     RETURNING id, name_he, sort, active`,
    [tenantId, nameHe, key],
  );
  const row = rows[0];
  if (!row) throw new Error('TASK_KIND_INSERT_FAILED');
  return { id: row.id, nameHe: row.name_he, sort: row.sort, active: row.active };
}

export async function updateTaskKind(
  db: Db,
  id: string,
  input: { nameHe?: string; active?: boolean; sort?: number },
): Promise<TaskKindRecord | null> {
  const rows = await queryRows<{ id: string; name_he: string; sort: number; active: boolean }>(
    db,
    `UPDATE task_kinds
     SET name_he = COALESCE($2, name_he),
         active = COALESCE($3, active),
         sort = COALESCE($4, sort)
     WHERE id = $1 AND ${TENANT}
     RETURNING id, name_he, sort, active`,
    [id, input.nameHe ?? null, input.active ?? null, input.sort ?? null],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he, sort: row.sort, active: row.active } : null;
}

export async function findTaskKind(db: Db, id: string): Promise<TaskKindRecord | null> {
  const rows = await queryRows<{ id: string; name_he: string; sort: number; active: boolean }>(
    db,
    `SELECT id, name_he, sort, active FROM task_kinds WHERE id = $1 AND ${TENANT}`,
    [id],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he, sort: row.sort, active: row.active } : null;
}

export async function clientExists(db: Db, clientId: string): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(db, `SELECT id FROM clients WHERE id = $1 AND ${TENANT}`, [clientId]);
  return Boolean(rows[0]);
}

export async function assetBelongsToClient(db: Db, assetId: string, clientId: string): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    db,
    `SELECT id FROM client_assets WHERE id = $1 AND client_id = $2 AND ${TENANT}`,
    [assetId, clientId],
  );
  return Boolean(rows[0]);
}

export async function insertTask(
  db: Db,
  tenantId: string,
  input: {
    clientId: string | null;
    assetId: string | null;
    taskKindId: string;
    title: string;
    dueOn: string;
    remindOn: string | null;
  },
): Promise<TaskRecord> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO tasks (tenant_id, client_id, asset_id, task_kind_id, title, due_on, remind_on)
     VALUES ($1, $2, $3, $4, $5, $6::date, $7::date)
     RETURNING id`,
    [tenantId, input.clientId, input.assetId, input.taskKindId, input.title, input.dueOn, input.remindOn],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('TASK_INSERT_FAILED');
  const task = await findTask(db, id);
  if (!task) throw new Error('TASK_INSERT_FAILED');
  return task;
}

export async function findTask(db: Db, id: string): Promise<TaskRecord | null> {
  const rows = await queryRows<TaskRow>(db, `${TASK_SELECT} WHERE t.id = $1 AND t.${TENANT}`, [id]);
  const row = rows[0];
  return row ? mapTask(row) : null;
}

export async function listClientTasks(db: Db, clientId: string): Promise<TaskRecord[]> {
  const rows = await queryRows<TaskRow>(
    db,
    `${TASK_SELECT} WHERE t.client_id = $1 AND t.done_at IS NULL AND t.${TENANT} ORDER BY t.due_on, t.created_at`,
    [clientId],
  );
  return rows.map(mapTask);
}

export async function listTasksByDue(
  db: Db,
  due: TaskDue,
  today: string,
  page: { q?: string; limit: number | null; offset: number } = { limit: null, offset: 0 },
): Promise<{ tasks: TaskRecord[]; total: number }> {
  const comparison = due === 'upcoming' ? 't.due_on > $1::date' : due === 'overdue' ? 't.due_on < $1::date' : 't.due_on <= $1::date';
  const params: unknown[] = [today];
  let search = '';
  if (page.q) {
    params.push(likePattern(page.q));
    search = `AND (t.title ILIKE $${params.length} ESCAPE '\\' OR c.full_name ILIKE $${params.length} ESCAPE '\\')`;
  }
  const where = `t.done_at IS NULL AND t.${TENANT} AND ${comparison} ${search}`;
  const totals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM (${TASK_SELECT} WHERE ${where}) listed`, params);
  const listParams = [...params];
  let limitSql = '';
  if (page.limit != null) {
    listParams.push(page.limit, page.offset);
    limitSql = ` LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`;
  }
  const rows = await queryRows<TaskRow>(
    db,
    `${TASK_SELECT}
     WHERE ${where}
     ORDER BY t.due_on, c.full_name, t.created_at, t.id${limitSql}`,
    listParams,
  );
  return { tasks: rows.map(mapTask), total: totals[0]?.count ?? 0 };
}

export async function updateTask(
  db: Db,
  id: string,
  input: {
    title?: string;
    taskKindId?: string;
    dueOn?: string;
    remindOn?: string | null;
    assetId?: string | null;
    done?: boolean;
  },
): Promise<TaskRecord | null> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE tasks
     SET title = COALESCE($2, title),
         task_kind_id = COALESCE($3, task_kind_id),
         due_on = COALESCE($4::date, due_on),
         asset_id = CASE WHEN $5::boolean THEN $6::uuid ELSE asset_id END,
         done_at = CASE
           WHEN $7::boolean IS NULL THEN done_at
           WHEN $7::boolean THEN COALESCE(done_at, now())
           ELSE NULL
         END,
         remind_on = CASE WHEN $8::boolean THEN $9::date ELSE remind_on END
     WHERE id = $1 AND ${TENANT}
     RETURNING id`,
    [
      id,
      input.title ?? null,
      input.taskKindId ?? null,
      input.dueOn ?? null,
      input.assetId !== undefined,
      input.assetId ?? null,
      input.done ?? null,
      input.remindOn !== undefined,
      input.remindOn ?? null,
    ],
  );
  if (!rows[0]) return null;
  return findTask(db, id);
}

export async function refreshClientContact(db: Db, clientId: string, lastContactOn: string | null): Promise<void> {
  if (lastContactOn) {
    await db.query(
      `UPDATE clients
       SET last_contact_on = $2::date,
           next_contact_on = (SELECT min(due_on) FROM tasks WHERE client_id = $1 AND done_at IS NULL AND ${TENANT})
       WHERE id = $1 AND ${TENANT}`,
      [clientId, lastContactOn],
    );
    return;
  }
  await db.query(
    `UPDATE clients
     SET next_contact_on = (SELECT min(due_on) FROM tasks WHERE client_id = $1 AND done_at IS NULL AND ${TENANT})
     WHERE id = $1 AND ${TENANT}`,
    [clientId],
  );
}

export async function clientContact(db: Db, clientId: string): Promise<{ lastContactOn: string | null; nextContactOn: string | null }> {
  const rows = await queryRows<{ last_contact_on: string | null; next_contact_on: string | null }>(
    db,
    `SELECT last_contact_on::text, next_contact_on::text FROM clients WHERE id = $1 AND ${TENANT}`,
    [clientId],
  );
  return {
    lastContactOn: rows[0]?.last_contact_on ?? null,
    nextContactOn: rows[0]?.next_contact_on ?? null,
  };
}
