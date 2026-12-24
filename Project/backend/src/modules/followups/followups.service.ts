import { DomainError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { shekelsToAgorot } from '../commission/money.js';
import { normalizeClientName } from '../clients/names.js';
import { memoKeys, memoized } from '../dashboard/dashboard.memo.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

export interface FollowUpView {
  id: string;
  clientId: string | null;
  clientName: string;
  displayName: string;
  prospectPhone: string | null;
  isProspect: boolean;
  meetingOn: string;
  potential: number;
  nextMeetingOn: string | null;
  status: 'open' | 'won' | 'lost';
  note: string;
  linkedDealId: string | null;
  archived: boolean;
}

export interface FollowUpClient {
  id: string;
  fullName: string;
  phone: string | null;
}

interface FollowUpRow {
  id: string;
  client_id: string | null;
  client_name: string | null;
  prospect_name: string | null;
  prospect_phone: string | null;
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
              f.prospect_name,
              f.prospect_phone,
              f.meeting_on::text,
              f.potential_agorot::text,
              f.next_meeting_on::text,
              f.status,
              f.note,
              f.linked_deal_id,
              f.archived_at::text
       FROM sales_follow_ups f
       LEFT JOIN clients c ON c.id = f.client_id AND c.tenant_id = ${TENANT}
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
  input: {
    clientId?: string | null;
    prospectName?: string | null;
    prospectPhone?: string | null;
    meetingOn: string;
    potentialShekels?: string | null;
    nextMeetingOn?: string | null;
    note?: string | null;
  },
): Promise<FollowUpView> {
  const prospectName = blank(input.prospectName);
  const clientId = blank(input.clientId);
  if (!clientId && !prospectName) throw new DomainError('FOLLOW_UP_PROSPECT');
  const potentialShekels = blank(input.potentialShekels) ?? '0';
  return withTenantTransaction(tenantId, async (db) => {
    let createdId: string | null = null;
    if (clientId) {
      const rows = await queryRows<{ id: string }>(
        db,
        `INSERT INTO sales_follow_ups (
           tenant_id, client_id, prospect_name, prospect_phone, meeting_on, potential_agorot, next_meeting_on, note
         )
         SELECT ${TENANT}, c.id, NULL, NULL, $2::date, $3, $4::date, $5
         FROM clients c
         WHERE c.id = $1
           AND c.tenant_id = ${TENANT}
           AND c.merged_into_client_id IS NULL
         RETURNING id`,
        [
          clientId,
          input.meetingOn,
          shekelsToAgorot(potentialShekels).toString(),
          input.nextMeetingOn || null,
          blank(input.note),
        ],
      );
      createdId = rows[0]?.id ?? null;
      if (!createdId) throw new DomainError('FOLLOW_UP_CLIENT');
    } else {
      const rows = await queryRows<{ id: string }>(
        db,
        `INSERT INTO sales_follow_ups (
           tenant_id, client_id, prospect_name, prospect_phone, meeting_on, potential_agorot, next_meeting_on, note
         ) VALUES (
           ${TENANT}, NULL, $1, $2, $3::date, $4, $5::date, $6
         )
         RETURNING id`,
        [
          prospectName,
          blank(input.prospectPhone),
          input.meetingOn,
          shekelsToAgorot(potentialShekels).toString(),
          input.nextMeetingOn || null,
          blank(input.note),
        ],
      );
      createdId = rows[0]?.id ?? null;
    }
    if (!createdId) throw new DomainError('FOLLOW_UP_NOT_FOUND');
    return present(await one(db, createdId));
  });
}

export async function markFollowUpWon(
  tenantId: string,
  id: string,
): Promise<{ followUp: FollowUpView; client: FollowUpClient }> {
  return withTenantTransaction(tenantId, async (db) => {
    const current = await one(db, id);
    if (current.status === 'lost') throw new DomainError('FOLLOW_UP_CLOSED');
    if (current.status === 'won' && current.client_id) {
      return { followUp: present(current), client: await clientById(db, current.client_id) };
    }
    let clientId = current.client_id;
    if (!clientId) {
      const name = blank(current.prospect_name);
      if (!name) throw new DomainError('FOLLOW_UP_PROSPECT');
      clientId = await ensureClient(db, name, blank(current.prospect_phone));
      await db.query(
        `UPDATE sales_follow_ups
         SET client_id = $2, updated_at = now()
         WHERE id = $1 AND tenant_id = ${TENANT} AND client_id IS NULL`,
        [id, clientId],
      );
    }
    await db.query(
      `UPDATE sales_follow_ups
       SET status = 'won', updated_at = now()
       WHERE id = $1
         AND tenant_id = ${TENANT}
         AND archived_at IS NULL
         AND status IN ('open', 'won')`,
      [id],
    );
    const row = await one(db, id);
    if (!row.client_id) throw new DomainError('FOLLOW_UP_CLIENT');
    return { followUp: present(row), client: await clientById(db, row.client_id) };
  });
}

export async function updateFollowUp(
  tenantId: string,
  id: string,
  input: { nextMeetingOn?: string | null; note?: string | null },
): Promise<FollowUpView> {
  return withTenantTransaction(tenantId, async (db) => {
    const current = await one(db, id);
    if (current.status !== 'open' || current.archived_at) throw new DomainError('FOLLOW_UP_CLOSED');
    await db.query(
      `UPDATE sales_follow_ups
       SET next_meeting_on = COALESCE($2::date, next_meeting_on),
           note = CASE WHEN $3::boolean THEN $4 ELSE note END,
           updated_at = now()
       WHERE id = $1 AND tenant_id = ${TENANT} AND status = 'open' AND archived_at IS NULL`,
      [id, input.nextMeetingOn || null, input.note !== undefined, blank(input.note)],
    );
    return present(await one(db, id));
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
  const existing = await queryRows<{ client_id: string | null; linked_deal_id: string | null; status: string }>(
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
  return `SELECT f.id, f.client_id, c.full_name AS client_name, f.prospect_name, f.prospect_phone,
                  f.meeting_on::text, f.potential_agorot::text,
                  f.next_meeting_on::text, f.status, f.note, f.linked_deal_id, f.archived_at::text
           FROM sales_follow_ups f
           LEFT JOIN clients c ON c.id = f.client_id AND c.tenant_id = ${TENANT}
           WHERE f.tenant_id = ${TENANT} AND ${where}`;
}

async function one(db: Db, id: string): Promise<FollowUpRow> {
  const rows = await queryRows<FollowUpRow>(db, followUpSql('f.id = $1'), [id]);
  const row = rows[0];
  if (!row) throw new DomainError('FOLLOW_UP_NOT_FOUND');
  return row;
}

async function ensureClient(db: Db, fullName: string, phone: string | null): Promise<string> {
  const normalized = normalizeClientName(fullName);
  const existing = await queryRows<{ id: string }>(
    db,
    `SELECT id FROM clients
     WHERE tenant_id = ${TENANT}
       AND normalized_name = $1
       AND merged_into_client_id IS NULL
     LIMIT 1`,
    [normalized],
  );
  if (existing[0]) return existing[0].id;
  const created = await queryRows<{ id: string }>(
    db,
    `INSERT INTO clients (tenant_id, full_name, normalized_name, status, phone)
     VALUES (${TENANT}, $1, $2, 'ACTIVE', $3)
     RETURNING id`,
    [fullName, normalized, phone],
  );
  const id = created[0]?.id;
  if (!id) throw new DomainError('FOLLOW_UP_CLIENT');
  return id;
}

async function clientById(db: Db, id: string): Promise<FollowUpClient> {
  const rows = await queryRows<{ id: string; full_name: string; phone: string | null }>(
    db,
    `SELECT id, full_name, phone FROM clients WHERE id = $1 AND tenant_id = ${TENANT}`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new DomainError('CLIENT_NOT_FOUND');
  return { id: row.id, fullName: row.full_name, phone: row.phone };
}

function present(row: FollowUpRow): FollowUpView {
  const displayName = row.client_name || row.prospect_name || '';
  return {
    id: row.id,
    clientId: row.client_id,
    clientName: displayName,
    displayName,
    prospectPhone: row.prospect_phone,
    isProspect: row.client_id == null,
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
