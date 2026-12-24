import { queryRows, type Db } from '../../db/transaction.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

export type ReminderKind = 'task' | 'birthday' | 'action' | 'follow_up';

export interface ReminderTaskRow {
  id: string;
  clientId: string | null;
  clientName: string;
  title: string;
  kindName: string;
  dueOn: string;
  remindOn: string;
  portfolioQuarter: string | null;
}

export interface ReminderActionRow {
  id: string;
  fullName: string;
  nextActionText: string | null;
  nextActionDate: string;
}

export interface ReminderFollowUpRow {
  id: string;
  clientId: string | null;
  clientName: string;
  nextMeetingOn: string;
  note: string;
}

export interface DismissalRow {
  kind: ReminderKind;
  entityId: string;
  occursOn: string;
}

export async function listDueTasks(db: Db, today: string): Promise<ReminderTaskRow[]> {
  const rows = await queryRows<{
    id: string;
    client_id: string | null;
    client_name: string | null;
    title: string;
    kind_name: string;
    due_on: string;
    remind_on: string;
    portfolio_quarter: string | null;
  }>(
    db,
    `SELECT t.id,
            t.client_id,
            c.full_name AS client_name,
            t.title,
            k.name_he AS kind_name,
            t.due_on::text AS due_on,
            COALESCE(t.remind_on, t.due_on)::text AS remind_on,
            t.portfolio_quarter
     FROM tasks t
     JOIN task_kinds k ON k.id = t.task_kind_id
     LEFT JOIN clients c ON c.id = t.client_id
     WHERE t.tenant_id = ${TENANT}
       AND t.done_at IS NULL
       AND COALESCE(t.remind_on, t.due_on) <= $1::date
     ORDER BY COALESCE(t.remind_on, t.due_on), t.due_on, t.created_at`,
    [today],
  );
  return rows.map((row) => ({
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name ?? '',
    title: row.title,
    kindName: row.kind_name,
    dueOn: row.due_on,
    remindOn: row.remind_on,
    portfolioQuarter: row.portfolio_quarter,
  }));
}

export async function listDueActions(db: Db, today: string): Promise<ReminderActionRow[]> {
  const rows = await queryRows<{
    id: string;
    full_name: string;
    next_action_text: string | null;
    next_action_date: string;
  }>(
    db,
    `SELECT id, full_name, next_action_text, next_action_date::text AS next_action_date
     FROM clients
     WHERE tenant_id = ${TENANT}
       AND archived_at IS NULL
       AND merged_into_client_id IS NULL
       AND next_action_date IS NOT NULL
       AND next_action_date <= $1::date
     ORDER BY next_action_date, full_name`,
    [today],
  );
  return rows.map((row) => ({
    id: row.id,
    fullName: row.full_name,
    nextActionText: row.next_action_text,
    nextActionDate: row.next_action_date,
  }));
}

export async function listDueFollowUps(db: Db, today: string): Promise<ReminderFollowUpRow[]> {
  const rows = await queryRows<{
    id: string;
    client_id: string | null;
    client_name: string;
    next_meeting_on: string;
    note: string | null;
  }>(
    db,
    `SELECT f.id,
            f.client_id,
            COALESCE(c.full_name, f.prospect_name) AS client_name,
            f.next_meeting_on::text AS next_meeting_on,
            f.note
     FROM sales_follow_ups f
     LEFT JOIN clients c ON c.id = f.client_id
     WHERE f.tenant_id = ${TENANT}
       AND f.archived_at IS NULL
       AND f.status = 'open'
       AND f.next_meeting_on IS NOT NULL
       AND f.next_meeting_on <= $1::date
     ORDER BY f.next_meeting_on, COALESCE(c.full_name, f.prospect_name)`,
    [today],
  );
  return rows.map((row) => ({
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    nextMeetingOn: row.next_meeting_on,
    note: row.note ?? '',
  }));
}

export async function listDismissals(db: Db, userId: string): Promise<DismissalRow[]> {
  const rows = await queryRows<{ kind: ReminderKind; entity_id: string; occurs_on: string }>(
    db,
    `SELECT kind, entity_id::text AS entity_id, occurs_on::text AS occurs_on
     FROM reminder_dismissals
     WHERE tenant_id = ${TENANT} AND user_id = $1`,
    [userId],
  );
  return rows.map((row) => ({ kind: row.kind, entityId: row.entity_id, occursOn: row.occurs_on }));
}

export async function dismissReminder(
  db: Db,
  tenantId: string,
  userId: string,
  input: { kind: ReminderKind; entityId: string; occursOn: string },
): Promise<void> {
  await db.query(
    `INSERT INTO reminder_dismissals (tenant_id, user_id, kind, entity_id, occurs_on)
     VALUES ($1, $2, $3, $4, $5::date)
     ON CONFLICT (tenant_id, user_id, kind, entity_id, occurs_on) DO NOTHING`,
    [tenantId, userId, input.kind, input.entityId, input.occursOn],
  );
}
