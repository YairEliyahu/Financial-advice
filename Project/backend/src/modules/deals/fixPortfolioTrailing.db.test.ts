import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { closePool } from '../../db/pool.js';
import { closeOwnerPool, queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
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

function expectedTrailing(amountShekels: string) {
  const base = shekelsToAgorot(amountShekels);
  const annualGross = percentGrossAgorot(base, '0.0035', null);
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
      { text: 'נבחר תעריף כללי למוצר' },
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

describe.skipIf(!databaseUrl)('fix portfolio management trailing migration', () => {
  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const clientId = randomUUID();
  const otherClientId = randomUUID();
  let makerId = '';
  let portfolioId = '';
  let savingsId = '';
  let versionId = '';
  let otherMakerId = '';
  let otherPortfolioId = '';
  let otherVersionId = '';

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
    const ready = await withOwnerTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ ok: boolean }>(
        db,
        `SELECT to_regprocedure('public.fix_portfolio_management_trailing_for_current_tenant()') IS NOT NULL AS ok`,
      );
      return rows[0]?.ok === true;
    });
    if (!ready) {
      const migrationPath = path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../db/migrations/040_fix_portfolio_trailing.sql',
      );
      const migrationSql = await readFile(migrationPath, 'utf8');
      await withOwnerTenantTransaction(tenantId, async (db) => {
        await db.query(migrationSql);
      });
    }

    await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'תיקון נפרעים')`, [tenantId]);
      versionId = randomUUID();
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [versionId, tenantId],
      );
      makerId = randomUUID();
      await db.query(
        `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, 'מור', 'INVESTMENT_HOUSE')`,
        [makerId, tenantId],
      );
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const ids = await queryRows<{ portfolio_id: string; savings_id: string }>(
        db,
        `SELECT portfolio.id AS portfolio_id, savings.id AS savings_id
         FROM products portfolio
         JOIN products savings ON savings.tenant_id = portfolio.tenant_id AND savings.name_he = 'חיסכון'
         WHERE portfolio.tenant_id = $1 AND portfolio.name_he = 'ניהול תיקים'`,
        [tenantId],
      );
      portfolioId = ids[0]?.portfolio_id ?? '';
      savingsId = ids[0]?.savings_id ?? '';
      if (!portfolioId || !savingsId) throw new Error('CATALOG');
      await db.query(
        `UPDATE rate_rules
         SET trailing_partner_split = true, rate_value = 0.0035
         WHERE tenant_id = $1 AND product_id = $2 AND kind = 'trailing'`,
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
  }) {
    await withOwnerTenantTransaction(input.tenant, async (db) => {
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
           enters_aum, deal_status, reconciliation_status,
           agreement_version_id, calculation_snapshot, rule_snapshot, received_agorot
         ) VALUES (
           $1, $2, $3, $4, 'PORTFOLIO_MANAGEMENT', $5, '2026-12-01', '2026-12-01',
           $6, $6,
           3000.00, 1144.07,
           $7, $8,
           $9, $10,
           3000.00, 1144.07,
           $7, $8,
           $9, $10,
           true, 'ABSORBED', 'PENDING_REVIEW',
           $11, $12::jsonb, $12::jsonb, $13
         )`,
        [
          input.id,
          input.tenant,
          input.client,
          input.maker,
          input.product,
          input.amount,
          input.expectedMonthlyGross,
          input.expectedMonthlyNet,
          input.expectedAnnualGross,
          input.expectedAnnualNet,
          input.version,
          JSON.stringify(input.snapshot),
          input.receivedAgorot ?? '0',
        ],
      );
      await db.query(
        `INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
         VALUES
           ($1, $2, 'scope', 300000, 114407),
           ($1, $2, 'trailing', $3, $4)`,
        [input.tenant, input.id, input.lineGrossAgorot.toString(), input.lineNetAgorot.toString()],
      );
    });
  }

  it('matches the 1,000,000 oracle before writing deals', () => {
    const trail = expectedTrailing('1000000');
    expect(trail.annualGross).toBe(350000n);
    expect(trail.annualNet).toBe(133475n);
    expect(trail.monthlyNet).toBe(11123n);
  });

  it('corrects stale 4.2%, missing partner split, and line-only states without touching scope, received, deposit, or other products/tenants', async () => {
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

    const before = await withOwnerTenantTransaction(tenantId, async (db) =>
      queryRows<{
        id: string;
        scope_net: string;
        received: string;
        deposit: unknown;
        status: string;
        recon: string;
        note: string | null;
        version: string;
      }>(
        db,
        `SELECT id::text,
                recognized_net_scope::text AS scope_net,
                received_agorot::text AS received,
                calculation_snapshot->'deposit' AS deposit,
                deal_status AS status,
                reconciliation_status AS recon,
                note,
                agreement_version_id::text AS version
         FROM deals
         WHERE id = ANY($1::uuid[])`,
        [[stale42Id, rightGrossNoSplitId, lineOnlyId, alreadyCorrectId, savingsDealId]],
      ),
    );

    const first = await withOwnerTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ fixed: number }>(
        db,
        `SELECT fix_portfolio_management_trailing_for_current_tenant() AS fixed`,
      );
      return rows[0]?.fixed ?? -1;
    });
    expect(first).toBe(3);

    const second = await withOwnerTenantTransaction(tenantId, async (db) => {
      const rows = await queryRows<{ fixed: number }>(
        db,
        `SELECT fix_portfolio_management_trailing_for_current_tenant() AS fixed`,
      );
      return rows[0]?.fixed ?? -1;
    });
    expect(second).toBe(0);

    const after = await withOwnerTenantTransaction(tenantId, async (db) =>
      queryRows<{
        id: string;
        expected_monthly: string;
        expected_net_monthly: string;
        expected_annual: string;
        expected_annual_net: string;
        recognized_net_monthly: string;
        recognized_annual: string;
        scope_net: string;
        received: string;
        deposit: unknown;
        status: string;
        recon: string;
        note: string | null;
        version: string;
        trail_gross: string | null;
        trail_net: string | null;
        partner: boolean | null;
        explanation: string | null;
        lines: unknown;
        line_amount: string | null;
        line_net: string | null;
      }>(
        db,
        `SELECT d.id::text,
                d.expected_gross_monthly_ongoing::text AS expected_monthly,
                d.expected_net_monthly_ongoing::text AS expected_net_monthly,
                d.expected_annual_pace_gross::text AS expected_annual,
                d.expected_annual_pace_net::text AS expected_annual_net,
                d.recognized_net_monthly_ongoing::text AS recognized_net_monthly,
                d.recognized_annual_pace_gross::text AS recognized_annual,
                d.recognized_net_scope::text AS scope_net,
                d.received_agorot::text AS received,
                d.calculation_snapshot->'deposit' AS deposit,
                d.deal_status AS status,
                d.reconciliation_status AS recon,
                d.note,
                d.agreement_version_id::text AS version,
                d.calculation_snapshot #>> '{amounts,trailingAnnualGrossAgorot}' AS trail_gross,
                d.calculation_snapshot #>> '{amounts,trailingAnnualNetAgorot}' AS trail_net,
                (d.calculation_snapshot #>> '{amounts,trailingPartnerSplit}')::boolean AS partner,
                d.calculation_snapshot #>> '{explanations,trailingNet}' AS explanation,
                d.calculation_snapshot->'lines' AS lines,
                c.amount_agorot::text AS line_amount,
                c.net_agorot::text AS line_net
         FROM deals d
         LEFT JOIN commission_lines c ON c.deal_id = d.id AND c.kind = 'trailing'
         WHERE d.id = ANY($1::uuid[])
         ORDER BY d.id`,
        [[stale42Id, rightGrossNoSplitId, lineOnlyId, alreadyCorrectId, savingsDealId]],
      ),
    );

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
      expect(row?.explanation).toContain('ירד חלק השותף');
      expect(row?.explanation).toContain('111.23');
      const lines = row?.lines as Array<{ text: string }>;
      expect(lines.some((line) => line.text === '0.35%')).toBe(true);
      expect(lines.some((line) => line.text.includes('אחרי חלק שותף'))).toBe(true);
    }

    const untouchedCorrect = byId[alreadyCorrectId];
    expect(untouchedCorrect?.expected_annual).toBe('3500.00');
    expect(untouchedCorrect?.expected_net_monthly).toBe('111.23');
    expect(untouchedCorrect?.line_net).toBe(correct.annualNet.toString());

    const savings = byId[savingsDealId];
    expect(savings?.expected_annual).toBe('400.00');
    expect(savings?.expected_net_monthly).toBe('25.42');
    expect(savings?.trail_gross).toBe('40000');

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

    const otherAfter = await withOwnerTenantTransaction(otherTenantId, async (db) =>
      queryRows<{ annual: string; net_monthly: string }>(
        db,
        `SELECT expected_annual_pace_gross::text AS annual,
                expected_net_monthly_ongoing::text AS net_monthly
         FROM deals WHERE id = $1`,
        [otherTenantDealId],
      ),
    );
    expect(otherAfter[0]?.annual).toBe((Number(otherCorrect.annualGross) / 100).toFixed(2));
    expect(otherAfter[0]?.net_monthly).toBe((Number(otherCorrect.monthlyNet) / 100).toFixed(2));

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

  it('documents that absorbed-deal edit reprices without the deposit input', async () => {
    const created = await createDeal(tenantId, {
      clientId,
      productId: portfolioId,
      manufacturerId: makerId,
      dealDate: '2026-11-15',
      depositType: 'one_time',
      oneTimeAmount: '250000',
      aumAmount: '250000',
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
