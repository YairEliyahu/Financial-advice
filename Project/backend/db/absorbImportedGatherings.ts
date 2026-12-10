import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { isNeonHost } from '../../shared/refuseNeon.js';
import { queryRows, type Db } from '../src/db/transaction.js';
import { DomainError } from '../src/domain/errors.js';
import { absorbDealOn } from '../src/modules/deals/deals.service.js';
import { upsertEarnedLine } from '../src/modules/deals/deals.model.js';
import { PILOT_TENANT_ID } from '../src/modules/settings/advisorRates.js';

export { PILOT_TENANT_ID };

/** Wide-import gatherings from the December 2026 book. */
export const IMPORT_ABSORB_FROM = '2026-12-01';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

class DryRun extends Error {}

export function confirmTenantFromArgv(argv: string[]): string | undefined {
  const prefix = '--confirm-tenant=';
  const matches = argv.filter((arg) => arg.startsWith(prefix));
  if (matches.length > 1) {
    throw new Error('Refusing to absorb imported gatherings: pass --confirm-tenant once.');
  }
  if (matches.length === 0) return undefined;
  return matches[0]!.slice(prefix.length);
}

// shadow_test is the default. Neon (and any other database) stays refused
// unless SEED_TARGET=production and --confirm-tenant is the pilot tenant.
export function assertImportAbsorbTarget(input: {
  databaseName: string;
  host: string;
  seedTarget: string | undefined;
  confirmTenant: string | undefined;
}): void {
  const confirm = input.confirmTenant?.trim();
  if (confirm !== PILOT_TENANT_ID) {
    throw new Error('Refusing to absorb imported gatherings: --confirm-tenant must equal the pilot tenant.');
  }
  const databaseName = input.databaseName.trim();
  const host = input.host.trim().toLowerCase().replace(/\.$/, '');
  const local = host === '' || host.startsWith('/') || LOCAL_HOSTS.has(host);
  if (local && databaseName === 'shadow_test' && !isNeonHost(host)) return;
  if (input.seedTarget?.trim() === 'production') return;
  throw new Error(
    `Refusing to absorb imported gatherings on database ${databaseName || 'unknown'}. Expected shadow_test, or SEED_TARGET=production.`,
  );
}

interface Candidate {
  id: string;
  productType: string;
  dealDate: string;
}

interface LineSnap {
  kind: 'scope' | 'trailing';
  rows: number;
  amountAgorot: string | null;
  netAgorot: string | null;
}

export interface AbsorbGatheringReport {
  candidates: number;
  absorbed: number;
  skipped: number;
  deals: Array<{
    id: string;
    productType: string;
    dealDate: string;
    status: 'ABSORBED';
    absorbedOn: string;
    recognizedNetScope: string | null;
    recognizedNetMonthlyOngoing: string | null;
  }>;
  commissionLines: {
    before: { scope: number; trailing: number };
    after: { scope: number; trailing: number };
  };
}

function emptyTally(): { scope: number; trailing: number } {
  return { scope: 0, trailing: 0 };
}

function addTally(tally: { scope: number; trailing: number }, lines: LineSnap[]): void {
  for (const line of lines) {
    if (line.kind === 'scope') tally.scope += line.rows;
    if (line.kind === 'trailing') tally.trailing += line.rows;
  }
}

async function activeLines(db: Db, dealId: string): Promise<LineSnap[]> {
  const rows = await queryRows<{
    kind: 'scope' | 'trailing';
    rows: number;
    amount_agorot: string | null;
    net_agorot: string | null;
  }>(
    db,
    `SELECT kind, count(*)::int AS rows,
            sum(amount_agorot)::bigint::text AS amount_agorot,
            sum(net_agorot)::bigint::text AS net_agorot
     FROM commission_lines
     WHERE deal_id = $1 AND voided_at IS NULL AND kind IN ('scope', 'trailing')
     GROUP BY kind`,
    [dealId],
  );
  return rows.map((row) => ({
    kind: row.kind,
    rows: row.rows,
    amountAgorot: row.amount_agorot,
    netAgorot: row.net_agorot,
  }));
}

function assertSingleLines(dealId: string, lines: LineSnap[]): void {
  for (const line of lines) {
    if (line.rows > 1) {
      throw new Error(`Refusing to absorb ${dealId}: ${line.rows} active ${line.kind} commission lines`);
    }
  }
}

async function pinRecognizedToExpected(db: Db, dealId: string): Promise<void> {
  await db.query(
    `UPDATE deals SET
       recognized_gross_scope = expected_gross_scope,
       recognized_net_scope = expected_net_scope,
       recognized_gross_monthly_ongoing = expected_gross_monthly_ongoing,
       recognized_net_monthly_ongoing = expected_net_monthly_ongoing,
       recognized_annual_pace_gross = expected_annual_pace_gross,
       recognized_annual_pace_net = expected_annual_pace_net,
       updated_at = now()
     WHERE id = $1
       AND deal_status = 'ABSORBED'
       AND NOT (
         expected_gross_scope IS NOT DISTINCT FROM recognized_gross_scope
         AND expected_net_scope IS NOT DISTINCT FROM recognized_net_scope
         AND expected_gross_monthly_ongoing IS NOT DISTINCT FROM recognized_gross_monthly_ongoing
         AND expected_net_monthly_ongoing IS NOT DISTINCT FROM recognized_net_monthly_ongoing
         AND expected_annual_pace_gross IS NOT DISTINCT FROM recognized_annual_pace_gross
         AND expected_annual_pace_net IS NOT DISTINCT FROM recognized_annual_pace_net
       )`,
    [dealId],
  );
}

async function keepExistingLines(db: Db, tenantId: string, dealId: string, before: LineSnap[]): Promise<void> {
  const after = await activeLines(db, dealId);
  for (const kind of ['scope', 'trailing'] as const) {
    const prior = before.find((line) => line.kind === kind);
    const next = after.find((line) => line.kind === kind);
    const priorRows = prior?.rows ?? 0;
    const nextRows = next?.rows ?? 0;
    if (priorRows > 0 && nextRows !== priorRows) {
      throw new Error(`Refusing to absorb ${dealId}: ${kind} commission lines changed from ${priorRows} to ${nextRows}`);
    }
    if (
      prior &&
      prior.rows === 1 &&
      prior.amountAgorot != null &&
      prior.netAgorot != null &&
      (prior.amountAgorot !== next?.amountAgorot || prior.netAgorot !== next?.netAgorot)
    ) {
      await upsertEarnedLine(db, {
        tenantId,
        dealId,
        kind,
        amountAgorot: BigInt(prior.amountAgorot),
        netAgorot: BigInt(prior.netAgorot),
      });
    }
  }
}

export async function absorbSubmittedImportDeals(db: Db, tenantId: string): Promise<AbsorbGatheringReport> {
  await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
  const candidates = await queryRows<{ id: string; product_type: string; deal_date: string }>(
    db,
    `SELECT id::text, product_type, deal_date::text AS deal_date
     FROM deals
     WHERE tenant_id = $1
       AND deal_status = 'SUBMITTED'
       AND deal_date >= $2::date
     ORDER BY deal_date, id`,
    [tenantId, IMPORT_ABSORB_FROM],
  );
  const before = emptyTally();
  const after = emptyTally();
  const deals: AbsorbGatheringReport['deals'] = [];
  let skipped = 0;

  for (const row of candidates) {
    const candidate: Candidate = { id: row.id, productType: row.product_type, dealDate: row.deal_date };
    const linesBefore = await activeLines(db, candidate.id);
    assertSingleLines(candidate.id, linesBefore);
    try {
      await absorbDealOn(db, tenantId, candidate.id, {}, { absorbedOn: candidate.dealDate });
    } catch (error) {
      if (error instanceof DomainError && error.code === 'ALREADY_ABSORBED') {
        skipped += 1;
        continue;
      }
      throw error;
    }
    await pinRecognizedToExpected(db, candidate.id);
    await keepExistingLines(db, tenantId, candidate.id, linesBefore);
    const linesAfter = await activeLines(db, candidate.id);
    addTally(before, linesBefore);
    addTally(after, linesAfter);
    const recognized = await queryRows<{
      status: string;
      absorbed_on: string;
      recognized_net_scope: string | null;
      recognized_net_monthly: string | null;
    }>(
      db,
      `SELECT deal_status AS status, absorbed_on::text AS absorbed_on,
              recognized_net_scope::text AS recognized_net_scope,
              recognized_net_monthly_ongoing::text AS recognized_net_monthly
       FROM deals WHERE id = $1`,
      [candidate.id],
    );
    const saved = recognized[0];
    if (!saved || saved.status !== 'ABSORBED' || saved.absorbed_on !== candidate.dealDate) {
      throw new Error(`Refusing to absorb ${candidate.id}: absorb did not land on ${candidate.dealDate}`);
    }
    deals.push({
      id: candidate.id,
      productType: candidate.productType,
      dealDate: candidate.dealDate,
      status: 'ABSORBED',
      absorbedOn: saved.absorbed_on,
      recognizedNetScope: saved.recognized_net_scope,
      recognizedNetMonthlyOngoing: saved.recognized_net_monthly,
    });
  }

  return {
    candidates: candidates.length,
    absorbed: deals.length,
    skipped,
    deals,
    commissionLines: { before, after },
  };
}

export interface BackfillResult extends AbsorbGatheringReport {
  mode: 'apply' | 'dry-run';
  tenantId: string;
  database: string;
  fromDate: string;
}

function connectionHost(connectionString: string): string {
  const url = new URL(connectionString);
  const param = url.searchParams.get('host');
  if (param && isNeonHost(param)) return param;
  return url.hostname;
}

export async function backfillImportedGatherings(
  options: {
    apply?: boolean;
    argv?: string[];
    seedTarget?: string;
    connectionString?: string;
  } = {},
): Promise<BackfillResult> {
  const argv = options.argv ?? process.argv;
  const apply = options.apply ?? argv.includes('--apply');
  const seedTarget = 'seedTarget' in options ? options.seedTarget : process.env.SEED_TARGET;
  const confirmTenant = confirmTenantFromArgv(argv);
  const connectionString =
    options.connectionString?.trim() || process.env.MIGRATION_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error('MIGRATION_DATABASE_URL or DATABASE_URL is required');

  const pool = new pg.Pool({ connectionString });
  const client = await pool.connect();
  let started = false;
  let payload: BackfillResult = {
    mode: apply ? 'apply' : 'dry-run',
    tenantId: PILOT_TENANT_ID,
    database: '',
    fromDate: IMPORT_ABSORB_FROM,
    candidates: 0,
    absorbed: 0,
    skipped: 0,
    deals: [],
    commissionLines: { before: emptyTally(), after: emptyTally() },
  };
  try {
    const database = await client.query<{ name: string }>(`SELECT current_database() AS name`);
    const databaseName = database.rows[0]?.name ?? '';
    assertImportAbsorbTarget({
      databaseName,
      host: connectionHost(connectionString),
      seedTarget,
      confirmTenant,
    });
    const membership = await client.query<{ ok: boolean }>(`SELECT pg_has_role(current_user, 'shadow_app', 'SET') AS ok`);
    await client.query('BEGIN');
    started = true;
    if (!membership.rows[0]?.ok) {
      await client.query('GRANT shadow_app TO CURRENT_USER');
    }
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [PILOT_TENANT_ID]);
    await client.query('SET LOCAL ROLE shadow_app');
    const exists = await client.query(`SELECT id FROM tenants WHERE id = $1`, [PILOT_TENANT_ID]);
    if (exists.rowCount === 0) {
      throw new Error('Refusing to absorb imported gatherings: the pilot tenant does not exist.');
    }
    const report = await absorbSubmittedImportDeals(client, PILOT_TENANT_ID);
    payload = {
      mode: apply ? 'apply' : 'dry-run',
      tenantId: PILOT_TENANT_ID,
      database: databaseName,
      fromDate: IMPORT_ABSORB_FROM,
      ...report,
    };
    console.log(JSON.stringify(payload, null, 2));
    if (!apply) throw new DryRun();
    await client.query('COMMIT');
    started = false;
    return payload;
  } catch (error) {
    if (started) await client.query('ROLLBACK');
    if (error instanceof DryRun) return payload;
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isDirectRun()) {
  backfillImportedGatherings().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
