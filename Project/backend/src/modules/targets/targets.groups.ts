import { DomainError } from '../../domain/errors.js';
import { queryRows, withTenantTransaction, type Db } from '../../db/transaction.js';
import { shekelsToAgorot } from '../commission/money.js';
import { memoKeys, memoized } from '../dashboard/dashboard.memo.js';
import { COUNTS_AS_RAISE } from '../dashboard/dashboard.income.js';
import { progress } from './targets.math.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

const PRODUCT_TYPE_BY_NAME: Record<string, string> = {
  'גמל והשתלמות': 'STUDY_FUND',
  גמל: 'STUDY_FUND',
  השתלמות: 'STUDY_FUND',
  'קופת גמל': 'STUDY_FUND',
  'קרן השתלמות': 'STUDY_FUND',
  'גמל להשקעה': 'INVESTMENT_PROVIDENT_ONGOING',
  חיסכון: 'SAVINGS',
  פנסיה: 'PENSION_TRANSFER',
};

export interface TargetGroupView {
  id: string;
  name: string;
  measure: 'raise' | 'standing_order';
  actual: number;
  target: number;
  remaining: number | null;
  percent: number;
  defined: boolean;
}

interface GroupRow {
  id: string;
  name_he: string;
  measure: 'raise' | 'standing_order';
  target_agorot: string;
  actual_agorot: string;
}

export async function loadGroupProgress(db: Db, start: string, end: string): Promise<TargetGroupView[]> {
  const rows = await memoized(memoKeys.groups(start, end), () => queryRows<GroupRow>(
    db,
    `SELECT g.id,
            g.name_he,
            g.measure,
            g.target_agorot::text,
            COALESCE(SUM(picked.amount), 0)::text AS actual_agorot
     FROM target_groups g
     LEFT JOIN LATERAL (
       SELECT DISTINCT ON (d.id)
         CASE
           WHEN g.measure = 'standing_order'
             THEN COALESCE(NULLIF(d.calculation_snapshot #>> '{deposit,monthlyAgorot}', '')::numeric, 0)
           ELSE ROUND(COALESCE(d.actual_amount, d.expected_amount, 0) * 100)
         END AS amount
       FROM deals d
       JOIN clients c ON c.id = d.client_id AND c.tenant_id = ${TENANT}
       LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
       WHERE d.tenant_id = ${TENANT}
         AND d.deal_date >= $1::date
         AND d.deal_date < $2::date
         AND d.deal_status <> 'CHURNED'
         AND c.merged_into_client_id IS NULL
         AND c.archive_reason IS DISTINCT FROM 'mistake'
         AND ${COUNTS_AS_RAISE}
         AND EXISTS (
           SELECT 1
           FROM target_group_members m
           WHERE m.group_id = g.id
             AND (
               (m.variant_id IS NOT NULL AND d.product_id = m.product_id AND d.variant_id = m.variant_id)
               OR (m.variant_id IS NULL AND d.product_id IS NOT NULL AND d.product_id = m.product_id)
               OR (d.product_id IS NULL AND m.product_type IS NOT NULL AND d.product_type = m.product_type)
             )
         )
       ORDER BY d.id
     ) picked ON true
     WHERE g.tenant_id = ${TENANT}
       AND g.active
     GROUP BY g.id, g.name_he, g.measure, g.target_agorot, g.sort_order
     ORDER BY g.sort_order, g.name_he`,
    [start, end],
  ));
  return rows.map(presentGroup);
}

export function totalGroup(groups: TargetGroupView[]): TargetGroupView {
  const actualAgorot = groups.reduce((sum, group) => sum + Math.round(group.actual * 100), 0);
  const targetAgorot = groups.reduce((sum, group) => sum + Math.round(group.target * 100), 0);
  return presentNumbers('total', 'סה״כ', 'raise', actualAgorot, targetAgorot);
}

export async function saveGroupTargets(
  tenantId: string,
  groups: Array<{ id: string; nameHe: string; targetShekels: string }>,
): Promise<void> {
  await withTenantTransaction(tenantId, async (db) => {
    for (const group of groups) {
      const name = group.nameHe.trim();
      if (name.length < 1 || name.length > 80) throw new DomainError('BAD_TARGET_GROUP');
      const updated = await db.query(
        `UPDATE target_groups
         SET name_he = $2, target_agorot = $3, updated_at = now()
         WHERE id = $1
           AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
        [group.id, name, shekelsToAgorot(group.targetShekels).toString()],
      );
      if (updated.rowCount !== 1) throw new DomainError('TARGET_GROUP_NOT_FOUND');
    }
  });
}

export async function createTargetGroup(
  tenantId: string,
  input: { nameHe: string; measure: 'raise' | 'standing_order'; targetShekels: string; productIds: string[] },
): Promise<void> {
  const name = input.nameHe.trim();
  if (name.length < 1 || name.length > 80) throw new DomainError('BAD_TARGET_GROUP');
  await withTenantTransaction(tenantId, async (db) => {
    const inserted = await queryRows<{ id: string }>(
      db,
      `INSERT INTO target_groups (tenant_id, name_he, sort_order, measure, target_agorot)
       VALUES (
         NULLIF(current_setting('app.tenant_id', true), '')::uuid,
         $1,
         COALESCE((SELECT MAX(sort_order) + 1 FROM target_groups), 1),
         $2,
         $3
       )
       RETURNING id`,
      [name, input.measure, shekelsToAgorot(input.targetShekels).toString()],
    );
    const groupId = inserted[0]?.id;
    if (!groupId) throw new DomainError('BAD_TARGET_GROUP');
    if (input.productIds.length === 0) return;
    const products = await queryRows<{ id: string; name_he: string }>(
      db,
      `SELECT id, name_he FROM products
       WHERE id = ANY($1::uuid[])
         AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
      [input.productIds],
    );
    for (const product of products) {
      const productType = PRODUCT_TYPE_BY_NAME[product.name_he] ?? null;
      await db.query(
        `INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
         VALUES ($1, NULLIF(current_setting('app.tenant_id', true), '')::uuid, $2, $3)`,
        [groupId, product.id, productType],
      );
    }
  });
}

function presentGroup(row: GroupRow): TargetGroupView {
  return presentNumbers(row.id, row.name_he, row.measure, Number(row.actual_agorot), Number(row.target_agorot));
}

function presentNumbers(
  id: string,
  name: string,
  measure: 'raise' | 'standing_order',
  actualAgorot: number,
  targetAgorot: number,
): TargetGroupView {
  const state = progress(actualAgorot, targetAgorot);
  return {
    id,
    name,
    measure,
    actual: actualAgorot / 100,
    target: targetAgorot / 100,
    remaining: state.defined ? Math.max(0, targetAgorot - actualAgorot) / 100 : null,
    percent: state.percent,
    defined: state.defined,
  };
}
