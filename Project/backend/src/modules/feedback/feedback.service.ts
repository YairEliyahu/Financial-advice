import { screenTitleForPath } from '../../../../shared/screenTitle.js';
import { pageWindow } from '../pagination.js';
import { DomainError } from '../../domain/errors.js';
import { withTenantTransaction } from '../../db/transaction.js';
import * as feedbackModel from './feedback.model.js';
import type { FeedbackKind, FeedbackStatus } from './feedback.schema.js';

const HOURLY_LIMIT = 20;

export function currentAppVersion(): string | null {
  const raw =
    process.env.APP_VERSION?.trim() || process.env.GIT_COMMIT?.trim() || process.env.VERCEL_GIT_COMMIT_SHA?.trim() || '';
  if (!raw) return null;
  return raw.slice(0, 64);
}

export async function createNote(
  tenantId: string,
  userId: string,
  input: { path: string; body: string; viewport: string; kind: FeedbackKind | null },
) {
  return withTenantTransaction(tenantId, async (db) => {
    const recent = await feedbackModel.countRecentByUser(db, userId);
    if (recent >= HOURLY_LIMIT) {
      throw new DomainError('RATE_LIMIT');
    }
    return feedbackModel.insertNote(db, {
      tenantId,
      userId,
      path: input.path,
      screenTitle: screenTitleForPath(input.path),
      kind: input.kind,
      body: input.body,
      viewport: input.viewport,
      appVersion: currentAppVersion(),
    });
  });
}

export async function listNotes(
  tenantId: string,
  query: { status: FeedbackStatus | null; q?: string; limit?: number; offset?: number; page?: number; pageSize?: number },
) {
  const window = pageWindow(query);
  return withTenantTransaction(tenantId, async (db) => {
    const page = await feedbackModel.listNotes(db, {
      status: query.status,
      ...(query.q ? { q: query.q } : {}),
      limit: window.limit,
      offset: window.offset,
    });
    return { notes: page.notes, total: page.total, limit: window.limit, offset: window.offset };
  });
}

export async function setStatus(tenantId: string, id: string, status: FeedbackStatus) {
  return withTenantTransaction(tenantId, async (db) => {
    const note = await feedbackModel.setStatus(db, id, status);
    if (!note) throw new DomainError('FEEDBACK_NOT_FOUND');
    return note;
  });
}
