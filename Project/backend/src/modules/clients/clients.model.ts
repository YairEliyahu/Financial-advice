import { asNullableDateString } from '../../db/numbers.js';
import { queryRows, type Db } from '../../db/transaction.js';
import type { ReviewKind } from './names.js';

export interface ClientRecord {
  id: string;
  fullName: string;
  normalizedName: string;
  idNumberIv: string | null;
  idNumberCiphertext: string | null;
  idNumberAuthTag: string | null;
  idNumberHash: string | null;
  birthDate: string | null;
  isBasePortfolio: boolean;
  status: string;
  phone: string | null;
  email: string | null;
  joinedOn: string | null;
  sourceId: string | null;
  sourceName: string | null;
  statusId: string | null;
  statusName: string | null;
  notes: string | null;
  lastContactOn: string | null;
  nextContactOn: string | null;
  latestActivityOn: string | null;
  nextActionText: string | null;
  nextActionDate: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  mergedIntoClientId: string | null;
  archivedAt: string | null;
  isArchived: boolean;
  dealCount: number;
  importLineCount: number;
  staleQuarter: boolean;
}

interface ClientRow {
  id: string;
  full_name: string;
  normalized_name: string;
  id_number_iv: string | null;
  id_number_ciphertext: string | null;
  id_number_auth_tag: string | null;
  id_number_hash: string | null;
  birth_date: string | null;
  is_base_portfolio: boolean;
  status: string;
  phone: string | null;
  email: string | null;
  joined_on: string | null;
  source_id: string | null;
  source_name: string | null;
  status_id: string | null;
  status_name: string | null;
  notes: string | null;
  last_contact_on: string | null;
  next_contact_on: string | null;
  latest_activity_on: string | null;
  next_action_text: string | null;
  next_action_date: string | null;
  needs_review: boolean;
  review_reason: string | null;
  merged_into_client_id: string | null;
  archived_at: string | null;
  is_archived: boolean;
  deal_count?: number | string | null;
  import_line_count?: number | string | null;
  stale_quarter?: boolean;
}

const LATEST_ACTIVITY_ON = `(
  SELECT max(happened_at)::date
  FROM (
    SELECT COALESCE(d.absorbed_on, d.deal_date)::timestamptz AS happened_at
    FROM deals d
    WHERE d.client_id = c.id
    UNION ALL
    SELECT e.updated_at
    FROM expected_deals e
    WHERE e.client_id = c.id AND e.status = 'executed'
    UNION ALL
    SELECT t.done_at
    FROM tasks t
    WHERE t.client_id = c.id AND t.done_at IS NOT NULL
    UNION ALL
    SELECT b.created_at
    FROM client_asset_balances b
    JOIN client_assets a ON a.id = b.asset_id
    WHERE a.client_id = c.id
    UNION ALL
    SELECT ev.happened_at
    FROM client_activity ev
    WHERE ev.client_id = c.id
  ) events
)`;

const CLIENT_SELECT = `
  c.id, c.full_name, c.normalized_name, c.id_number_iv, c.id_number_ciphertext, c.id_number_auth_tag, c.id_number_hash,
  c.birth_date, c.is_base_portfolio, c.status, c.phone, c.email, c.joined_on,
  c.source_id, src.name_he AS source_name, c.status_id, st.name_he AS status_name,
  c.notes, c.last_contact_on, c.next_contact_on, c.needs_review, c.review_reason, c.merged_into_client_id,
  c.archived_at, c.is_archived,
  c.next_action_text, c.next_action_date,
  ${LATEST_ACTIVITY_ON} AS latest_activity_on
`;

const CLIENT_FROM = `
  FROM clients c
  LEFT JOIN client_sources src ON src.id = c.source_id
  LEFT JOIN client_statuses st ON st.id = c.status_id
`;

function countValue(value: number | string | null | undefined): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.length > 0) return Number(value);
  return 0;
}

function mapClient(row: ClientRow): ClientRecord {
  return {
    id: row.id,
    fullName: row.full_name,
    normalizedName: row.normalized_name,
    idNumberIv: row.id_number_iv,
    idNumberCiphertext: row.id_number_ciphertext,
    idNumberAuthTag: row.id_number_auth_tag,
    idNumberHash: row.id_number_hash,
    birthDate: asNullableDateString(row.birth_date),
    isBasePortfolio: row.is_base_portfolio,
    status: row.status,
    phone: row.phone,
    email: row.email,
    joinedOn: asNullableDateString(row.joined_on),
    sourceId: row.source_id,
    sourceName: row.source_name,
    statusId: row.status_id,
    statusName: row.status_name,
    notes: row.notes,
    lastContactOn: asNullableDateString(row.last_contact_on),
    nextContactOn: asNullableDateString(row.next_contact_on),
    latestActivityOn: asNullableDateString(row.latest_activity_on),
    nextActionText: row.next_action_text,
    nextActionDate: asNullableDateString(row.next_action_date),
    needsReview: row.needs_review,
    reviewReason: row.review_reason,
    mergedIntoClientId: row.merged_into_client_id,
    archivedAt: row.archived_at,
    isArchived: row.is_archived === true || row.archived_at != null,
    dealCount: countValue(row.deal_count),
    importLineCount: countValue(row.import_line_count),
    staleQuarter: row.stale_quarter === true,
  };
}

export interface ClientListFilter {
  q?: string;
  idNumberHash?: string | null;
  sourceId?: string;
  statusId?: string;
  needsReview?: boolean;
  manufacturerId?: string;
  productId?: string;
  sort?: 'name' | 'age' | 'joined' | 'nextAction';
  archived?: boolean;
  quietMonths?: 3 | 6;
  staleQuarter?: boolean;
  overdueNextAction?: boolean;
  today?: string;
  quarterStart?: string;
  quarterEnd?: string;
  page?: number;
  pageSize?: number;
  limit?: number;
  offset?: number;
}

export interface ManufacturerClientCount {
  id: string;
  nameHe: string;
  count: number;
}

export interface ClientListPage {
  clients: ClientRecord[];
  total: number;
  allCount: number;
  manufacturers: ManufacturerClientCount[];
}

function staleQuarterSql(startRef: string, endRef: string): string {
  return `EXISTS (
      SELECT 1 FROM client_assets qa
      WHERE qa.client_id = c.id
        AND qa.status = 'active'
        AND qa.tenant_id = c.tenant_id
        AND NOT EXISTS (
          SELECT 1 FROM client_asset_balances qb
          WHERE qb.asset_id = qa.id
            AND qb.as_of >= ${startRef}::date
            AND qb.as_of <= ${endRef}::date
        )
    )`;
}

function listWhere(filter: ClientListFilter, includeManufacturer: boolean): { where: string[]; params: unknown[]; staleSql: string } {
  const params: unknown[] = [];
  const where = [
    `c.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
    'c.merged_into_client_id IS NULL',
    filter.archived ? 'c.archived_at IS NOT NULL' : 'c.archived_at IS NULL',
  ];
  let staleSql = 'false';
  if (filter.staleQuarter && filter.quarterStart && filter.quarterEnd) {
    params.push(filter.quarterStart, filter.quarterEnd);
    const start = `$${params.length - 1}`;
    const end = `$${params.length}`;
    staleSql = staleQuarterSql(start, end);
    where.push(staleSql);
  }
  if (filter.q) {
    const pattern = `%${filter.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    params.push(pattern);
    const nameParam = `$${params.length}`;
    params.push(filter.idNumberHash ?? null);
    const hashParam = `$${params.length}`;
    where.push(
      `(c.full_name ILIKE ${nameParam} ESCAPE '\\' OR c.normalized_name ILIKE ${nameParam} ESCAPE '\\' OR (${hashParam}::text IS NOT NULL AND c.id_number_hash = ${hashParam}))`,
    );
  }
  if (filter.sourceId) {
    params.push(filter.sourceId);
    where.push(`c.source_id = $${params.length}`);
  }
  if (filter.statusId) {
    params.push(filter.statusId);
    where.push(`c.status_id = $${params.length}`);
  }
  if (filter.needsReview != null) {
    params.push(filter.needsReview);
    where.push(`c.needs_review = $${params.length}`);
  }
  if (includeManufacturer && filter.manufacturerId) {
    params.push(filter.manufacturerId);
    where.push(
      `EXISTS (
         SELECT 1 FROM client_assets asset
         JOIN manufacturers inst ON inst.id = asset.institution_id
         WHERE asset.client_id = c.id
           AND asset.status = 'active'
           AND asset.closed_on IS NULL
           AND COALESCE(inst.merged_into_manufacturer_id, inst.id) = $${params.length}
       )`,
    );
  }
  if (filter.quietMonths === 3 || filter.quietMonths === 6) {
    params.push(filter.quietMonths);
    where.push(
      `(c.last_contact_on IS NULL OR c.last_contact_on < (CURRENT_DATE - make_interval(months => $${params.length}::int)))`,
    );
  }
  if (filter.overdueNextAction && filter.today) {
    params.push(filter.today);
    where.push(`c.next_action_date IS NOT NULL AND c.next_action_date < $${params.length}::date`);
  }
  if (filter.productId) {
    params.push(filter.productId);
    where.push(
      `EXISTS (
         SELECT 1 FROM client_assets asset
         WHERE asset.client_id = c.id
           AND asset.product_id = $${params.length}
           AND asset.status = 'active'
           AND asset.closed_on IS NULL
       )`,
    );
  }
  return { where, params, staleSql };
}

export async function listClients(db: Db, filter: ClientListFilter = {}): Promise<ClientListPage> {
  const started = performance.now();
  const filtered = listWhere(filter, true);
  const counted = listWhere(filter, false);
  const sort = filter.sort ?? 'name';
  const listParams = [...filtered.params];
  let staleSql = filtered.staleSql;
  if (filter.quarterStart && filter.quarterEnd && !filter.staleQuarter) {
    listParams.push(filter.quarterStart, filter.quarterEnd);
    staleSql = staleQuarterSql(`$${listParams.length - 1}`, `$${listParams.length}`);
  }
  listParams.push(sort);
  const sortParam = `$${listParams.length}`;
  let limitSql = '';
  const limit = filter.limit ?? (filter.page != null && filter.pageSize != null ? filter.pageSize : undefined);
  const offset = filter.offset ?? (filter.page != null && filter.pageSize != null ? (filter.page - 1) * (filter.pageSize as number) : undefined);
  if (limit != null && offset != null) {
    listParams.push(limit, offset);
    limitSql = ` LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`;
  }
  const rows = await queryRows<ClientRow>(
    db,
    `SELECT ${CLIENT_SELECT},
            ${staleSql} AS stale_quarter
     ${CLIENT_FROM}
     WHERE ${filtered.where.join(' AND ')}
     ORDER BY
       CASE WHEN ${sortParam} = 'age' THEN c.birth_date END ASC NULLS LAST,
       CASE WHEN ${sortParam} = 'joined' THEN c.joined_on END DESC NULLS LAST,
       CASE WHEN ${sortParam} = 'nextAction' THEN c.next_action_date END ASC NULLS LAST,
       c.full_name ASC,
       c.id ASC${limitSql}`,
    listParams,
  );
  const totals = await queryRows<{ count: number }>(
    db,
    `SELECT count(*)::int AS count FROM clients c WHERE ${filtered.where.join(' AND ')}`,
    filtered.params,
  );
  const allTotals = await queryRows<{ count: number }>(
    db,
    `SELECT count(*)::int AS count FROM clients c WHERE ${counted.where.join(' AND ')}`,
    counted.params,
  );
  const manufacturers = await queryRows<{ id: string; name_he: string; count: number }>(
    db,
    `SELECT canon.id, canon.name_he, count(DISTINCT c.id)::int AS count
     FROM clients c
     JOIN client_assets asset ON asset.client_id = c.id
       AND asset.status = 'active'
       AND asset.closed_on IS NULL
     JOIN manufacturers raw ON raw.id = asset.institution_id
     JOIN manufacturers canon ON canon.id = COALESCE(raw.merged_into_manufacturer_id, raw.id)
     WHERE ${counted.where.join(' AND ')}
     GROUP BY canon.id, canon.name_he
     ORDER BY canon.name_he`,
    counted.params,
  );
  const elapsed = Math.round(performance.now() - started);
  if (elapsed > 800) console.warn(`slow_client_list ${elapsed}ms rows ${rows.length}`);
  return {
    clients: rows.map(mapClient),
    total: totals[0]?.count ?? 0,
    allCount: allTotals[0]?.count ?? 0,
    manufacturers: manufacturers.map((row) => ({ id: row.id, nameHe: row.name_he, count: row.count })),
  };
}

export async function findClient(db: Db, clientId: string): Promise<ClientRecord | null> {
  const rows = await queryRows<ClientRow>(
    db,
    `SELECT ${CLIENT_SELECT},
            (SELECT count(*)::int FROM deals d WHERE d.client_id = c.id) AS deal_count,
            (SELECT count(*)::int FROM client_import_lines l WHERE l.client_id = c.id) AS import_line_count
     ${CLIENT_FROM}
     WHERE c.id = $1`,
    [clientId],
  );
  const row = rows[0];
  return row ? mapClient(row) : null;
}

export interface ClientWrite {
  fullName: string;
  normalizedName: string;
  idNumberIv: string | null;
  idNumberCiphertext: string | null;
  idNumberAuthTag: string | null;
  idNumberHash: string | null;
  birthDate: string | null;
  isBasePortfolio: boolean;
  status: string;
  phone: string | null;
  email: string | null;
  joinedOn: string | null;
  sourceId: string | null;
  statusId: string | null;
  notes: string | null;
  lastContactOn: string | null;
  nextContactOn: string | null;
  nextActionText: string | null;
  nextActionDate: string | null;
  needsReview: boolean;
  reviewReason: string | null;
}

export async function insertClient(db: Db, tenantId: string, input: ClientWrite): Promise<ClientRecord> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO clients (
       tenant_id, full_name, normalized_name, id_number_iv, id_number_ciphertext, id_number_auth_tag,
       birth_date, is_base_portfolio, status, phone, email, joined_on, source_id, status_id,
       notes, last_contact_on, next_contact_on, needs_review, review_reason, id_number_hash,
       next_action_text, next_action_date
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11, $12, $13, $14,
       $15, $16, $17, $18, $19, $20,
       $21, $22
     )
     RETURNING id`,
    [
      tenantId,
      input.fullName,
      input.normalizedName,
      input.idNumberIv,
      input.idNumberCiphertext,
      input.idNumberAuthTag,
      input.birthDate,
      input.isBasePortfolio,
      input.status,
      input.phone,
      input.email,
      input.joinedOn,
      input.sourceId,
      input.statusId,
      input.notes,
      input.lastContactOn,
      input.nextContactOn,
      input.needsReview,
      input.reviewReason,
      input.idNumberHash,
      input.nextActionText,
      input.nextActionDate,
    ],
  );
  const id = rows[0]?.id;
  if (!id) {
    throw new Error('CLIENT_INSERT_FAILED');
  }
  const client = await findClient(db, id);
  if (!client) {
    throw new Error('CLIENT_INSERT_FAILED');
  }
  return client;
}

export async function updateClient(db: Db, clientId: string, input: ClientWrite): Promise<ClientRecord> {
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE clients SET
       full_name = $2,
       normalized_name = $3,
       id_number_iv = $4,
       id_number_ciphertext = $5,
       id_number_auth_tag = $6,
       birth_date = $7,
       is_base_portfolio = $8,
       status = $9,
       phone = $10,
       email = $11,
       joined_on = $12,
       source_id = $13,
       status_id = $14,
       notes = $15,
       last_contact_on = $16,
       next_contact_on = $17,
       needs_review = $18,
       review_reason = $19,
       id_number_hash = $20,
       next_action_text = $21,
       next_action_date = $22
     WHERE id = $1
     RETURNING id`,
    [
      clientId,
      input.fullName,
      input.normalizedName,
      input.idNumberIv,
      input.idNumberCiphertext,
      input.idNumberAuthTag,
      input.birthDate,
      input.isBasePortfolio,
      input.status,
      input.phone,
      input.email,
      input.joinedOn,
      input.sourceId,
      input.statusId,
      input.notes,
      input.lastContactOn,
      input.nextContactOn,
      input.needsReview,
      input.reviewReason,
      input.idNumberHash,
      input.nextActionText,
      input.nextActionDate,
    ],
  );
  if (!rows[0]) {
    throw new Error('CLIENT_UPDATE_FAILED');
  }
  const client = await findClient(db, clientId);
  if (!client) {
    throw new Error('CLIENT_UPDATE_FAILED');
  }
  return client;
}

export async function listActiveNames(
  db: Db,
): Promise<Array<{ id: string; normalizedName: string; needsReview: boolean; reviewReason: string | null }>> {
  const rows = await queryRows<{
    id: string;
    normalized_name: string;
    needs_review: boolean;
    review_reason: string | null;
  }>(
    db,
    `SELECT id, normalized_name, needs_review, review_reason
     FROM clients
     WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND merged_into_client_id IS NULL
       AND archived_at IS NULL`,
  );
  return rows.map((row) => ({
    id: row.id,
    normalizedName: row.normalized_name,
    needsReview: row.needs_review,
    reviewReason: row.review_reason,
  }));
}

export async function listBatchHashes(db: Db): Promise<string[]> {
  const rows = await queryRows<{ content_hash: string }>(db, `SELECT content_hash FROM client_import_batches`);
  return rows.map((row) => row.content_hash);
}

export interface ReviewPatternRow {
  key: string;
  kind: ReviewKind;
  value: string | null;
  reasonHe: string;
  active: boolean;
}

export async function listReviewPatterns(db: Db): Promise<ReviewPatternRow[]> {
  const rows = await queryRows<{
    pattern_key: string;
    kind: ReviewKind;
    value: string | null;
    label_he: string;
    active: boolean;
  }>(
    db,
    `SELECT pattern_key, kind, value, label_he, active
     FROM review_name_patterns
     WHERE active = true
     ORDER BY pattern_key`,
  );
  return rows.map((row) => ({
    key: row.pattern_key,
    kind: row.kind,
    value: row.value,
    reasonHe: row.label_he,
    active: row.active,
  }));
}

export async function findStatusByLegacy(
  db: Db,
  legacyKey: string,
): Promise<{ id: string; nameHe: string } | null> {
  const rows = await queryRows<{ id: string; name_he: string }>(
    db,
    `SELECT id, name_he FROM client_statuses WHERE legacy_key = $1`,
    [legacyKey],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he } : null;
}

export async function findStatusById(
  db: Db,
  statusId: string,
): Promise<{ id: string; nameHe: string; legacyKey: string | null } | null> {
  const rows = await queryRows<{ id: string; name_he: string; legacy_key: string | null }>(
    db,
    `SELECT id, name_he, legacy_key FROM client_statuses WHERE id = $1`,
    [statusId],
  );
  const row = rows[0];
  return row ? { id: row.id, nameHe: row.name_he, legacyKey: row.legacy_key } : null;
}

export async function insertBatch(
  db: Db,
  tenantId: string,
  input: {
    contentHash: string;
    fileName: string;
    totalRows: number;
    uniqueClients: number;
    merged: number;
    skipped: number;
    needsReview: number;
    created: number;
    reused: number;
  },
): Promise<string> {
  const rows = await queryRows<{ id: string }>(
    db,
    `INSERT INTO client_import_batches (
       tenant_id, content_hash, file_name, total_rows, unique_clients, merged_count,
       skipped_count, needs_review_count, created_count, reused_count
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      tenantId,
      input.contentHash,
      input.fileName,
      input.totalRows,
      input.uniqueClients,
      input.merged,
      input.skipped,
      input.needsReview,
      input.created,
      input.reused,
    ],
  );
  const id = rows[0]?.id;
  if (!id) {
    throw new Error('BATCH_INSERT_FAILED');
  }
  return id;
}

export async function insertImportLine(
  db: Db,
  tenantId: string,
  input: { batchId: string; lineNumber: number; rawName: string; normalizedName: string; clientId: string },
): Promise<void> {
  await db.query(
    `INSERT INTO client_import_lines (tenant_id, batch_id, line_number, raw_name, normalized_name, client_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [tenantId, input.batchId, input.lineNumber, input.rawName, input.normalizedName, input.clientId],
  );
}

export async function setReview(
  db: Db,
  clientId: string,
  review: { needsReview: boolean; reviewReason: string | null },
): Promise<void> {
  await db.query(`UPDATE clients SET needs_review = $2, review_reason = $3 WHERE id = $1`, [
    clientId,
    review.needsReview,
    review.reviewReason,
  ]);
}

export async function listClientActivity(
  db: Db,
  clientId: string,
): Promise<Array<{ happenedAt: string; labelHe: string }>> {
  const rows = await queryRows<{ happened_at: Date; label_he: string }>(
    db,
    `SELECT happened_at, label_he
     FROM (
       SELECT COALESCE(d.absorbed_on, d.deal_date)::timestamptz AS happened_at,
              CASE WHEN d.deal_status = 'ABSORBED' THEN 'עסקה נקלט' ELSE 'עסקה ממתינה לביצוע' END AS label_he
       FROM deals d
       WHERE d.client_id = $1
       UNION ALL
       SELECT e.updated_at, 'עסקה צפויה שנקלטה'
       FROM expected_deals e
       WHERE e.client_id = $1 AND e.status = 'executed'
       UNION ALL
       SELECT t.done_at, 'משימה בוצעה'
       FROM tasks t
       WHERE t.client_id = $1 AND t.done_at IS NOT NULL
       UNION ALL
       SELECT b.created_at, 'עדכון החזקה'
       FROM client_asset_balances b
       JOIN client_assets a ON a.id = b.asset_id
       WHERE a.client_id = $1
       UNION ALL
       SELECT ev.happened_at, ev.label_he
       FROM client_activity ev
       WHERE ev.client_id = $1
     ) events
     ORDER BY happened_at DESC
     LIMIT 80`,
    [clientId],
  );
  return rows.map((row) => ({
    happenedAt: new Date(row.happened_at).toISOString(),
    labelHe: row.label_he,
  }));
}

export async function findClientByIdHash(
  db: Db,
  hash: string,
): Promise<{ id: string; fullName: string; normalizedName: string; archived: boolean } | null> {
  const rows = await queryRows<{ id: string; full_name: string; normalized_name: string; archived: boolean }>(
    db,
    `SELECT id, full_name, normalized_name, (archived_at IS NOT NULL) AS archived
     FROM clients
     WHERE id_number_hash = $1
       AND merged_into_client_id IS NULL
       AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     LIMIT 1`,
    [hash],
  );
  const row = rows[0];
  return row
    ? { id: row.id, fullName: row.full_name, normalizedName: row.normalized_name, archived: row.archived }
    : null;
}

export async function listImportNames(
  db: Db,
): Promise<Array<{ id: string; normalizedName: string; archived: boolean; hasIdNumber: boolean }>> {
  const rows = await queryRows<{ id: string; normalized_name: string; archived: boolean; has_id_number: boolean }>(
    db,
    `SELECT id, normalized_name, (archived_at IS NOT NULL) AS archived, (id_number_hash IS NOT NULL) AS has_id_number
     FROM clients
     WHERE tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND merged_into_client_id IS NULL`,
  );
  return rows.map((row) => ({
    id: row.id,
    normalizedName: row.normalized_name,
    archived: row.archived,
    hasIdNumber: row.has_id_number,
  }));
}

export async function insertContactActivity(db: Db, clientId: string, labelHe: string, happenedOn: string): Promise<boolean> {
  const inserted = await queryRows<{ id: string }>(
    db,
    `INSERT INTO client_activity (tenant_id, client_id, kind, label_he, happened_at)
     SELECT tenant_id, id, 'contact', $2,
            (($3::date + time '12:00:00') AT TIME ZONE 'Asia/Jerusalem')
     FROM clients
     WHERE id = $1 AND merged_into_client_id IS NULL
     RETURNING id`,
    [clientId, labelHe, happenedOn],
  );
  if (!inserted[0]) return false;
  await db.query(
    `UPDATE clients
     SET last_contact_on = CASE
       WHEN last_contact_on IS NULL OR last_contact_on < $2::date THEN $2::date
       ELSE last_contact_on
     END
     WHERE id = $1`,
    [clientId, happenedOn],
  );
  return true;
}

export async function insertImportedActivity(db: Db, clientId: string): Promise<void> {
  await db.query(
    `INSERT INTO client_activity (tenant_id, client_id, kind, label_he)
     SELECT tenant_id, id, 'imported', 'יובא מקובץ'
     FROM clients
     WHERE id = $1`,
    [clientId],
  );
}

export async function findByNormalizedName(db: Db, normalizedName: string): Promise<ClientRecord | null> {
  const rows = await queryRows<{ id: string }>(
    db,
    `SELECT id FROM clients WHERE normalized_name = $1 AND merged_into_client_id IS NULL AND archived_at IS NULL`,
    [normalizedName],
  );
  const id = rows[0]?.id;
  return id ? findClient(db, id) : null;
}

export async function archiveClient(db: Db, clientId: string): Promise<ClientRecord | null> {
  await db.query(
    `INSERT INTO client_activity (tenant_id, client_id, kind, label_he)
     SELECT tenant_id, id, 'archived', 'הועבר לארכיון'
     FROM clients
     WHERE id = $1 AND archived_at IS NULL AND merged_into_client_id IS NULL`,
    [clientId],
  );
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE clients
     SET archived_at = COALESCE(archived_at, now()),
         archive_reason = COALESCE(archive_reason, 'mistake'),
         left_on = NULL
     WHERE id = $1 AND merged_into_client_id IS NULL
     RETURNING id`,
    [clientId],
  );
  if (!rows[0]) return null;
  return findClient(db, clientId);
}

export async function markClientLeft(db: Db, clientId: string, leftOn: string): Promise<ClientRecord | null> {
  await db.query(
    `INSERT INTO client_activity (tenant_id, client_id, kind, label_he)
     SELECT tenant_id, id, 'left', 'הלקוח עזב'
     FROM clients
     WHERE id = $1 AND archived_at IS NULL AND merged_into_client_id IS NULL`,
    [clientId],
  );
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE clients
     SET archived_at = COALESCE(archived_at, now()), archive_reason = 'left', left_on = $2::date
     WHERE id = $1 AND merged_into_client_id IS NULL
     RETURNING id`,
    [clientId, leftOn],
  );
  if (!rows[0]) return null;
  return findClient(db, clientId);
}

export async function restoreClient(db: Db, clientId: string): Promise<ClientRecord | null> {
  await db.query(
    `UPDATE commission_lines cl
     SET voided_at = now()
     FROM deals d, clients c
     WHERE cl.deal_id = d.id
       AND d.client_id = c.id
       AND c.id = $1
       AND c.archive_reason = 'left'
       AND cl.kind = 'clawback'
       AND cl.voided_at IS NULL
       AND cl.left_on = c.left_on`,
    [clientId],
  );
  await db.query(
    `UPDATE client_assets a
     SET status = 'active', closed_on = NULL
     FROM clients c
     WHERE a.client_id = c.id
       AND c.id = $1
       AND c.archive_reason = 'left'
       AND a.closed_on = c.left_on`,
    [clientId],
  );
  await db.query(
    `INSERT INTO client_activity (tenant_id, client_id, kind, label_he)
     SELECT tenant_id, id, 'restored', 'שוחזר מהארכיון'
     FROM clients
     WHERE id = $1 AND archived_at IS NOT NULL AND merged_into_client_id IS NULL`,
    [clientId],
  );
  const rows = await queryRows<{ id: string }>(
    db,
    `UPDATE clients
     SET archived_at = NULL, archive_reason = NULL, left_on = NULL
     WHERE id = $1 AND merged_into_client_id IS NULL
     RETURNING id`,
    [clientId],
  );
  if (!rows[0]) return null;
  return findClient(db, clientId);
}

export async function mergeClientsSql(db: Db, survivorId: string, absorbId: string): Promise<void> {
  await db.query(`UPDATE client_import_lines SET client_id = $1 WHERE client_id = $2`, [survivorId, absorbId]);
  await db.query(`UPDATE deals SET client_id = $1 WHERE client_id = $2`, [survivorId, absorbId]);
  await db.query(`UPDATE tasks SET client_id = $1 WHERE client_id = $2`, [survivorId, absorbId]);
  await db.query(`UPDATE clients SET merged_into_client_id = $1 WHERE merged_into_client_id = $2`, [
    survivorId,
    absorbId,
  ]);
  await db.query(`UPDATE clients SET merged_into_client_id = $1 WHERE id = $2`, [survivorId, absorbId]);
}
