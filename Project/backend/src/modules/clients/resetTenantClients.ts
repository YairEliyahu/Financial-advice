import { syncPortfolioTask } from '../balances/balances.model.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { deletionOrder, type ForeignKeyEdge } from '../../../db/deletionOrder.js';
import { queryRows, type Db } from '../../db/transaction.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

/** Catalog, agreement, and tenant setup. Client rows that point at these stay; these tables do not. */
const KEPT = new Set([
  'tenants',
  'users',
  'sessions',
  'agreement_versions',
  'rate_rules',
  'partner_split_rules',
  'clawback_rules',
  'rule_decisions',
  'manufacturers',
  'manufacturer_aliases',
  'institution_types',
  'products',
  'product_variants',
  'product_legacy_codes',
  'investment_tracks',
  'client_sources',
  'client_statuses',
  'deal_kinds',
  'review_name_patterns',
  'monthly_targets',
  'monthly_revenue_targets',
  'target_groups',
  'target_group_members',
  'feedback_notes',
  'task_kinds',
  'meetings',
  'commission_rules',
  'client_import_batches',
]);

export interface TableCount {
  table: string;
  rows: number;
}

export function quoteIdent(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`Refusing to reset clients: unexpected table ${name}`);
  }
  return `"${name}"`;
}

/** Tables that hang off clients, children first. Kept catalog tables are never included. */
export function clientDataTables(edges: readonly ForeignKeyEdge[]): string[] {
  const childrenOf = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (edge.child === edge.parent || KEPT.has(edge.child)) continue;
    const children = childrenOf.get(edge.parent) ?? new Set<string>();
    children.add(edge.child);
    childrenOf.set(edge.parent, children);
  }
  const reachable = new Set<string>(['clients']);
  const pending = ['clients'];
  while (pending.length > 0) {
    const parent = pending.pop();
    if (!parent) break;
    for (const child of childrenOf.get(parent) ?? []) {
      if (reachable.has(child)) continue;
      reachable.add(child);
      pending.push(child);
    }
  }
  return deletionOrder([...reachable], [...edges]);
}

function whereSql(table: string): string {
  const tenant = `tenant_id = ${TENANT}`;
  return table === 'tasks' ? `${tenant} AND client_id IS NOT NULL` : tenant;
}

async function foreignKeys(db: Db): Promise<ForeignKeyEdge[]> {
  return queryRows<ForeignKeyEdge>(
    db,
    `SELECT DISTINCT tc.table_name AS child, ccu.table_name AS parent
     FROM information_schema.table_constraints tc
     JOIN information_schema.constraint_column_usage ccu
       ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.constraint_schema
     WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`,
  );
}

async function deleteTable(db: Db, table: string): Promise<void> {
  const quoted = quoteIdent(table);
  if (table === 'commission_lines') {
    await db.query(`DELETE FROM ${quoted} WHERE ${whereSql(table)} AND source_line_id IS NOT NULL`);
  }
  if (table === 'clients') {
    await db.query(`UPDATE ${quoted} SET merged_into_client_id = NULL WHERE ${whereSql(table)} AND merged_into_client_id IS NOT NULL`);
  }
  await db.query(`DELETE FROM ${quoted} WHERE ${whereSql(table)}`);
}

/**
 * Deletes one tenant's clients and the rows that hang on them.
 * Quarterly tasks stay, and are reopened: an empty book is not a finished quarter.
 * Counts are taken before the delete. No names are read.
 */
export async function deleteTenantClientData(db: Db): Promise<TableCount[]> {
  const tables = clientDataTables(await foreignKeys(db));
  const counts: TableCount[] = [];
  for (const table of tables) {
    const rows = await queryRows<{ rows: number }>(db, `SELECT count(*)::int AS rows FROM ${quoteIdent(table)} WHERE ${whereSql(table)}`);
    counts.push({ table, rows: rows[0]?.rows ?? 0 });
  }
  for (const table of tables) await deleteTable(db, table);
  await db.query(
    `UPDATE tasks SET done_at = NULL WHERE portfolio_quarter IS NOT NULL AND tenant_id = ${TENANT} AND done_at IS NOT NULL`,
  );
  await syncPortfolioTask(db, jerusalemToday());
  return counts;
}
