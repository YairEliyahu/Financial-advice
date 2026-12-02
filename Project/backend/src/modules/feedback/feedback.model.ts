import { queryRows, type Db } from '../../db/transaction.js';
import { likePattern } from '../pagination.js';
import type { FeedbackKind, FeedbackStatus } from './feedback.schema.js';

export interface FeedbackRecord {
  id: string;
  tenantId: string;
  userId: string;
  path: string;
  screenTitle: string;
  kind: FeedbackKind | null;
  body: string;
  viewport: string;
  appVersion: string | null;
  status: FeedbackStatus;
  createdAt: string;
  resolvedAt: string | null;
}

interface FeedbackRow {
  id: string;
  tenant_id: string;
  user_id: string;
  path: string;
  screen_title: string;
  kind: FeedbackKind | null;
  body: string;
  viewport: string;
  app_version: string | null;
  status: FeedbackStatus;
  created_at: Date | string;
  resolved_at: Date | string | null;
}

function iso(value: Date | string | null): string | null {
  if (value == null) return null;
  return new Date(value).toISOString();
}

function mapNote(row: FeedbackRow): FeedbackRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    userId: row.user_id,
    path: row.path,
    screenTitle: row.screen_title,
    kind: row.kind,
    body: row.body,
    viewport: row.viewport,
    appVersion: row.app_version,
    status: row.status,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    resolvedAt: iso(row.resolved_at),
  };
}

const TENANT = `tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

const COLUMNS = `
  id, tenant_id, user_id, path, screen_title, kind, body, viewport, app_version, status, created_at, resolved_at
`;

export async function countRecentByUser(db: Db, userId: string): Promise<number> {
  const rows = await queryRows<{ count: number }>(
    db,
    `SELECT count(*)::int AS count
     FROM feedback_notes
     WHERE user_id = $1
       AND ${TENANT}
       AND created_at > now() - interval '1 hour'`,
    [userId],
  );
  return rows[0]?.count ?? 0;
}

export async function insertNote(
  db: Db,
  input: {
    tenantId: string;
    userId: string;
    path: string;
    screenTitle: string;
    kind: FeedbackKind | null;
    body: string;
    viewport: string;
    appVersion: string | null;
  },
): Promise<FeedbackRecord> {
  const rows = await queryRows<FeedbackRow>(
    db,
    `INSERT INTO feedback_notes (
       tenant_id, user_id, path, screen_title, kind, body, viewport, app_version
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${COLUMNS}`,
    [
      input.tenantId,
      input.userId,
      input.path,
      input.screenTitle,
      input.kind,
      input.body,
      input.viewport,
      input.appVersion,
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('FEEDBACK_INSERT_FAILED');
  return mapNote(row);
}

export async function listNotes(
  db: Db,
  query: { status: FeedbackStatus | null; q?: string; limit: number | null; offset: number },
): Promise<{ notes: FeedbackRecord[]; total: number }> {
  const params: unknown[] = [query.status];
  let search = '';
  if (query.q) {
    params.push(likePattern(query.q));
    search = `AND (body ILIKE $${params.length} ESCAPE '\\' OR screen_title ILIKE $${params.length} ESCAPE '\\')`;
  }
  const where = `${TENANT} AND ($1::text IS NULL OR status = $1) ${search}`;
  const totals = await queryRows<{ count: number }>(db, `SELECT count(*)::int AS count FROM feedback_notes WHERE ${where}`, params);
  const listParams = [...params];
  let limitSql = '';
  if (query.limit != null) {
    listParams.push(query.limit, query.offset);
    limitSql = ` LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`;
  }
  const rows = await queryRows<FeedbackRow>(
    db,
    `SELECT ${COLUMNS}
     FROM feedback_notes
     WHERE ${where}
     ORDER BY created_at DESC, id DESC${limitSql}`,
    listParams,
  );
  return { notes: rows.map(mapNote), total: totals[0]?.count ?? 0 };
}

export async function setStatus(db: Db, id: string, status: FeedbackStatus): Promise<FeedbackRecord | null> {
  const rows = await queryRows<FeedbackRow>(
    db,
    `UPDATE feedback_notes
     SET status = $2,
         resolved_at = CASE
           WHEN $2 = 'done' THEN COALESCE(resolved_at, now())
           ELSE NULL
         END
     WHERE id = $1
       AND ${TENANT}
     RETURNING ${COLUMNS}`,
    [id, status],
  );
  const row = rows[0];
  return row ? mapNote(row) : null;
}
