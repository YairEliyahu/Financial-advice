import { toCanonicalAnnualGross } from '../../../../shared/rateBasis.js';
import { queryRows, type Db } from '../../db/transaction.js';

export const PILOT_TENANT_ID = '11111111-1111-4111-8111-111111111111';

const VAT = '0.18';
const HQ = '0.10';

export interface RateLine {
  id: string;
  productName: string;
  variantName: string | null;
  institutionName: string | null;
  typeName: string | null;
  kind: string;
  rateType: string;
  rateValue: string | null;
  calculationBase: string | null;
  requiresManual: boolean;
}

export interface AdvisorRateReport {
  versionId: string | null;
  hqBefore: string | null;
  hqAfter: string | null;
  before: RateLine[];
  after: RateLine[];
  changed: RateLine[];
}

function canonical(points: string): string {
  return toCanonicalAnnualGross({
    percentPoints: points,
    period: 'monthly',
    basis: 'net',
    vatRate: VAT,
    hqRate: HQ,
  });
}

const RATE_SQL = `
  SELECT r.id::text AS id,
         p.name_he AS product_name,
         v.name_he AS variant_name,
         m.name_he AS institution_name,
         t.name_he AS type_name,
         r.kind,
         r.rate_type,
         r.rate_value::text AS rate_value,
         r.calculation_base,
         r.requires_manual_amount
  FROM rate_rules r
  JOIN products p ON p.id = r.product_id
  LEFT JOIN product_variants v ON v.id = r.variant_id
  LEFT JOIN manufacturers m ON m.id = r.institution_id
  LEFT JOIN institution_types t ON t.id = r.institution_type_id
  WHERE r.agreement_version_id = $1
    AND r.active
  ORDER BY p.name_he, r.kind, v.name_he NULLS FIRST, m.name_he NULLS FIRST
`;

function mapLine(row: {
  id: string;
  product_name: string;
  variant_name: string | null;
  institution_name: string | null;
  type_name: string | null;
  kind: string;
  rate_type: string;
  rate_value: string | null;
  calculation_base: string | null;
  requires_manual_amount: boolean;
}): RateLine {
  return {
    id: row.id,
    productName: row.product_name,
    variantName: row.variant_name,
    institutionName: row.institution_name,
    typeName: row.type_name,
    kind: row.kind,
    rateType: row.rate_type,
    rateValue: row.rate_value,
    calculationBase: row.calculation_base,
    requiresManual: row.requires_manual_amount,
  };
}

async function readRates(db: Db, versionId: string): Promise<RateLine[]> {
  const rows = await queryRows<{
    id: string;
    product_name: string;
    variant_name: string | null;
    institution_name: string | null;
    type_name: string | null;
    kind: string;
    rate_type: string;
    rate_value: string | null;
    calculation_base: string | null;
    requires_manual_amount: boolean;
  }>(db, RATE_SQL, [versionId]);
  return rows.map(mapLine);
}

function lineKey(line: RateLine): string {
  return [line.productName, line.variantName ?? '', line.institutionName ?? '', line.typeName ?? '', line.kind].join('|');
}

export async function applyAdvisorRates(db: Db): Promise<AdvisorRateReport> {
  const versions = await queryRows<{ id: string; hq: string }>(
    db,
    `SELECT id::text, hq_overhead_rate::text AS hq
     FROM agreement_versions
     WHERE valid_to IS NULL
     ORDER BY valid_from DESC
     LIMIT 1`,
  );
  const version = versions[0];
  if (!version) {
    return { versionId: null, hqBefore: null, hqAfter: null, before: [], after: [], changed: [] };
  }
  const before = await readRates(db, version.id);
  const savings = canonical('0.018');
  const gemel = canonical('0.0135');

  await db.query(`UPDATE agreement_versions SET hq_overhead_rate = $2 WHERE id = $1`, [version.id, HQ]);

  await db.query(
    `UPDATE rate_rules r
     SET rate_value = seed.rate_value::numeric, rate_type = 'percent', calculation_base = 'aum',
         requires_manual_amount = false, payment_frequency = 'monthly'
     FROM products p
     JOIN (VALUES
       ('חיסכון', $2::numeric),
       ('גמל והשתלמות', $3::numeric),
       ('גמל', $3::numeric),
       ('השתלמות', $3::numeric),
       ('גמל להשקעה', $3::numeric)
     ) AS seed(name_he, rate_value) ON p.name_he = seed.name_he
     WHERE r.agreement_version_id = $1
       AND r.product_id = p.id
       AND r.kind = 'trailing'
       AND r.active
       AND r.institution_id IS NULL
       AND r.institution_type_id IS NULL`,
    [version.id, savings, gemel],
  );

  await db.query(
    `INSERT INTO rate_rules (
       tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
       kind, rate_type, rate_value, calculation_base, payment_frequency
     )
     SELECT p.tenant_id, $1, p.id, NULL, NULL, NULL, 'trailing', 'percent', seed.rate_value, 'aum', 'monthly'
     FROM products p
     JOIN (VALUES
       ('חיסכון', $2::numeric),
       ('גמל והשתלמות', $3::numeric),
       ('גמל', $3::numeric),
       ('השתלמות', $3::numeric),
       ('גמל להשקעה', $3::numeric)
     ) AS seed(name_he, rate_value) ON p.name_he = seed.name_he
     WHERE NOT EXISTS (
       SELECT 1 FROM rate_rules existing
       WHERE existing.agreement_version_id = $1
         AND existing.product_id = p.id
         AND existing.kind = 'trailing'
         AND existing.variant_id IS NULL
         AND existing.institution_id IS NULL
         AND existing.institution_type_id IS NULL
     )`,
    [version.id, savings, gemel],
  );

  await db.query(
    `UPDATE rate_rules r
     SET rate_type = 'per_million', rate_value = 0, requires_manual_amount = false, calculation_base = 'aum'
     FROM products p
     JOIN product_variants v ON v.product_id = p.id AND v.name_he = 'ניוד צבירה'
     JOIN manufacturers m ON m.name_he IN ('כלל', 'הפניקס')
     WHERE r.agreement_version_id = $1
       AND r.product_id = p.id
       AND r.institution_id = m.id
       AND p.name_he = 'פנסיה'
       AND r.variant_id = v.id
       AND r.kind = 'scope'`,
    [version.id],
  );

  await db.query(
    `UPDATE rate_rules r
     SET rate_value = seed.rate_value::numeric, rate_type = 'percent', calculation_base = 'deposit',
         requires_manual_amount = false
     FROM products p
     JOIN product_variants v ON v.product_id = p.id AND v.name_he = 'הפקדות שוטפות'
     JOIN institution_types t ON true
     JOIN (VALUES ('בתי השקעות', 0.07), ('חברות ביטוח', 0.10)) AS seed(type_name, rate_value)
       ON t.name_he = seed.type_name
     WHERE r.agreement_version_id = $1
       AND r.institution_type_id = t.id
       AND r.product_id = p.id
       AND p.name_he = 'פנסיה'
       AND r.variant_id = v.id
       AND r.kind = 'ongoing_deposits'
       AND r.institution_id IS NULL`,
    [version.id],
  );

  await db.query(
    `INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
     SELECT tenant_id, id, 'pension_ongoing_base', 'open', NULL
     FROM agreement_versions
     WHERE id = $1
     ON CONFLICT (agreement_version_id, decision_key) DO NOTHING`,
    [version.id],
  );

  const after = await readRates(db, version.id);
  const beforeByKey = new Map(before.map((line) => [lineKey(line), line]));
  const changed = after.filter((line) => {
    const previous = beforeByKey.get(lineKey(line));
    if (!previous) return true;
    return (
      previous.rateType !== line.rateType ||
      previous.rateValue !== line.rateValue ||
      previous.calculationBase !== line.calculationBase ||
      previous.requiresManual !== line.requiresManual
    );
  });
  return {
    versionId: version.id,
    hqBefore: version.hq,
    hqAfter: HQ,
    before,
    after,
    changed,
  };
}
