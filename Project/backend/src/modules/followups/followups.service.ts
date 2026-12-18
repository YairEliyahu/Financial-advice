import { DomainError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { shekelsToAgorot } from '../commission/money.js';
import { memoKeys, memoized } from '../dashboard/dashboard.memo.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

export interface FollowUpView {
  id: string;
  clientId: string;
  clientName: string;
  meetingOn: string;
  potential: number;
  nextMeetingOn: string | null;
  status: 'open' | 'won' | 'lost';
  note: string;
  linkedDealId: string | null;
  archived: boolean;
}

interface FollowUpRow {
  id: string;
  client_id: string;
  client_name: string;
  meeting_on: string;
  potential_agorot: string;
  next_meeting_on: string | null;
  status: 'open' | 'won' | 'lost';
  note: string | null;
  linked_deal_id: string | null;
  archived_at: string | null;
}

export async function listFollowUps(
  tenantId: string,
  filter: { status?: 'open' | 'won' | 'lost'; archived?: boolean },
): Promise<FollowUpView[]> {
  return withTenantTransaction(tenantId, async (db) => {
    const rows = await queryRows<FollowUpRow>(
      db,
      `SELECT f.id,
              f.client_id,
              c.full_name AS client_name,
              f.meeting_on::text,
              f.potential_agorot::text,
              f.next_meeting_on::text,
              f.status,
              f.note,
              f.linked_deal_id,
              f.archived_at::text
       FROM sales_follow_ups f
       JOIN clients c ON c.id = f.client_id AND c.tenant_id = ${TENANT}
       WHERE f.tenant_id = ${TENANT}
         AND ($1::text IS NULL OR f.status = $1)
         AND (
           ($2::boolean IS TRUE AND f.archived_at IS NOT NULL)
           OR ($2::boolean IS NOT TRUE AND f.archived_at IS NULL)
         )
       ORDER BY f.meeting_on DESC, f.created_at DESC`,
      [filter.status ?? null, filter.archived === true],
    );
    return rows.map(present);
  });
}

export async function createFollowUp(
  tenantId: string,
  input: { clientId: string; meetingOn: string; potentialShekels: string; nextMeetingOn?: string | null; note?: string | null },
): Promise<FollowUpView> {
  return withTenantTransaction(tenantId, async (db) => {
    const rows = await queryRows<{ id: string }>(
      db,
      `INSERT INTO sales_follow_ups (
         tenant_id, client_id, meeting_on, potential_agorot, next_meeting_on, note
       )
       SELECT ${TENANT}, c.id, $2::date, $3, $4::date, $5
       FROM clients c
       WHERE c.id = $1
         AND c.tenant_id = ${TENANT}
         AND c.merged_into_client_id IS NULL
       RETURNING id`,
      [
        input.clientId,
        input.meetingOn,
        shekelsToAgorot(input.potentialShekels).toString(),
        input.nextMeetingOn || null,
        blank(input.note),
      ],
    );
    const created = rows[0];
    if (!created) throw new DomainError('FOLLOW_UP_CLIENT');
    const named = await queryRows<FollowUpRow>(db, followUpSql('f.id = $1'), [created.id]);
    const row = named[0];
    if (!row) throw new DomainError('FOLLOW_UP_NOT_FOUND');
    return present(row);
  });
}

export async function markFollowUpLost(tenantId: string, id: string): Promise<FollowUpView> {
  return withTenantTransaction(tenantId, async (db) => {
    await db.query(
      `UPDATE sales_follow_ups
       SET status = 'lost', updated_at = now()
       WHERE id = $1
         AND tenant_id = ${TENANT}
         AND status = 'open'
         AND linked_deal_id IS NULL
         AND archived_at IS NULL`,
      [id],
    );
    const row = await one(db, id);
    if (row.status === 'won') throw new DomainError('FOLLOW_UP_ALREADY_LINKED');
    return present(row);
  });
}

export async function archiveFollowUp(tenantId: string, id: string): Promise<FollowUpView> {
  return withTenantTransaction(tenantId, async (db) => {
    await db.query(
      `UPDATE sales_follow_ups
       SET archived_at = COALESCE(archived_at, now()), updated_at = now()
       WHERE id = $1 AND tenant_id = ${TENANT}`,
      [id],
    );
    return present(await one(db, id));
  });
}

export async function linkFollowUp(db: Db, followUpId: string, dealId: string, clientId: string): Promise<void> {
  const updated = await db.query(
    `UPDATE sales_follow_ups
     SET status = 'won', linked_deal_id = $2, updated_at = now()
     WHERE id = $1
       AND tenant_id = ${TENANT}
       AND client_id = $3
       AND archived_at IS NULL
       AND status IN ('open', 'won')
       AND (linked_deal_id IS NULL OR linked_deal_id = $2)`,
    [followUpId, dealId, clientId],
  );
  if (updated.rowCount === 1) return;
  const existing = await queryRows<{ client_id: string; linked_deal_id: string | null; status: string }>(
    db,
    `SELECT client_id, linked_deal_id, status FROM sales_follow_ups WHERE id = $1 AND tenant_id = ${TENANT}`,
    [followUpId],
  );
  const row = existing[0];
  if (!row) throw new DomainError('FOLLOW_UP_NOT_FOUND');
  if (row.client_id !== clientId) throw new DomainError('FOLLOW_UP_CLIENT');
  throw new DomainError('FOLLOW_UP_ALREADY_LINKED');
}

export async function salesFollowUpSummary(db: Db): Promise<{
  count: number;
  openCount: number;
  lostCount: number;
  potential: number;
}> {
  return memoized(memoKeys.followups, async () => {
  const rows = await queryRows<{ visible: string; open_count: string; lost_count: string; potential: string }>(
    db,
    `SELECT COUNT(*) FILTER (WHERE archived_at IS NULL)::text AS visible,
            COUNT(*) FILTER (WHERE archived_at IS NULL AND status = 'open')::text AS open_count,
            COUNT(*) FILTER (WHERE archived_at IS NULL AND status = 'lost')::text AS lost_count,
            COALESCE(SUM(potential_agorot) FILTER (WHERE archived_at IS NULL AND status = 'open'), 0)::text AS potential
     FROM sales_follow_ups
     WHERE tenant_id = ${TENANT}`,
  );
  const row = rows[0];
  return {
    count: Number(row?.visible ?? 0),
    openCount: Number(row?.open_count ?? 0),
    lostCount: Number(row?.lost_count ?? 0),
    potential: Number(row?.potential ?? 0) / 100,
  };
  });
}

function followUpSql(where: string): string {
  return `SELECT f.id, f.client_id, c.full_name AS client_name, f.meeting_on::text, f.potential_agorot::text,
                  f.next_meeting_on::text, f.status, f.note, f.linked_deal_id, f.archived_at::text
           FROM sales_follow_ups f
           JOIN clients c ON c.id = f.client_id AND c.tenant_id = ${TENANT}
           WHERE f.tenant_id = ${TENANT} AND ${where}`;
}

async function one(db: Db, id: string): Promise<FollowUpRow> {
  const rows = await queryRows<FollowUpRow>(db, followUpSql('f.id = $1'), [id]);
  const row = rows[0];
  if (!row) throw new DomainError('FOLLOW_UP_NOT_FOUND');
  return row;
}

function present(row: FollowUpRow): FollowUpView {
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: row.client_name,
    meetingOn: row.meeting_on,
    potential: Number(row.potential_agorot) / 100,
    nextMeetingOn: row.next_meeting_on,
    status: row.status,
    note: row.note ?? '',
    linkedDealId: row.linked_deal_id,
    archived: row.archived_at != null,
  };
}

function blank(value: string | null | undefined): string | null {
  const text = value?.trim() ?? '';
  return text.length > 0 ? text : null;
}
