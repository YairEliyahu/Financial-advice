import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { INHERITANCE_APPOINTMENT, INHERITANCE_TRANSFER } from '../../../../shared/appointment.js';
import { labels } from '../../../../shared/labels.js';
import { closePool } from '../../db/pool.js';
import { installTestDatabaseEnv } from '../../db/testDatabase.js';
import { queryRows, withOwnerTenantTransaction, withTenantTransaction } from '../../db/transaction.js';
import { purgeTenant } from '../../test/purgeTenant.js';
import { previewFormProduct } from '../clients/clientFormProducts.js';
import { dashboard } from '../dashboard/dashboard.service.js';
import { jerusalemToday, jerusalemYearMonth } from '../dashboard/dates.js';
import { loadTrailingBook } from '../dashboard/trailingBook.js';
import { createExpectedDeal, executeExpectedDeal, listExpectedDeals } from '../expected/expected.service.js';
import { invoiceFromNetAgorot, loadAnnualForecast } from '../forecast/forecast.js';
import { applyAdvisorRates } from '../settings/advisorRates.js';
import { getTargets } from '../targets/targets.service.js';
import { absorbDeal, createDeal, preview } from './deals.service.js';

installTestDatabaseEnv();

const databaseUrl = process.env.TEST_DATABASE_URL?.trim() ?? '';

describe.skipIf(!databaseUrl)('monthly deposit scope counts once on the dashboard', () => {
  const tenantId = randomUUID();
  const clientId = randomUUID();

  afterAll(async () => {
    if (!databaseUrl) return;
    await purgeTenant(tenantId).catch(() => undefined);
    await closePool();
  });

  it('stores monthly investment commission in recognized net scope only', async () => {
    const catalog = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת היקף חודשי')`, [tenantId]);
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         VALUES ($1, $2, '2020-01-01', 0.18, 0.10, 0.50)`,
        [randomUUID(), tenantId],
      );
      for (const [name, type] of [
        ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
        ['הפניקס', 'INSURANCE'],
        ['הכשרה', 'INSURANCE'],
      ] as const) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), tenantId, name, type],
        );
      }
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      const ids = await queryRows<{
        investment_id: string;
        altshuler_id: string;
        phoenix_id: string;
      }>(
        db,
        `SELECT investment.id AS investment_id,
                altshuler.id AS altshuler_id,
                phoenix.id AS phoenix_id
         FROM products investment
         JOIN manufacturers altshuler ON altshuler.tenant_id = investment.tenant_id AND altshuler.name_he = 'אלטשולר שחם'
         JOIN manufacturers phoenix ON phoenix.tenant_id = investment.tenant_id AND phoenix.name_he = 'הפניקס'
         WHERE investment.tenant_id = $1 AND investment.name_he = 'גמל להשקעה'`,
        [tenantId],
      );
      const row = ids[0];
      if (!row) throw new Error('CATALOG');
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח סינתטי', 'לקוח סינתטי', 'ACTIVE')`,
        [clientId, tenantId],
      );
      return row;
    });

    const both = await createDeal(tenantId, {
      clientId,
      productId: catalog.investment_id,
      manufacturerId: catalog.altshuler_id,
      dealDate: jerusalemToday(),
      depositType: 'both',
      oneTimeAmount: '136000',
      monthlyDeposit: '5000',
      aumAmount: '136000',
    });
    await absorbDeal(tenantId, both.id, {
      depositType: 'both',
      oneTimeAmount: '136000',
      monthlyDeposit: '5000',
    });

    const monthlyOnly = await createDeal(tenantId, {
      clientId,
      productId: catalog.investment_id,
      manufacturerId: catalog.phoenix_id,
      dealDate: jerusalemToday(),
      depositType: 'monthly',
      monthlyDeposit: '5000',
      aumAmount: '0',
    });
    await absorbDeal(tenantId, monthlyOnly.id, {
      depositType: 'monthly',
      monthlyDeposit: '5000',
    });

    const stored = await withTenantTransaction(tenantId, (db) =>
      queryRows<{
        id: string;
        net: string | null;
        trailing: string | null;
        ongoing: string | null;
        lines: string | null;
      }>(
        db,
        `SELECT id::text,
                recognized_net_scope::text AS net,
                recognized_net_monthly_ongoing::text AS trailing,
                calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}' AS ongoing,
                calculation_snapshot #>> '{lines}' AS lines
         FROM deals WHERE tenant_id = $1`,
        [tenantId],
      ),
    );
    const bothRow = stored.find((row) => row.id === both.id);
    const monthlyRow = stored.find((row) => row.id === monthlyOnly.id);
    expect(bothRow?.net).toBe('1507.12');
    expect(Number(bothRow?.trailing)).toBeCloseTo(18.36, 2);
    expect(bothRow?.ongoing).toBeNull();
    expect(monthlyRow?.net).toBe('1144.07');
    expect(Number(monthlyRow?.trailing ?? 0)).toBe(0);
    expect(monthlyRow?.ongoing).toBeNull();
    expect(bothRow?.lines ?? '').toContain('היקף על הפקדה חודשית');
    expect(bothRow?.lines ?? '').toContain('סה״כ היקף נטו');
    expect(bothRow?.lines ?? '').not.toContain('"text":"הפקדות שוטפות:');

    expect(Number(both.recognizedNetScope ?? both.expectedNetScope)).toBeCloseTo(1507.12, 2);
    expect(Number(monthlyOnly.recognizedNetScope ?? monthlyOnly.expectedNetScope)).toBeCloseTo(1144.07, 2);
    const recognized = stored.reduce((sum, row) => sum + Number(row.net ?? 0), 0);
    expect(recognized).toBeCloseTo(1507.12 + 1144.07, 2);

    const { year, month } = jerusalemYearMonth();
    const board = await dashboard(tenantId, year, month, 'month');
    expect(board.rewards.scopeNet).toBeCloseTo(recognized, 2);
    const scopeCard = board.cards.find((card) => card.id === 'scopeIncome');
    expect(scopeCard?.value).toBeCloseTo(recognized, 2);

    const forecast = await withTenantTransaction(tenantId, (db) => loadAnnualForecast(db, year));
    const scopeOf = (id: string) => forecast.rows.find((row) => row.institutionId === id)?.scopeNetAgorot;
    expect(scopeOf(catalog.altshuler_id)).toBe('150712');
    expect(scopeOf(catalog.phoenix_id)).toBe('114407');
    expect(forecast.totals.scopeNetAgorot).toBe('265119');
    expect(forecast.totals.scopeInvoiceAgorot).toBe(invoiceFromNetAgorot(265119n, '0.18').toString());

    const pipeline = await createExpectedDeal(tenantId, {
      clientId,
      companyId: catalog.altshuler_id,
      productId: catalog.investment_id,
      depositKind: 'monthly',
      amountShekels: '5000',
      expectedDate: jerusalemToday(),
    });
    expect(pipeline.scopeNetAgorot).toBe(114_407);
    expect(pipeline.ongoingAgorot).toBeNull();
    expect(pipeline.commissionAgorot).toBe(114_407);
    const open = await listExpectedDeals(tenantId);
    expect(open.totals.find((row) => row.status === 'expected')?.commissionAgorot).toBe(114_407);

    const executed = await executeExpectedDeal(tenantId, pipeline.id, '5000');
    expect(executed.commissionAgorot).toBe(114_407);
    const after = await withTenantTransaction(tenantId, (db) => loadAnnualForecast(db, year));
    expect(after.totals.scopeNetAgorot).toBe('379526');
    const boardAfter = await dashboard(tenantId, year, month, 'month');
    expect(boardAfter.rewards.scopeNet).toBeCloseTo(3795.26, 2);
  }, 60_000);

  it('leaves every scope total unchanged when the deal kind pays no scope', async () => {
    const catalog = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(`SELECT seed_advisor_catalog_for_current_tenant()`);
      await db.query(
        `INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies, active)
         SELECT $1, 'מינוי סוכן ללא העברה', false, false, 'insurer_only', false, true
         WHERE NOT EXISTS (SELECT 1 FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'מינוי סוכן ללא העברה')`,
        [tenantId],
      );
      await db.query(`UPDATE deal_kinds SET active = true WHERE tenant_id = $1 AND name_he = 'מינוי סוכן ללא העברה'`, [tenantId]);
      const kinds = await queryRows<{ id: string; name_he: string; pays_scope: boolean }>(
        db,
        `SELECT id, name_he, pays_scope FROM deal_kinds WHERE tenant_id = $1`,
        [tenantId],
      );
      const makers = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM manufacturers WHERE tenant_id = $1`,
        [tenantId],
      );
      const products = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'גמל להשקעה'`,
        [tenantId],
      );
      const kind = (name: string): string => {
        const row = kinds.find((item) => item.name_he === name);
        if (!row || row.pays_scope) throw new Error(name);
        return row.id;
      };
      const maker = (name: string): string => {
        const row = makers.find((item) => item.name_he === name);
        if (!row) throw new Error(name);
        return row.id;
      };
      return {
        productId: products[0]?.id ?? '',
        house: maker('אלטשולר שחם'),
        insurer: maker('הפניקס'),
        appointment: kind('מינוי סוכן'),
        fourSeasons: kind('מינוי סוכן (ארבע עונות)'),
        legacy: kind('מינוי סוכן ללא העברה'),
      };
    });

    const today = jerusalemToday();
    const { year, month } = jerusalemYearMonth();
    const totals = async () => {
      const board = await dashboard(tenantId, year, month, 'month');
      const forecast = await withTenantTransaction(tenantId, (db) => loadAnnualForecast(db, year));
      const targets = await getTargets(tenantId, today.slice(0, 7));
      const scopeKpi = board.board.kpis.find((item) => item.id === 'scope');
      return {
        rewards: board.rewards.scopeNet,
        card: board.cards.find((card) => card.id === 'scopeIncome')?.value,
        forecastKpi: board.board.kpis.find((item) => item.id === 'scopeForecast')?.value,
        expectedScope: scopeKpi?.expected?.value,
        annualScope: forecast.totals.scopeNetAgorot,
        targetActual: targets.rows[0]?.commission.actualAgorot,
        targetPipeline: targets.rows[0]?.commission.pipelineAgorot,
      };
    };

    const paying = await createExpectedDeal(tenantId, {
      clientId,
      companyId: catalog.house,
      productId: catalog.productId,
      depositKind: 'monthly',
      amountShekels: '5000',
      expectedDate: today,
    });
    expect(paying.commissionAgorot).toBe(114_407);
    const before = await totals();
    expect(before.rewards).toBeGreaterThan(0);
    expect(before.expectedScope).toBeCloseTo(1144.07, 2);
    expect(before.targetPipeline).toBe(114_407);

    const kinds = [
      { dealKindId: catalog.appointment, houseTrailing: false },
      { dealKindId: catalog.legacy, houseTrailing: false },
      { dealKindId: catalog.fourSeasons, inheritanceOrigin: INHERITANCE_TRANSFER, houseTrailing: true },
      { dealKindId: catalog.fourSeasons, inheritanceOrigin: INHERITANCE_APPOINTMENT, houseTrailing: false },
    ];
    for (const { houseTrailing, ...kind } of kinds) {
      for (const manufacturerId of [catalog.house, catalog.insurer]) {
        for (const depositType of ['monthly', 'both'] as const) {
          const amounts = {
            depositType,
            monthlyDeposit: '5000',
            ...(depositType === 'both' ? { oneTimeAmount: '136000' } : {}),
          };
          const request = {
            clientId,
            productId: catalog.productId,
            manufacturerId,
            dealDate: today,
            aumAmount: depositType === 'both' ? '136000' : '0',
            ...amounts,
            ...kind,
          };
          const shown = await preview(tenantId, request);
          expect(shown.ready).toBe(true);
          expect(shown.netScope).toBe(0);
          expect(shown.ongoingAnnualLabel).toBeNull();
          expect(shown.message).toContain('אין עמלת היקף');
          expect(JSON.stringify(shown)).not.toContain(labels.deposits.noOneTimeRule);
          expect(JSON.stringify(shown)).not.toContain(labels.deposits.noMonthlyRule);

          const deal = await createDeal(tenantId, request);
          await absorbDeal(tenantId, deal.id, amounts);
          const rows = await withTenantTransaction(tenantId, (db) =>
            queryRows<{ net: string; trailing: string; scope: string | null; ongoing: string | null; lines: string }>(
              db,
              `SELECT d.recognized_net_scope::text AS net,
                      d.recognized_net_monthly_ongoing::text AS trailing,
                      d.calculation_snapshot #>> '{amounts,scopeNetAgorot}' AS scope,
                      d.calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}' AS ongoing,
                      (SELECT count(*) FROM commission_lines cl
                       WHERE cl.deal_id = d.id AND cl.kind = 'scope' AND cl.net_agorot <> 0)::text AS lines
               FROM deals d WHERE d.id = $1`,
              [deal.id],
            ),
          );
          expect(rows[0]).toMatchObject({ net: '0.00', scope: null, ongoing: null, lines: '0' });
          const paysTrailing = depositType === 'both' && (manufacturerId === catalog.insurer || houseTrailing);
          if (paysTrailing) expect(Number(rows[0]?.trailing)).toBeCloseTo(18.36, 2);
          else expect(Number(rows[0]?.trailing)).toBe(0);
        }

        const pipeline = await createExpectedDeal(tenantId, {
          clientId,
          companyId: manufacturerId,
          productId: catalog.productId,
          depositKind: 'monthly',
          amountShekels: '5000',
          expectedDate: today,
          ...kind,
        });
        expect(pipeline.scopeNetAgorot).toBeNull();
        expect(pipeline.ongoingAgorot).toBeNull();
        expect(pipeline.commissionAgorot).toBe(0);
        expect(pipeline.warning).toContain('אין עמלת היקף');
      }
    }
    expect(await totals()).toEqual(before);

    const open = await listExpectedDeals(tenantId, { status: 'expected' });
    expect(open.totals.find((row) => row.status === 'expected')?.commissionAgorot).toBe(114_407);
    for (const deal of open.deals.filter((row) => row.id !== paying.id)) {
      expect((await executeExpectedDeal(tenantId, deal.id, '5000')).commissionAgorot).toBe(0);
    }
    expect(await totals()).toEqual(before);
  }, 120_000);

  it('leaves dashboard totals unchanged for a pension appointment and does not count it as unquoted', async () => {
    const catalog = await withOwnerTenantTransaction(tenantId, async (db) => {
      await db.query(
        `INSERT INTO tenants (id, name) VALUES ($1, 'בדיקת פנסיה במינוי')
         ON CONFLICT (id) DO NOTHING`,
        [tenantId],
      );
      await db.query(
        `INSERT INTO agreement_versions (id, tenant_id, valid_from, vat_rate, hq_overhead_rate, partner_split_rate)
         SELECT $1, $2, '2020-01-01', 0.18, 0.10, 0.50
         WHERE NOT EXISTS (SELECT 1 FROM agreement_versions WHERE tenant_id = $2)`,
        [randomUUID(), tenantId],
      );
      for (const [name, type] of [
        ['אלטשולר שחם', 'INVESTMENT_HOUSE'],
        ['הפניקס', 'INSURANCE'],
      ] as const) {
        await db.query(
          `INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type)
           SELECT $1, $2, $3, $4
           WHERE NOT EXISTS (SELECT 1 FROM manufacturers WHERE tenant_id = $2 AND name_he = $3)`,
          [randomUUID(), tenantId, name, type],
        );
      }
      await db.query(`SELECT seed_settings_for_current_tenant()`);
      await applyAdvisorRates(db);
      await db.query(`SELECT seed_advisor_catalog_for_current_tenant()`);
      await db.query(
        `INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies, active)
         SELECT $1, 'מינוי סוכן ללא העברה', false, false, 'insurer_only', false, true
         WHERE NOT EXISTS (SELECT 1 FROM deal_kinds WHERE tenant_id = $1 AND name_he = 'מינוי סוכן ללא העברה')`,
        [tenantId],
      );
      await db.query(
        `INSERT INTO clients (id, tenant_id, full_name, normalized_name, status)
         VALUES ($1, $2, 'לקוח סינתטי', 'לקוח סינתטי', 'ACTIVE')
         ON CONFLICT (id) DO NOTHING`,
        [clientId, tenantId],
      );
      const kinds = await queryRows<{ id: string; name_he: string; pays_scope: boolean }>(
        db,
        `SELECT id, name_he, pays_scope FROM deal_kinds WHERE tenant_id = $1`,
        [tenantId],
      );
      const makers = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM manufacturers WHERE tenant_id = $1`,
        [tenantId],
      );
      const products = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'פנסיה'`,
        [tenantId],
      );
      const variants = await queryRows<{ id: string; name_he: string }>(
        db,
        `SELECT id, name_he FROM product_variants WHERE tenant_id = $1 AND product_id = $2`,
        [tenantId, products[0]?.id],
      );
      const kind = (name: string): string => {
        const row = kinds.find((item) => item.name_he === name);
        if (!row || row.pays_scope) throw new Error(name);
        return row.id;
      };
      const maker = (name: string): string => {
        const row = makers.find((item) => item.name_he === name);
        if (!row) throw new Error(name);
        return row.id;
      };
      const variant = (name: string): string => {
        const row = variants.find((item) => item.name_he === name);
        if (!row) throw new Error(name);
        return row.id;
      };
      return {
        productId: products[0]?.id ?? '',
        house: maker('אלטשולר שחם'),
        insurer: maker('הפניקס'),
        appointment: kind('מינוי סוכן'),
        fourSeasons: kind('מינוי סוכן (ארבע עונות)'),
        legacy: kind('מינוי סוכן ללא העברה'),
        transfer: variant('ניוד צבירה'),
        comprehensive: variant('קרן פנסיה מקיפה'),
      };
    });

    const today = jerusalemToday();
    const { year, month } = jerusalemYearMonth();
    const monthStart = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
    const nextMonth = new Date(`${monthStart}T00:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const monthEnd = nextMonth.toISOString().slice(0, 10);
    const snapshot = async () => {
      const board = await dashboard(tenantId, year, month, 'month');
      const scopeKpi = board.board.kpis.find((item) => item.id === 'scope');
      const trailingKpi = board.board.kpis.find((item) => item.id === 'newDealsTrailing');
      const book = await withTenantTransaction(tenantId, (db) => loadTrailingBook(db, monthStart, monthEnd));
      return {
        rewards: board.rewards.scopeNet,
        scopeCard: board.cards.find((card) => card.id === 'scopeIncome')?.value,
        expectedScope: scopeKpi?.expected?.value,
        expectedScopeNote: scopeKpi?.expected?.explanation,
        newDealsTrailing: trailingKpi?.value,
        expectedTrailing: trailingKpi?.expected?.value,
        expectedTrailingNote: trailingKpi?.expected?.explanation,
        trailingNet: book.monthlyNetAgorot,
        trailingGross: book.monthlyGrossAgorot,
        trailingMissing: book.missingRuleCount,
        raisesMonth: board.cards.find((card) => card.id === 'raisesMonth')?.value,
        raisesYear: board.cards.find((card) => card.id === 'raisesYear')?.value,
        aum: board.cards.find((card) => card.id === 'aum')?.value,
        baseSalaryMissing: board.cards.find((card) => card.id === 'baseSalary')?.missingRuleCount,
      };
    };

    const before = await snapshot();
    expect(before.expectedScopeNote ?? '').not.toContain('ללא הצעת מחיר');

    const kinds = [
      { dealKindId: catalog.appointment },
      { dealKindId: catalog.legacy },
      { dealKindId: catalog.fourSeasons, inheritanceOrigin: INHERITANCE_TRANSFER },
      { dealKindId: catalog.fourSeasons, inheritanceOrigin: INHERITANCE_APPOINTMENT },
    ];
    for (const kind of kinds) {
      for (const manufacturerId of [catalog.house, catalog.insurer]) {
        const form = await withTenantTransaction(tenantId, (db) =>
          previewFormProduct(db, {
            productId: catalog.productId,
            institutionId: manufacturerId,
            balanceAgorot: 100_000_000,
            dealKindId: kind.dealKindId,
            ...(kind.inheritanceOrigin ? { inheritanceOrigin: kind.inheritanceOrigin } : {}),
          }),
        );
        expect(form.trailingLabel).toBe('₪0.00');
        expect(form.trailingHelp).toBe(labels.pensionAppointmentNote);
        expect(form.missingTrailing).toBe(false);
        expect(form.trailingHelp).not.toMatch(/נפרעים/);

        for (const depositType of ['one_time', 'monthly', 'both'] as const) {
          const request = {
            clientId,
            productId: catalog.productId,
            manufacturerId,
            dealDate: today,
            variantId: depositType === 'one_time' ? catalog.transfer : catalog.comprehensive,
            aumAmount: depositType === 'monthly' ? '0' : '1000000',
            depositType,
            ...(depositType === 'monthly' ? {} : { oneTimeAmount: '1000000' }),
            ...(depositType === 'one_time' ? {} : { monthlyDeposit: '5645' }),
            ...kind,
          };
          const shown = await preview(tenantId, request);
          expect(shown.ready).toBe(true);
          expect(shown.netScope).toBe(0);
          expect(shown.netMonthlyOngoing).toBe(0);
          expect(shown.ongoingAnnualLabel).toBeNull();
          expect(shown.message).toBe(labels.pensionAppointmentNote);
          expect(JSON.stringify(shown)).not.toContain(labels.deposits.noMonthlyRule);
          expect(JSON.stringify(shown)).not.toContain(labels.manualRequired);

          const deal = await createDeal(tenantId, request);
          await absorbDeal(tenantId, deal.id, {
            depositType,
            ...(depositType === 'monthly' ? {} : { oneTimeAmount: '1000000' }),
            ...(depositType === 'one_time' ? {} : { monthlyDeposit: '5645' }),
          });
          const rows = await withTenantTransaction(tenantId, (db) =>
            queryRows<{ net: string; trailing: string; scope: string | null; ongoing: string | null }>(
              db,
              `SELECT d.recognized_net_scope::text AS net,
                      d.recognized_net_monthly_ongoing::text AS trailing,
                      d.calculation_snapshot #>> '{amounts,scopeNetAgorot}' AS scope,
                      d.calculation_snapshot #>> '{amounts,ongoingAnnualGrossAgorot}' AS ongoing
               FROM deals d WHERE d.id = $1`,
              [deal.id],
            ),
          );
          expect(rows[0]).toMatchObject({ net: '0.00', trailing: '0.00', scope: null, ongoing: null });
        }

        for (const depositKind of ['one_time', 'monthly'] as const) {
          const open = await createExpectedDeal(tenantId, {
            clientId,
            companyId: manufacturerId,
            productId: catalog.productId,
            depositKind,
            amountShekels: depositKind === 'monthly' ? '5645' : '1000000',
            expectedDate: today,
            ...kind,
          });
          expect(open.scopeNetAgorot).toBeNull();
          expect(open.ongoingAgorot).toBeNull();
          expect(open.commissionAgorot).toBe(0);
          expect(open.warning).toBe(labels.pensionAppointmentNote);
        }
      }
    }

    const otherProduct = await withTenantTransaction(tenantId, async (db) => {
      const savings = await queryRows<{ id: string }>(db, `SELECT id FROM products WHERE tenant_id = $1 AND name_he = 'חיסכון'`, [tenantId]);
      const input = { productId: savings[0]?.id ?? '', institutionId: catalog.insurer, balanceAgorot: 100_000_000 };
      return {
        legacy: await previewFormProduct(db, { ...input, dealKindId: catalog.legacy }),
        appointment: await previewFormProduct(db, { ...input, dealKindId: catalog.appointment }),
      };
    });
    expect(otherProduct.legacy.trailingHelp).toBe(labels.baseSalary.help);
    expect(otherProduct.appointment.trailingHelp).toBe(labels.agentAppointmentNote);
    expect(otherProduct.legacy.trailingLabel).not.toBe('₪0.00');
    expect(otherProduct.appointment.trailingLabel).toBe(otherProduct.legacy.trailingLabel);

    const after = await snapshot();
    expect(after.rewards).toBe(before.rewards);
    expect(after.scopeCard).toBe(before.scopeCard);
    expect(after.expectedScope).toBe(before.expectedScope);
    expect(after.expectedScopeNote).toBe(before.expectedScopeNote);
    expect(after.newDealsTrailing).toBe(before.newDealsTrailing);
    expect(after.expectedTrailing).toBe(before.expectedTrailing);
    expect(after.expectedTrailingNote).toBe(before.expectedTrailingNote);
    expect(after.trailingNet).toBe(before.trailingNet);
    expect(after.trailingGross).toBe(before.trailingGross);
    expect(after.trailingMissing).toBe(before.trailingMissing);
    expect(after.baseSalaryMissing).toBe(before.baseSalaryMissing);
    expect(after.raisesMonth).toBe(before.raisesMonth);
    expect(after.raisesYear).toBe(before.raisesYear);
    expect((after.aum ?? 0) - (before.aum ?? 0)).toBe(16_000_000);
    expect(after.expectedScopeNote ?? '').not.toContain('ללא הצעת מחיר');
  }, 180_000);
});
