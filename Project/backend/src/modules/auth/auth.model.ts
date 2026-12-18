import { getPool } from '../../db/pool.js';
import { queryRows, withTenantTransaction, withTransaction, type Db } from '../../db/transaction.js';

export interface UserRecord {
  id: string;
  tenantId: string;
  phone: string;
  passwordHash: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tenantId: string;
  expiresAt: Date;
}

interface UserRow {
  id: string;
  tenant_id: string;
  phone: string;
  password_hash: string;
}

interface SessionRow {
  id: string;
  user_id: string;
  tenant_id: string;
  expires_at: Date;
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    phone: row.phone,
    passwordHash: row.password_hash,
  };
}

export async function findUserByPhone(phone: string): Promise<UserRecord | null> {
  return withTransaction(async (db) => {
    const rows = await queryRows<{ id: string; tenant_id: string; password_hash: string; active: boolean }>(
      db,
      `SELECT id, tenant_id, password_hash, active FROM app_login_user($1)`,
      [phone],
    );
    const row = rows[0];
    if (!row || !row.active) return null;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      phone,
      passwordHash: row.password_hash,
    };
  });
}

export async function insertSession(input: {
  id: string;
  userId: string;
  tenantId: string;
  expiresAt: Date;
}): Promise<void> {
  await withTenantTransaction(input.tenantId, async (db) => {
    await db.query(
      `INSERT INTO sessions (id, user_id, tenant_id, expires_at) VALUES ($1, $2, $3, $4)`,
      [input.id, input.userId, input.tenantId, input.expiresAt.toISOString()],
    );
  });
}

function mapSession(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tenantId: row.tenant_id,
    expiresAt: row.expires_at,
  };
}

function missingSessionUser(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: string }).code === '42883';
}

async function legacySessionUser(sessionId: string): Promise<(SessionRecord & { phone: string }) | null> {
  const session = await withTransaction(async (db) => {
    const rows = await queryRows<SessionRow>(
      db,
      `SELECT id, user_id, tenant_id, expires_at FROM app_session_lookup($1::uuid)`,
      [sessionId],
    );
    const row = rows[0];
    return row ? mapSession(row) : null;
  });
  if (!session) return null;
  return withTenantTransaction(session.tenantId, async (db) => {
    const user = await findUserInTenant(db, session.userId);
    if (!user) return null;
    return { ...session, phone: user.phone };
  });
}

/** One round trip when migration 035 is applied. Falls back to the two lookups otherwise. */
export async function findSessionUser(sessionId: string): Promise<(SessionRecord & { phone: string }) | null> {
  try {
    const result = await getPool().query<SessionRow & { phone: string }>(
      `SELECT id, user_id, tenant_id, expires_at, phone FROM app_session_user($1::uuid)`,
      [sessionId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return { ...mapSession(row), phone: row.phone };
  } catch (error) {
    if (!missingSessionUser(error)) throw error;
    return legacySessionUser(sessionId);
  }
}

export async function findValidSession(sessionId: string): Promise<SessionRecord | null> {
  const row = await findSessionUser(sessionId);
  if (!row) return null;
  return { id: row.id, userId: row.userId, tenantId: row.tenantId, expiresAt: row.expiresAt };
}

export async function deleteSession(sessionId: string, tenantId: string): Promise<void> {
  await withTenantTransaction(tenantId, async (db) => {
    await db.query(`DELETE FROM sessions WHERE id = $1`, [sessionId]);
  });
}

export async function findUserInTenant(db: Db, userId: string): Promise<UserRecord | null> {
  const rows = await queryRows<UserRow>(
    db,
    `SELECT id, tenant_id, phone, password_hash FROM users WHERE id = $1`,
    [userId],
  );
  const row = rows[0];
  return row ? mapUser(row) : null;
}
