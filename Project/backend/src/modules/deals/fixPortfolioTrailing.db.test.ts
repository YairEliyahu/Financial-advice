import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APPOINTMENT_KIND,
  FOUR_SEASONS_KIND,
  INHERITANCE_APPOINTMENT,
  INHERITANCE_TRANSFER,
} from '../../../../shared/appointment.js';
import { labels } from '../../../../shared/labels.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import {
  formatAgorotWords,
  parseDecimal,
  percentGrossAgorot,
  roundDiv,
  shekelsToAgorot,
  trailingPocketAgorot,
} from '../commission/money.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { jerusalemYearMonth } from '../dashboard/dates.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';
import { createDeal, updateDeal } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';
const migrationPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../db/migrations/040_fix_portfolio_trailing.sql',
);

async function migrationSql(): Promise<string> {
  return readFile(migrationPath, 'utf8');
}

/** CREATE FUNCTION bodies only — migration DO/DROP are not re-run in tests. */
async function loadFixFunctions(
  db: Parameters<Parameters<typeof withOwnerTenantTransaction>[1]>[0],
): Promise<void> {
  const sql = await migrationSql();
  const start = sql.indexOf('CREATE OR REPLACE FUNCTION fix_pm_trailing_round_div');
  const end = sql.indexOf('\nDO $$');
  if (start < 0 || end < 0) throw new Error('040 function block missing');
  await db.query(sql.slice(start, end));
}

function expectedTrailing(amountShekels: string, rate = '0.0035') {
  const base = shekelsToAgorot(amountShekels);
  const annualGross = percentGrossAgorot(base, rate, null);
  const monthlyGross = roundDiv(annualGross, 12n);
  const vat = parseDecimal('0.18');
  const hq = parseDecimal('0.10');
  const split = parseDecimal('0.50');
  const annualNet = trailingPocketAgorot(annualGross, vat, hq, split);
  const monthlyNet = trailingPocketAgorot(monthlyGross, vat, hq, split);
  return { annualGross, monthlyGross, annualNet, monthlyNet };
}

function staleSnapshot(input: {
  amountShekels: string;
  versionId: string;
  productId: string;
  annualGrossAgorot: bigint;
  annualNetAgorot: bigint;
  monthlyGrossAgorot: bigint;
  monthlyNetAgorot: bigint;
  partnerSplit: boolean;
  rateLabel: string;
  rateSource?: string;
}) {
  const depositAgorot = shekelsToAgorot(input.amountShekels).toString();
  return {
    versionId: input.versionId,
    versionValidFrom: '2020-01-01',
    rates: { vatRate: '0.18', hqOverheadRate: '0.10', partnerSplitRate: '0.50' },
    ruleIds: { scope: null, trailing: 'trail', ongoing: null, successFee: null },
    decisions: [],
    lines: [
      { text: 'שכר בסיס (נפרעים)' },
      { text: 'גרסת הסכם מתאריך 01/01/2020' },
      { text: input.rateSource ?? labels.generalRate },
      { text: input.rateLabel },
      { text: `שכר בסיס (נפרעים) לשנה: ${formatAgorotWords(input.annualGrossAgorot)}` },
      { text: 'אחרי הוצאות מטה 10%' },
      ...(input.partnerSplit ? [{ text: 'אחרי חלק שותף 50%' }] : []),
      { text: `חילוץ מע״מ: ${formatAgorotWords(input.annualNetAgorot)}` },
      { text: `נטו ליועץ: ${formatAgorotWords(input.annualNetAgorot)}` },
    ],
    countsAsRaise: true,
    amounts: {
      scopeGrossAgorot: '300000',
      scopeNetAgorot: '114407',
      afterHqAgorot: '270000',
      afterSplitAgorot: '135000',
      agencyShareAgorot: '135000',
      trailingAnnualGrossAgorot: input.annualGrossAgorot.toString(),
      trailingAnnualNetAgorot: input.annualNetAgorot.toString(),
      trailingMonthlyGrossAgorot: input.monthlyGrossAgorot.toString(),
      trailingMonthlyNetAgorot: input.monthlyNetAgorot.toString(),
      trailingPartnerSplit: input.partnerSplit,
      ongoingAnnualGrossAgorot: null,
      ongoingAfterShareAgorot: null,
      ongoingPocketAgorot: null,
      pensionOneTime: false,
      ongoingExpectedPayment: null,
    },
    explanations: {
      scope: 'scope kept',
      trailingAnnual: input.partnerSplit
        ? 'מהסכום stale הורדנו 10% הוצאות מטה, ירד חלק השותף'
        : 'מהסכום stale הורדנו 10% הוצאות מטה ואז מע״מ 18% ← stale נטו. חלק השותף לא יורד משכר הבסיס.',
      trailingMonthly: 'stale monthly',
      trailingNet: input.partnerSplit
        ? 'מהברוטו stale הורדנו 10% הוצאות מטה, ירד חלק השותף'
        : 'מהברוטו stale הורדנו 10% הוצאות מטה ואז מע״מ 18% ← stale נטו. חלק השותף לא יורד משכר הבסיס.',
      agencyShare: null,
      myShare: null,
      received: null,
      remaining: null,
      ongoingAnnual: null,
    },
    dealKindId: 'kind',
    productId: input.productId,
    variantId: null,
    deposit: { type: 'one_time', oneTimeAgorot: depositAgorot, monthlyAgorot: null },
  };
}

type TrailingView = {
  id: string;
  expected_monthly: string | null;
  expected_net_monthly: string | null;
  expected_annual: string | null;
  expected_annual_net: string | null;
  recognized_monthly: string | null;
  recognized_net_monthly: string | null;
  recognized_annual: string | null;
  recognized_annual_net: string | null;
  scope_net: string | null;
  received: string;
  deposit: unknown;
  status: string;
  recon: string;
  note: string | null;
  version: string | null;
  kind_id: string | null;
  inheritance: string | null;
  trail_gross: string | null;
  trail_net: string | null;
  trail_monthly: string | null;
  trail_monthly_net: string | null;
  partner: boolean | null;
  explanation_annual: string | null;
  explanation_monthly: string | null;
  explanation_net: string | null;
  lines: unknown;
  line_amount: string | null;
  line_net: string | null;
  snap: unknown;
};

async function readTrailing(tenant: string, ids: string[]): Promise<TrailingView[]> {
  return withOwnerTenantTransaction(tenant, async (db) =>
    queryRows<TrailingView>(
      db,
      `SELECT d.id::text,
              d.expected_gross_monthly_ongoing::text AS expected_monthly,
              d.expected_net_monthly_ongoing::text AS expected_net_monthly,
              d.expected_annual_pace_gross::text AS expected_annual,
              d.expected_annual_pace_net::text AS expected_annual_net,
              d.recognized_gross_monthly_ongoing::text AS recognized_monthly,
              d.recognized_net_monthly_ongoing::text AS recognized_net_monthly,
              d.recognized_annual_pace_gross::text AS recognized_annual,
              d.recognized_annual_pace_net::text AS recognized_annual_net,
              d.recognized_net_scope::text AS scope_net,
              d.received_agorot::text AS received,
              d.calculation_snapshot->'deposit' AS deposit,
              d.deal_status AS status,
              d.reconciliation_status AS recon,
              d.note,
              d.agreement_version_id::text AS version,
              d.deal_kind_id::text AS kind_id,
              d.inheritance_origin AS inheritance,
              d.calculation_snapshot #>> '{amounts,trailingAnnualGrossAgorot}' AS trail_gross,
              d.calculation_snapshot #>> '{amounts,trailingAnnualNetAgorot}' AS trail_net,
              d.calculation_snapshot #>> '{amounts,trailingMonthlyGrossAgorot}' AS trail_monthly,
              d.calculation_snapshot #>> '{amounts,trailingMonthlyNetAgorot}' AS trail_monthly_net,
              (d.calculation_snapshot #>> '{amounts,trailingPartnerSplit}')::boolean AS partner,
              d.calculation_snapshot #>> '{explanations,trailingAnnual}' AS explanation_annual,
              d.calculation_snapshot #>> '{explanations,trailingMonthly}' AS explanation_monthly,
              d.calculation_snapshot #>> '{explanations,trailingNet}' AS explanation_net,
              d.calculation_snapshot->'lines' AS lines,
              c.amount_agorot::text AS line_amount,
              c.net_agorot::text AS line_net,
              d.calculation_snapshot AS snap
       FROM deals d
       LEFT JOIN commission_lines c ON c.deal_id = d.id AND c.kind = 'trailing'
       WHERE d.id = ANY($1::uuid[])
       ORDER BY d.id`,
      [ids],
    ),
  );
}

describe.skipIf(!databaseUrl)('fix portfolio management trailing migration', () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const clientId = randomUUID();
  const otherClientId = randomUUID();
  let makerId = '';
  let insurerId = '';
  let portfolioId = '';
  let savingsId = '';
  let versionId = '';
  let otherMakerId = '';
  let otherPortfolioId = '';
  let otherVersionId = '';
  let standardKindId = '';
  let appointmentKindId = '';
  let fourSeasonsKindId = '';
  let houseTypeId = '';

  const stale42Id = randomUUID();
  const rightGrossNoSplitId = randomUUID();
  const lineOnlyId = randomUUID();
  const alreadyCorrectId = randomUUID();
  const savingsDealId = randomUUID();
  const otherTenantDealId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await purgeTenant(tenantId).catch(() => undefined);
    await purgeTenant(otherTenantId).catch(() => undefined);
    await closePool();
    await closeOwnerPool();
  });

  beforeAll(async () => {
    if (!databaseUrl) return;
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await loadFixFunctions(db);
    });

    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'תיקון נפרעים')`, [tenantId]);
      versionId = randomUUID();
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      makerId = randomUUID();
      insurerId = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מור', 'INVESTMENT_HOUSE')`,
        [makerId, tenantId],
      );
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'הפניקס', 'INSURANCE')`,
        [insurerId, tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const ids = await queryRows<{
        portfolio_id: string;
        savings_id: string;
        standard_kind: string;
        appointment_kind: string;
        four_kind: string;
        house_type: string | null;
      }>(
        db,
        `SELECT portfolio.id AS portfolio_id,
                savings.id AS savings_id,
                standard.id AS standard_kind,
                appointment.id AS appointment_kind,
                four.id AS four_kind,
                maker.institution_type_id::text AS house_type
         FROM products portfolio
         JOIN products savings ON savings.tenant_id = portfolio.tenant_id AND savings.name_he = 'חיסכון'
         JOIN deal_kinds standard ON standard.tenant_id = portfolio.tenant_id AND standard.name_he = 'כסף חדש'
         JOIN deal_kinds appointment ON appointment.tenant_id = portfolio.tenant_id AND appointment.name_he = $2
         JOIN deal_kinds four ON four.tenant_id = portfolio.tenant_id AND four.name_he = $3
         JOIN manufacturers maker ON maker.id = $4
         WHERE portfolio.tenant_id = $1 AND portfolio.name_he = 'ניהול תיקים'`,
        [tenantId, APPOINTMENT_KIND, FOUR_SEASONS_KIND, makerId],
      );
      portfolioId = ids[0]?.portfolio_id ?? '';
      savingsId = ids[0]?.savings_id ?? '';
      standardKindId = ids[0]?.standard_kind ?? '';
      appointmentKindId = ids[0]?.appointment_kind ?? '';
      fourSeasonsKindId = ids[0]?.four_kind ?? '';
      houseTypeId = ids[0]?.house_type ?? '';
      if (!portfolioId || !savingsId || !standardKindId || !appointmentKindId || !fourSeasonsKindId) {
        throw new Error('CATALOG');
      }
      await db.query(
        `UPDATE rate_rules
         SET trailing_partner_split = true, rate_value = 0.0035
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing' AND institution_id IS NULL AND institution_type_id IS NULL`,
        [tenantId, portfolioId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח סינתטי', 'לקוח סינתטי', 'ACTIVE')`,
        [clientId, tenantId],
      );
    });

    await withOwnerTenantTransaction(otherTenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'שוכר שני')`, [otherTenantId]);
      otherVersionId = randomUUID();
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [otherVersionId, otherTenantId],
      );
      otherMakerId = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מיטב', 'INVESTMENT_HOUSE')`,
        [otherMakerId, otherTenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const ids = await queryRows<{ portfolio_id: string }>(
        db,
        `SELECT id AS portfolio_id FROM products WHERE tenant_id = $1 AND name_he = 'ניהול תיקים'`,
        [otherTenantId],
      );
      otherPortfolioId = ids[0]?.portfolio_id ?? '';
      await db.query(
        `UPDATE rate_rules
         SET trailing_partner_split = true, rate_value = 0.0035
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'`,
        [otherTenantId, otherPortfolioId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח שוכר', 'לקוח שוכר', 'ACTIVE')`,
        [otherClientId, otherTenantId],
      );
    });
  });

  async function insertPortfolioDeal(input: {
    id: string;
    tenant: string;
    client: string;
    maker: string;
    product: string;
    version: string;
    amount: string;
    snapshot: unknown;
    expectedMonthlyGross: string;
    expectedMonthlyNet: string;
    expectedAnnualGross: string;
    expectedAnnualNet: string;
    lineGrossAgorot: bigint;
    lineNetAgorot: bigint;
    receivedAgorot?: string;
    dealKindId?: string;
    inheritanceOrigin?: string | null;
    dealStatus?: 'SUBMITTED' | 'ABSORBED' | 'CHURNED';
    recognizedMonthlyGross?: string | null;
    recognizedMonthlyNet?: string | null;
    recognizedAnnualGross?: string | null;
    recognizedAnnualNet?: string | null;
    includeTrailingLine?: boolean;
  }) {
    const status = input.dealStatus ?? 'ABSORBED';
    const recognizedMonthlyGross =
      input.recognizedMonthlyGross === undefined
        ? status === 'SUBMITTED'
          ? null
          : input.expectedMonthlyGross
        : input.recognizedMonthlyGross;
    const recognizedMonthlyNet =
      input.recognizedMonthlyNet === undefined
        ? status === 'SUBMITTED'
          ? null
          : input.expectedMonthlyNet
        : input.recognizedMonthlyNet;
    const recognizedAnnualGross =
      input.recognizedAnnualGross === undefined
        ? status === 'SUBMITTED'
          ? null
          : input.expectedAnnualGross
        : input.recognizedAnnualGross;
    const recognizedAnnualNet =
      input.recognizedAnnualNet === undefined
        ? status === 'SUBMITTED'
          ? null
          : input.expectedAnnualNet
        : input.recognizedAnnualNet;
    await withOwnerTenantTransaction(input.tenant, async (db) => {
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, product_id, deal_kind_id, inheritance_origin,
           deal_date, absorbed_on,
           expected_amount, actual_amount,
           expected_gross_scope, expected_net_scope,
           expected_gross_monthly_ongoing, expected_net_monthly_ongoing,
           expected_annual_pace_gross, expected_annual_pace_net,
           recognized_gross_scope, recognized_net_scope,
           recognized_gross_monthly_ongoing, recognized_net_monthly_ongoing,
           recognized_annual_pace_gross, recognized_annual_pace_net,
           enters_aum, deal_status, reconciliation_status,
           agreement_version_id, calculation_snapshot, rule_snapshot, received_agorot
         ) VALUES (
           $1, $2, $3, $4, 'PORTFOLIO_MANAGEMENT', $5, $6, $7,
           '2026-12-01'::date, CASE WHEN $14 = 'SUBMITTED' THEN NULL ELSE '2026-12-01'::date END,
           $8, $8,
           3000.00, 1144.07,
           $9, $10,
           $11, $12,
           CASE WHEN $14 = 'SUBMITTED' THEN NULL ELSE 3000.00 END,
           CASE WHEN $14 = 'SUBMITTED' THEN NULL ELSE 1144.07 END,
           $15, $16,
           $17, $18,
           true, $14, 'PENDING_REVIEW',
           $13, $19::jsonb, $19::jsonb, $20
         )`,
        [
          input.id,
          input.tenant,
          input.client,
          input.maker,
          input.product,
          input.dealKindId ?? standardKindId,
          input.inheritanceOrigin ?? null,
          input.amount,
          input.expectedMonthlyGross,
          input.expectedMonthlyNet,
          input.expectedAnnualGross,
          input.expectedAnnualNet,
          input.version,
          status,
          recognizedMonthlyGross,
          recognizedMonthlyNet,
          recognizedAnnualGross,
          recognizedAnnualNet,
          JSON.stringify(input.snapshot),
          input.receivedAgorot ?? '0',
        ],
      );
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES ($1, $2, 'scope', 300000, 114407)`,
        [input.tenant, input.id],
      );
      if (input.includeTrailingLine !== false) {
        await db.query(
          `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
           VALUES ($1, $2, 'trailing', $3, $4)`,
          [input.tenant, input.id, input.lineGrossAgorot.toString(), input.lineNetAgorot.toString()],
        );
      }
    });
  }

  async function runFix(tenant: string): Promise<number> {
    return withOwnerTenantTransaction(tenant, async (db) => {
      await loadFixFunctions(db);
      const rows = await queryRows<{ fixed: number }>(
        db,
        `SELECT fix_portfolio_management_trailing_for_current_tenant() AS fixed`,
      );
      return rows[0]?.fixed ?? -1;
    });
  }

  it('drops temporary helpers at the end of the migration SQL', async () => {
    const sql = await migrationSql();
    const dropSection = sql.slice(sql.indexOf('-- Do not leave temporary fix_* helpers'));
    for (const name of [
      'fix_portfolio_management_trailing_for_current_tenant()',
      'fix_pm_trailing_kind_pays(text, text, text, text, text)',
      'fix_pm_trailing_round_div(numeric, numeric)',
      'fix_pm_trailing_parse_decimal(text)',
    ]) {
      expect(dropSection).toContain(`DROP FUNCTION IF EXISTS ${name}`);
    }
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await loadFixFunctions(db);
      const before = await queryRows<{ ok: boolean }>(
        db,
        `SELECT to_regprocedure('public.fix_portfolio_management_trailing_for_current_tenant()') IS NOT NULL AS ok`,
      );
      expect(before[0]?.ok).toBe(true);
      await db.query(dropSection.replace(/^--.*$/m, ''));
      const after = await queryRows<{ ok: boolean }>(
        db,
        `SELECT to_regprocedure('public.fix_portfolio_management_trailing_for_current_tenant()') IS NOT NULL AS ok`,
      );
      expect(after[0]?.ok).toBe(false);
      await loadFixFunctions(db);
    });
  });

  it('matches the 1,000,000 oracle before writing deals', () => {
    const trail = expectedTrailing('1000000');
    expect(trail.annualGross).toBe(350000n);
    expect(trail.annualNet).toBe(133475n);
    expect(trail.monthlyNet).toBe(11123n);
  });

  it('corrects stale paying deals without touching scope, received, deposit, other products/tenants, or non-paying kinds', async () => {
    const correct = expectedTrailing('1000000');
    const staleAnnual = percentGrossAgorot(shekelsToAgorot('1000000'), '0.042', null);
    const staleMonthly = roundDiv(staleAnnual, 12n);
    const staleNetNoSplit = trailingPocketAgorot(staleAnnual, parseDecimal('0.18'), parseDecimal('0.10'), null);
    const staleMonthlyNetNoSplit = trailingPocketAgorot(staleMonthly, parseDecimal('0.18'), parseDecimal('0.10'), null);
    const rightGrossNoSplitNet = trailingPocketAgorot(correct.annualGross, parseDecimal('0.18'), parseDecimal('0.10'), null);
    const rightGrossNoSplitMonthlyNet = trailingPocketAgorot(correct.monthlyGross, parseDecimal('0.18'), parseDecimal('0.10'), null);

    await insertPortfolioDeal({
      id: stale42Id,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: '3500.00',
      expectedMonthlyNet: (Number(staleMonthlyNetNoSplit) / 100).toFixed(2),
      expectedAnnualGross: '42000.00',
      expectedAnnualNet: (Number(staleNetNoSplit) / 100).toFixed(2),
      lineGrossAgorot: staleAnnual,
      lineNetAgorot: staleNetNoSplit,
      receivedAgorot: '50000',
      snapshot: staleSnapshot({
        amountShekels: '1000000',
        versionId,
        productId: portfolioId,
        annualGrossAgorot: staleAnnual,
        annualNetAgorot: staleNetNoSplit,
        monthlyGrossAgorot: staleMonthly,
        monthlyNetAgorot: staleMonthlyNetNoSplit,
        partnerSplit: false,
        rateLabel: '4.20%',
      }),
    });

    await insertPortfolioDeal({
      id: rightGrossNoSplitId,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: '291.67',
      expectedMonthlyNet: (Number(rightGrossNoSplitMonthlyNet) / 100).toFixed(2),
      expectedAnnualGross: '3500.00',
      expectedAnnualNet: (Number(rightGrossNoSplitNet) / 100).toFixed(2),
      lineGrossAgorot: correct.annualGross,
      lineNetAgorot: rightGrossNoSplitNet,
      snapshot: staleSnapshot({
        amountShekels: '1000000',
        versionId,
        productId: portfolioId,
        annualGrossAgorot: correct.annualGross,
        annualNetAgorot: rightGrossNoSplitNet,
        monthlyGrossAgorot: correct.monthlyGross,
        monthlyNetAgorot: rightGrossNoSplitMonthlyNet,
        partnerSplit: false,
        rateLabel: '0.35%',
      }),
    });

    await insertPortfolioDeal({
      id: lineOnlyId,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: '3500.00',
      expectedMonthlyNet: '2669.49',
      expectedAnnualGross: '42000.00',
      expectedAnnualNet: '32033.90',
      lineGrossAgorot: correct.annualGross,
      lineNetAgorot: correct.annualNet,
      snapshot: staleSnapshot({
        amountShekels: '1000000',
        versionId,
        productId: portfolioId,
        annualGrossAgorot: staleAnnual,
        annualNetAgorot: staleNetNoSplit,
        monthlyGrossAgorot: staleMonthly,
        monthlyNetAgorot: staleMonthlyNetNoSplit,
        partnerSplit: false,
        rateLabel: '4.20%',
      }),
    });

    await insertPortfolioDeal({
      id: alreadyCorrectId,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: '291.67',
      expectedMonthlyNet: '111.23',
      expectedAnnualGross: '3500.00',
      expectedAnnualNet: '1334.75',
      lineGrossAgorot: correct.annualGross,
      lineNetAgorot: correct.annualNet,
      snapshot: (() => {
        const snap = staleSnapshot({
          amountShekels: '1000000',
          versionId,
          productId: portfolioId,
          annualGrossAgorot: correct.annualGross,
          annualNetAgorot: correct.annualNet,
          monthlyGrossAgorot: correct.monthlyGross,
          monthlyNetAgorot: correct.monthlyNet,
          partnerSplit: true,
          rateLabel: '0.35%',
        });
        snap.explanations.trailingAnnual =
          'מהסכום 3,500 ₪ הורדנו 10% הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (50%), ואז מע״מ 18% ← 1,334.75 ₪ נטו. לפי ההסכם שבתוקף מ-01/01/2020.';
        snap.explanations.trailingNet =
          'מהברוטו 291.67 ₪ הורדנו 10% הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (50%), ואז מע״מ 18% ← 111.23 ₪ נטו.';
        snap.explanations.trailingMonthly =
          'הסכום השנתי 3,500 ₪ חלקי 12 ← 291.67 ₪ ברוטו, לפני הוצאות מטה ומע״מ.';
        return snap;
      })(),
    });

    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO deals (
           id, tenant_id, client_id, manufacturer_id, product_type, product_id, deal_date, absorbed_on,
           expected_amount, actual_amount,
           expected_gross_scope, expected_net_scope,
           expected_gross_monthly_ongoing, expected_net_monthly_ongoing,
           expected_annual_pace_gross, expected_annual_pace_net,
           recognized_gross_scope, recognized_net_scope,
           recognized_gross_monthly_ongoing, recognized_net_monthly_ongoing,
           recognized_annual_pace_gross, recognized_annual_pace_net,
           enters_aum, deal_status, reconciliation_status, agreement_version_id, calculation_snapshot
         ) VALUES (
           $1, $2, $3, $4, 'SAVINGS', $5, '2026-12-01', '2026-12-01',
           100000, 100000,
           900.00, 343.22,
           33.33, 25.42,
           400.00, 305.08,
           900.00, 343.22,
           33.33, 25.42,
           400.00, 305.08,
           true, 'ABSORBED', 'MATCHED', $6,
           $7::jsonb
         )`,
        [
          savingsDealId,
          tenantId,
          clientId,
          makerId,
          savingsId,
          versionId,
          JSON.stringify({
            deposit: { type: 'one_time', oneTimeAgorot: '10000000', monthlyAgorot: null },
            amounts: {
              trailingAnnualGrossAgorot: '40000',
              trailingAnnualNetAgorot: '30508',
              trailingMonthlyGrossAgorot: '3333',
              trailingMonthlyNetAgorot: '2542',
              trailingPartnerSplit: false,
            },
            explanations: { trailingNet: 'savings trailing' },
            lines: [{ text: '0.40%' }],
          }),
        ],
      );
    });

    const otherCorrect = expectedTrailing('500000');
    await insertPortfolioDeal({
      id: otherTenantDealId,
      tenant: otherTenantId,
      client: otherClientId,
      maker: otherMakerId,
      product: otherPortfolioId,
      version: otherVersionId,
      amount: '500000',
      expectedMonthlyGross: (Number(otherCorrect.monthlyGross) / 100).toFixed(2),
      expectedMonthlyNet: (Number(otherCorrect.monthlyNet) / 100).toFixed(2),
      expectedAnnualGross: (Number(otherCorrect.annualGross) / 100).toFixed(2),
      expectedAnnualNet: (Number(otherCorrect.annualNet) / 100).toFixed(2),
      lineGrossAgorot: otherCorrect.annualGross,
      lineNetAgorot: otherCorrect.annualNet,
      snapshot: (() => {
        const snap = staleSnapshot({
          amountShekels: '500000',
          versionId: otherVersionId,
          productId: otherPortfolioId,
          annualGrossAgorot: otherCorrect.annualGross,
          annualNetAgorot: otherCorrect.annualNet,
          monthlyGrossAgorot: otherCorrect.monthlyGross,
          monthlyNetAgorot: otherCorrect.monthlyNet,
          partnerSplit: true,
          rateLabel: '0.35%',
        });
        snap.explanations.trailingAnnual =
          `מהסכום ${formatAgorotWords(otherCorrect.annualGross)} הורדנו 10% הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (50%), ואז מע״מ 18% ← ${formatAgorotWords(otherCorrect.annualNet)} נטו. לפי ההסכם שבתוקף מ-01/01/2020.`;
        snap.explanations.trailingNet =
          `מהברוטו ${formatAgorotWords(otherCorrect.monthlyGross)} הורדנו 10% הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (50%), ואז מע״מ 18% ← ${formatAgorotWords(otherCorrect.monthlyNet)} נטו.`;
        snap.explanations.trailingMonthly =
          `הסכום השנתי ${formatAgorotWords(otherCorrect.annualGross)} חלקי 12 ← ${formatAgorotWords(otherCorrect.monthlyGross)} ברוטו, לפני הוצאות מטה ומע״מ.`;
        return snap;
      })(),
    });

    const before = await readTrailing(tenantId, [
      stale42Id,
      rightGrossNoSplitId,
      lineOnlyId,
      alreadyCorrectId,
      savingsDealId,
    ]);

    expect(await runFix(tenantId)).toBe(3);
    expect(await runFix(tenantId)).toBe(0);

    const after = await readTrailing(tenantId, [
      stale42Id,
      rightGrossNoSplitId,
      lineOnlyId,
      alreadyCorrectId,
      savingsDealId,
    ]);
    const byId = Object.fromEntries(after.map((row) => [row.id, row]));
    for (const id of [stale42Id, rightGrossNoSplitId, lineOnlyId]) {
      const row = byId[id];
      expect(row?.expected_annual).toBe('3500.00');
      expect(row?.expected_annual_net).toBe('1334.75');
      expect(row?.expected_net_monthly).toBe('111.23');
      expect(row?.expected_monthly).toBe('291.67');
      expect(row?.recognized_net_monthly).toBe('111.23');
      expect(row?.recognized_annual).toBe('3500.00');
      expect(row?.trail_gross).toBe(correct.annualGross.toString());
      expect(row?.trail_net).toBe(correct.annualNet.toString());
      expect(row?.partner).toBe(true);
      expect(row?.line_amount).toBe(correct.annualGross.toString());
      expect(row?.line_net).toBe(correct.annualNet.toString());
      expect(row?.explanation_net).toContain('ירד חלק השותף');
      expect(row?.explanation_net).toContain('111.23');
      const lines = row?.lines as Array<{ text: string }>;
      expect(lines.some((line) => line.text === '0.35%')).toBe(true);
      expect(lines.some((line) => line.text === labels.generalRate)).toBe(true);
      expect(lines.some((line) => line.text.includes('אחרי חלק שותף'))).toBe(true);
    }

    expect(byId[alreadyCorrectId]?.expected_annual).toBe('3500.00');
    expect(byId[savingsDealId]?.expected_annual).toBe('400.00');
    expect(byId[savingsDealId]?.trail_gross).toBe('40000');

    for (const row of before) {
      const next = byId[row.id];
      expect(next?.scope_net).toBe(row.scope_net);
      expect(next?.received).toBe(row.received);
      expect(next?.deposit).toEqual(row.deposit);
      expect(next?.status).toBe(row.status);
      expect(next?.recon).toBe(row.recon);
      expect(next?.note).toBe(row.note);
      expect(next?.version).toBe(row.version);
    }

    const otherAfter = await readTrailing(otherTenantId, [otherTenantDealId]);
    expect(otherAfter[0]?.expected_annual).toBe((Number(otherCorrect.annualGross) / 100).toFixed(2));
    expect(otherAfter[0]?.expected_net_monthly).toBe((Number(otherCorrect.monthlyNet) / 100).toFixed(2));

    const trailingSum = await withOwnerTenantTransaction(tenantId, async (db) =>
      queryRows<{ total: string }>(
        db,
        `SELECT COALESCE(SUM(recognized_net_monthly_ongoing), 0)::text AS total
         FROM deals
         WHERE tenant_id = $1
           AND deal_status = 'ABSORBED'
           AND absorbed_on >= '2026-12-01'
           AND absorbed_on < '2027-01-01'`,
        [tenantId],
      ),
    );
    const { year, month } = jerusalemYearMonth();
    expect(year).toBe(2026);
    expect(month).toBe(12);
    const board = await dashboard(tenantId, year, month, 'month');
    const newTrailing = board.board.kpis.find((kpi) => kpi.id === 'newDealsTrailing');
    expect(newTrailing?.value).toBeCloseTo(Number(trailingSum[0]?.total ?? NaN), 2);
    expect(newTrailing?.value).toBeCloseTo(111.23 * 4 + 25.42, 2);
  });

  it('matches app pricing for general, company, and institution-type rates after fixing a stale copy', async () => {
    async function parityCase(label: string, setup: () => Promise<void>, amount: string) {
      await setup();
      const created = await createDeal(tenantId, {
        clientId,
        productId: portfolioId,
        manufacturerId: makerId,
        dealDate: '2026-12-10',
        depositType: 'one_time',
        oneTimeAmount: amount,
        aumAmount: amount,
        dealKindId: standardKindId,
      });
      const golden = (await readTrailing(tenantId, [created.id]))[0];
      if (!golden) throw new Error(`missing golden ${label}`);
      expect(Number(golden.trail_gross)).toBeGreaterThan(0);
      expect(golden.line_amount).toBe(golden.trail_gross);

      const staleAnnual = percentGrossAgorot(shekelsToAgorot(amount), '0.042', null);
      const staleMonthly = roundDiv(staleAnnual, 12n);
      const staleNet = trailingPocketAgorot(staleAnnual, parseDecimal('0.18'), parseDecimal('0.10'), null);
      const staleMonthlyNet = trailingPocketAgorot(staleMonthly, parseDecimal('0.18'), parseDecimal('0.10'), null);
      await withOwnerTenantTransaction(tenantId, async (db) => {
        const current = await queryRows<{ snap: unknown; rule: unknown }>(
          db,
          `SELECT calculation_snapshot AS snap, rule_snapshot AS rule FROM deals WHERE id = $1`,
          [created.id],
        );
        const snap = current[0]?.snap as Record<string, unknown>;
        const rule = current[0]?.rule as Record<string, unknown> | null;
        const originalLines = Array.isArray(snap.lines) ? (snap.lines as Array<{ text: string }>) : [];
        const trailIdx = originalLines.findIndex((line) => line.text === 'שכר בסיס (נפרעים)');
        const prefix = trailIdx >= 0 ? originalLines.slice(0, trailIdx) : originalLines;
        const suffixStart =
          trailIdx >= 0
            ? originalLines.findIndex(
                (line, index) =>
                  index > trailIdx &&
                  line.text !== 'שכר בסיס (נפרעים)' &&
                  !line.text.startsWith('גרסת הסכם מתאריך') &&
                  line.text !== labels.companyRate &&
                  line.text !== labels.typeRate &&
                  line.text !== labels.generalRate &&
                  line.text !== labels.pendingConfirmation &&
                  !/^\d+(\.\d+)?%$/.test(line.text) &&
                  !line.text.startsWith(labels.unusedTypeRate) &&
                  !line.text.startsWith(labels.capApplied) &&
                  !line.text.startsWith(labels.annualTrailing) &&
                  !line.text.startsWith(labels.monthlyTrailing) &&
                  !line.text.startsWith(labels.afterHq) &&
                  !line.text.startsWith(labels.afterSplit) &&
                  !line.text.startsWith(labels.vatExtracted) &&
                  !line.text.startsWith(labels.agentNet),
              )
            : -1;
        const suffix = suffixStart >= 0 ? originalLines.slice(suffixStart) : [];
        const amounts = {
          ...((snap.amounts as Record<string, unknown>) ?? {}),
          trailingAnnualGrossAgorot: staleAnnual.toString(),
          trailingAnnualNetAgorot: staleNet.toString(),
          trailingMonthlyGrossAgorot: staleMonthly.toString(),
          trailingMonthlyNetAgorot: staleMonthlyNet.toString(),
          trailingPartnerSplit: false,
        };
        const explanations = {
          ...((snap.explanations as Record<string, unknown>) ?? {}),
          trailingAnnual: 'stale annual',
          trailingMonthly: 'stale monthly',
          trailingNet: 'stale net without partner',
        };
        const lines = [
          ...prefix,
          { text: 'שכר בסיס (נפרעים)' },
          { text: 'גרסת הסכם מתאריך 01/01/2020' },
          { text: labels.generalRate },
          { text: '4.20%' },
          { text: `שכר בסיס (נפרעים) לשנה: ${(Number(staleAnnual) / 100).toFixed(2)} ₪` },
          ...suffix,
        ];
        const staleSnap = { ...snap, amounts, explanations, lines };
        const staleRule =
          rule == null
            ? null
            : {
                ...rule,
                amounts: { ...((rule.amounts as Record<string, unknown>) ?? {}), ...amounts },
                explanations: { ...((rule.explanations as Record<string, unknown>) ?? {}), ...explanations },
                lines,
              };
        await db.query(
          `UPDATE deals SET
             expected_gross_monthly_ongoing = $2,
             expected_net_monthly_ongoing = $3,
             expected_annual_pace_gross = $4,
             expected_annual_pace_net = $5,
             calculation_snapshot = $6::jsonb,
             rule_snapshot = COALESCE($7::jsonb, rule_snapshot)
           WHERE id = $1`,
          [
            created.id,
            (Number(staleMonthly) / 100).toFixed(2),
            (Number(staleMonthlyNet) / 100).toFixed(2),
            (Number(staleAnnual) / 100).toFixed(2),
            (Number(staleNet) / 100).toFixed(2),
            JSON.stringify(staleSnap),
            staleRule == null ? null : JSON.stringify(staleRule),
          ],
        );
        await db.query(
          `UPDATE commission_lines SET amount_agorot = $2, net_agorot = $3
           WHERE deal_id = $1 AND kind = 'trailing'`,
          [created.id, staleAnnual.toString(), staleNet.toString()],
        );
      });

      expect(await runFix(tenantId)).toBeGreaterThanOrEqual(1);
      const fixed = (await readTrailing(tenantId, [created.id]))[0];
      if (!fixed) throw new Error(`missing fixed ${label}`);
      expect(fixed.expected_annual, label).toBe(golden.expected_annual);
      expect(fixed.expected_annual_net, label).toBe(golden.expected_annual_net);
      expect(fixed.expected_monthly, label).toBe(golden.expected_monthly);
      expect(fixed.expected_net_monthly, label).toBe(golden.expected_net_monthly);
      expect(fixed.trail_gross, label).toBe(golden.trail_gross);
      expect(fixed.trail_net, label).toBe(golden.trail_net);
      expect(fixed.trail_monthly, label).toBe(golden.trail_monthly);
      expect(fixed.trail_monthly_net, label).toBe(golden.trail_monthly_net);
      expect(fixed.partner, label).toBe(golden.partner);
      expect(fixed.explanation_annual, label).toBe(golden.explanation_annual);
      expect(fixed.explanation_monthly, label).toBe(golden.explanation_monthly);
      expect(fixed.explanation_net, label).toBe(golden.explanation_net);
      expect(fixed.line_amount, label).toBe(golden.line_amount);
      expect(fixed.line_net, label).toBe(golden.line_net);
      expect(fixed.lines, label).toEqual(golden.lines);
    }

    await parityCase(
      'general',
      async () => {
        await withOwnerTenantTransaction(tenantId, async (db) => {
          await db.query(
            `DELETE FROM rate_rules
             WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'
               AND (institution_id IS NOT NULL OR institution_type_id IS NOT NULL)`,
            [tenantId, portfolioId],
          );
          await db.query(
            `UPDATE rate_rules
             SET rate_value = 0.0035, trailing_partner_split = true
             WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'
               AND institution_id IS NULL AND institution_type_id IS NULL`,
            [tenantId, portfolioId],
          );
        });
      },
      '1000000',
    );

    await parityCase(
      'company',
      async () => {
        if (!houseTypeId) throw new Error('house type missing');
        await withOwnerTenantTransaction(tenantId, async (db) => {
          await db.query(
            `DELETE FROM rate_rules
             WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'
               AND (institution_id IS NOT NULL OR institution_type_id IS NOT NULL)`,
            [tenantId, portfolioId],
          );
          await db.query(
            `INSERT INTO rate_rules (
               tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value,
               institution_type_id, trailing_partner_split, active, payment_frequency, calculation_base
             ) VALUES ($1, $2, $3, 'trailing', 'percent', 0.0025, $4::uuid, true, true, 'monthly', 'aum')`,
            [tenantId, versionId, portfolioId, houseTypeId],
          );
          await db.query(
            `INSERT INTO rate_rules (
               tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value,
               institution_id, trailing_partner_split, active, payment_frequency, calculation_base
             ) VALUES ($1, $2, $3, 'trailing', 'percent', 0.0040, $4, true, true, 'monthly', 'aum')`,
            [tenantId, versionId, portfolioId, makerId],
          );
        });
      },
      '800000',
    );

    await parityCase(
      'type',
      async () => {
        if (!houseTypeId) throw new Error('house type missing');
        await withOwnerTenantTransaction(tenantId, async (db) => {
          await db.query(
            `DELETE FROM rate_rules
             WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'
               AND (institution_id IS NOT NULL OR institution_type_id IS NOT NULL)`,
            [tenantId, portfolioId],
          );
          await db.query(
            `INSERT INTO rate_rules (
               tenant_id, agreement_version_id, product_id, kind, rate_type, rate_value,
               institution_type_id, trailing_partner_split, active, payment_frequency, calculation_base
             ) VALUES ($1, $2, $3, 'trailing', 'percent', 0.0030, $4::uuid, true, true, 'monthly', 'aum')`,
            [tenantId, versionId, portfolioId, houseTypeId],
          );
        });
      },
      '600000',
    );
  });

  it('leaves appointment and four-seasons non-paying portfolio deals untouched, including wrongly positive stores', async () => {
    const zeroSnap = staleSnapshot({
      amountShekels: '1000000',
      versionId,
      productId: portfolioId,
      annualGrossAgorot: 0n,
      annualNetAgorot: 0n,
      monthlyGrossAgorot: 0n,
      monthlyNetAgorot: 0n,
      partnerSplit: false,
      rateLabel: '0%',
    });
    zeroSnap.amounts.trailingAnnualGrossAgorot = '0';
    zeroSnap.amounts.trailingAnnualNetAgorot = '0';
    zeroSnap.amounts.trailingMonthlyGrossAgorot = '0';
    zeroSnap.amounts.trailingMonthlyNetAgorot = '0';
    zeroSnap.amounts.trailingPartnerSplit = false;
    zeroSnap.explanations.trailingAnnual = 'אין נפרעים';
    zeroSnap.explanations.trailingMonthly = 'אין נפרעים';
    zeroSnap.explanations.trailingNet = 'אין נפרעים';
    zeroSnap.lines = [{ text: 'מינוי סוכן בבית השקעות: אין שכר בסיס (נפרעים).' }];

    const appointmentHouseZero = randomUUID();
    const appointmentInsurerZero = randomUUID();
    const fourTransferHouse = randomUUID();
    const fourAppointmentHouseZero = randomUUID();
    const appointmentHouseWrong = randomUUID();
    const appointmentInsurerWrong = randomUUID();

    await insertPortfolioDeal({
      id: appointmentHouseZero,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: '0.00',
      expectedMonthlyNet: '0.00',
      expectedAnnualGross: '0.00',
      expectedAnnualNet: '0.00',
      lineGrossAgorot: 0n,
      lineNetAgorot: 0n,
      dealKindId: appointmentKindId,
      includeTrailingLine: false,
      snapshot: zeroSnap,
    });
    await insertPortfolioDeal({
      id: appointmentInsurerZero,
      tenant: tenantId,
      client: clientId,
      maker: insurerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: '0.00',
      expectedMonthlyNet: '0.00',
      expectedAnnualGross: '0.00',
      expectedAnnualNet: '0.00',
      lineGrossAgorot: 0n,
      lineNetAgorot: 0n,
      dealKindId: appointmentKindId,
      includeTrailingLine: false,
      snapshot: zeroSnap,
    });
    await insertPortfolioDeal({
      id: fourAppointmentHouseZero,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: '0.00',
      expectedMonthlyNet: '0.00',
      expectedAnnualGross: '0.00',
      expectedAnnualNet: '0.00',
      lineGrossAgorot: 0n,
      lineNetAgorot: 0n,
      dealKindId: fourSeasonsKindId,
      inheritanceOrigin: INHERITANCE_APPOINTMENT,
      includeTrailingLine: false,
      snapshot: zeroSnap,
    });

    const staleAnnual = percentGrossAgorot(shekelsToAgorot('1000000'), '0.042', null);
    const staleMonthly = roundDiv(staleAnnual, 12n);
    const staleNet = trailingPocketAgorot(staleAnnual, parseDecimal('0.18'), parseDecimal('0.10'), null);
    const staleMonthlyNet = trailingPocketAgorot(staleMonthly, parseDecimal('0.18'), parseDecimal('0.10'), null);
    const wrongSnap = staleSnapshot({
      amountShekels: '1000000',
      versionId,
      productId: portfolioId,
      annualGrossAgorot: staleAnnual,
      annualNetAgorot: staleNet,
      monthlyGrossAgorot: staleMonthly,
      monthlyNetAgorot: staleMonthlyNet,
      partnerSplit: false,
      rateLabel: '4.20%',
    });
    for (const id of [appointmentHouseWrong, appointmentInsurerWrong]) {
      await insertPortfolioDeal({
        id,
        tenant: tenantId,
        client: clientId,
        maker: id === appointmentInsurerWrong ? insurerId : makerId,
        product: portfolioId,
        version: versionId,
        amount: '1000000',
        expectedMonthlyGross: (Number(staleMonthly) / 100).toFixed(2),
        expectedMonthlyNet: (Number(staleMonthlyNet) / 100).toFixed(2),
        expectedAnnualGross: (Number(staleAnnual) / 100).toFixed(2),
        expectedAnnualNet: (Number(staleNet) / 100).toFixed(2),
        lineGrossAgorot: staleAnnual,
        lineNetAgorot: staleNet,
        dealKindId: appointmentKindId,
        snapshot: wrongSnap,
      });
    }

    // Four seasons + ירושה ניוד pays trailing — seed a stale paying deal that must be fixed.
    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(
        `DELETE FROM rate_rules
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'
           AND (institution_id IS NOT NULL OR institution_type_id IS NOT NULL)`,
        [tenantId, portfolioId],
      );
      await db.query(
        `UPDATE rate_rules
         SET rate_value = 0.0035, trailing_partner_split = true
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'`,
        [tenantId, portfolioId],
      );
    });
    await insertPortfolioDeal({
      id: fourTransferHouse,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: (Number(staleMonthly) / 100).toFixed(2),
      expectedMonthlyNet: (Number(staleMonthlyNet) / 100).toFixed(2),
      expectedAnnualGross: (Number(staleAnnual) / 100).toFixed(2),
      expectedAnnualNet: (Number(staleNet) / 100).toFixed(2),
      lineGrossAgorot: staleAnnual,
      lineNetAgorot: staleNet,
      dealKindId: fourSeasonsKindId,
      inheritanceOrigin: INHERITANCE_TRANSFER,
      snapshot: wrongSnap,
    });

    const watched = [
      appointmentHouseZero,
      appointmentInsurerZero,
      fourAppointmentHouseZero,
      appointmentHouseWrong,
      appointmentInsurerWrong,
      fourTransferHouse,
    ];
    const before = await readTrailing(tenantId, watched);
    const beforeById = Object.fromEntries(before.map((row) => [row.id, row]));

    const fixed = await runFix(tenantId);
    expect(fixed).toBeGreaterThanOrEqual(1);

    const after = await readTrailing(tenantId, watched);
    const afterById = Object.fromEntries(after.map((row) => [row.id, row]));

    for (const id of [
      appointmentHouseZero,
      appointmentInsurerZero,
      fourAppointmentHouseZero,
      appointmentHouseWrong,
      appointmentInsurerWrong,
    ]) {
      expect(afterById[id]?.snap).toEqual(beforeById[id]?.snap);
      expect(afterById[id]?.expected_annual).toBe(beforeById[id]?.expected_annual);
      expect(afterById[id]?.expected_net_monthly).toBe(beforeById[id]?.expected_net_monthly);
      expect(afterById[id]?.line_amount).toBe(beforeById[id]?.line_amount);
      expect(afterById[id]?.line_net).toBe(beforeById[id]?.line_net);
    }

    // Correct zeros never gain a trailing commission line.
    for (const id of [appointmentHouseZero, appointmentInsurerZero, fourAppointmentHouseZero]) {
      expect(afterById[id]?.line_amount).toBeNull();
      expect(afterById[id]?.trail_gross).toBe('0');
    }

    expect(afterById[fourTransferHouse]?.expected_annual).toBe('3500.00');
    expect(afterById[fourTransferHouse]?.expected_net_monthly).toBe('111.23');
    expect(afterById[fourTransferHouse]?.line_amount).toBe('350000');
    expect(afterById[fourTransferHouse]?.partner).toBe(true);
  });

  it('keeps null recognized on pending deals and updates recognized on churned deals', async () => {
    const staleAnnual = percentGrossAgorot(shekelsToAgorot('1000000'), '0.042', null);
    const staleMonthly = roundDiv(staleAnnual, 12n);
    const staleNet = trailingPocketAgorot(staleAnnual, parseDecimal('0.18'), parseDecimal('0.10'), null);
    const staleMonthlyNet = trailingPocketAgorot(staleMonthly, parseDecimal('0.18'), parseDecimal('0.10'), null);
    const pendingId = randomUUID();
    const churnedId = randomUUID();
    const snap = staleSnapshot({
      amountShekels: '1000000',
      versionId,
      productId: portfolioId,
      annualGrossAgorot: staleAnnual,
      annualNetAgorot: staleNet,
      monthlyGrossAgorot: staleMonthly,
      monthlyNetAgorot: staleMonthlyNet,
      partnerSplit: false,
      rateLabel: '4.20%',
    });

    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(
        `UPDATE rate_rules
         SET rate_value = 0.0035, trailing_partner_split = true
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'
           AND institution_id IS NULL AND institution_type_id IS NULL`,
        [tenantId, portfolioId],
      );
      await db.query(
        `DELETE FROM rate_rules
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'
           AND (institution_id IS NOT NULL OR institution_type_id IS NOT NULL)`,
        [tenantId, portfolioId],
      );
    });

    await insertPortfolioDeal({
      id: pendingId,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: (Number(staleMonthly) / 100).toFixed(2),
      expectedMonthlyNet: (Number(staleMonthlyNet) / 100).toFixed(2),
      expectedAnnualGross: (Number(staleAnnual) / 100).toFixed(2),
      expectedAnnualNet: (Number(staleNet) / 100).toFixed(2),
      lineGrossAgorot: staleAnnual,
      lineNetAgorot: staleNet,
      dealStatus: 'SUBMITTED',
      recognizedMonthlyGross: null,
      recognizedMonthlyNet: null,
      recognizedAnnualGross: null,
      recognizedAnnualNet: null,
      snapshot: snap,
    });
    await insertPortfolioDeal({
      id: churnedId,
      tenant: tenantId,
      client: clientId,
      maker: makerId,
      product: portfolioId,
      version: versionId,
      amount: '1000000',
      expectedMonthlyGross: (Number(staleMonthly) / 100).toFixed(2),
      expectedMonthlyNet: (Number(staleMonthlyNet) / 100).toFixed(2),
      expectedAnnualGross: (Number(staleAnnual) / 100).toFixed(2),
      expectedAnnualNet: (Number(staleNet) / 100).toFixed(2),
      lineGrossAgorot: staleAnnual,
      lineNetAgorot: staleNet,
      dealStatus: 'CHURNED',
      snapshot: snap,
    });

    expect(await runFix(tenantId)).toBeGreaterThanOrEqual(2);
    const rows = await readTrailing(tenantId, [pendingId, churnedId]);
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));

    expect(byId[pendingId]?.status).toBe('SUBMITTED');
    expect(byId[pendingId]?.expected_annual).toBe('3500.00');
    expect(byId[pendingId]?.expected_net_monthly).toBe('111.23');
    expect(byId[pendingId]?.recognized_annual).toBeNull();
    expect(byId[pendingId]?.recognized_net_monthly).toBeNull();
    expect(byId[pendingId]?.recognized_monthly).toBeNull();
    expect(byId[pendingId]?.recognized_annual_net).toBeNull();

    expect(byId[churnedId]?.status).toBe('CHURNED');
    expect(byId[churnedId]?.expected_annual).toBe('3500.00');
    expect(byId[churnedId]?.recognized_annual).toBe('3500.00');
    expect(byId[churnedId]?.recognized_net_monthly).toBe('111.23');
  });

  it('documents that absorbed-deal edit reprices without the deposit input', async () => {
    const created = await createDeal(tenantId, {
      clientId,
      productId: portfolioId,
      manufacturerId: makerId,
      dealDate: '2026-11-15',
      depositType: 'one_time',
      oneTimeAmount: '250000',
      aumAmount: '250000',
      dealKindId: standardKindId,
    });
    expect(created.calculationSnapshot?.deposit?.oneTimeAgorot).toBe(shekelsToAgorot('250000').toString());

    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(
        `UPDATE deals
         SET deal_status = 'ABSORBED',
             absorbed_on = '2026-11-15',
             actual_amount = expected_amount,
             recognized_gross_scope = expected_gross_scope,
             recognized_net_scope = expected_net_scope,
             recognized_gross_monthly_ongoing = expected_gross_monthly_ongoing,
             recognized_net_monthly_ongoing = expected_net_monthly_ongoing,
             recognized_annual_pace_gross = expected_annual_pace_gross,
             recognized_annual_pace_net = expected_annual_pace_net,
             reconciliation_status = 'PENDING_REVIEW'
         WHERE id = $1`,
        [created.id],
      );
    });

    const edited = await updateDeal(tenantId, created.id, { actualAmount: '250000' });
    expect(edited.calculationSnapshot?.deposit == null || edited.calculationSnapshot.deposit.oneTimeAgorot == null).toBe(
      true,
    );
  });
});
