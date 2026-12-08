import { labels } from '../../../../shared/labels.js';
import { queryRows, type Db } from '../../db/transaction.js';
import { formatAgorotWords, formatRatePlain, shekelsToAgorot } from '../commission/money.js';
import type { DecisionKey } from '../../../../shared/labels.js';
import * as assetsModel from '../assets/assets.model.js';
import * as dealsModel from '../deals/deals.model.js';
import { planClientLeft } from '../deals/deals.quote.js';
import * as settingsModel from '../settings/settings.model.js';
import { gatheringCounts } from './clawback.rules.js';

export interface ClawbackPreview {
  amountAgorot: string;
  percent: string;
  label: string;
}

async function enabled(db: Db): Promise<boolean> {
  const rows = await queryRows<{ clawback_enabled: boolean }>(
    db,
    `SELECT clawback_enabled FROM tenants WHERE id = NULLIF(current_setting('app.tenant_id', true), '')::uuid`,
  );
  return rows[0]?.clawback_enabled ?? false;
}

async function quoteContext(db: Db) {
  const versions = await settingsModel.listVersions(db);
  const clawbacks = [];
  const decisions = [];
  for (const version of versions) {
    const tiers = await settingsModel.listClawbackTiers(db, version.id);
    for (const tier of tiers) {
      clawbacks.push({
        versionId: version.id,
        withinMonths: tier.toMonth ?? tier.withinMonths,
        percent: tier.percent,
        fromMonth: tier.fromMonth,
        toMonth: tier.toMonth,
        productScope: tier.productScope,
        institutionId: tier.institutionId,
      });
    }
    decisions.push(...(await settingsModel.listDecisions(db, version.id)));
  }
  return {
    versions: versions.map((version) => ({
      id: version.id,
      validFrom: version.validFrom,
      validTo: version.validTo,
      vatRate: version.vatRate,
      hqOverheadRate: version.hqOverheadRate,
    })),
    clawbacks,
    decisions: decisions.map((decision) => ({
      versionId: decision.versionId,
      key: decision.key as DecisionKey,
      status: decision.status === 'decided' ? ('decided' as const) : ('open' as const),
      value: decision.value,
    })),
  };
}

interface GatheringDeal {
  id: string;
  deal_date: string;
  product_name: string;
  manufacturer_id: string;
  kind_name: string | null;
  gross: string;
  net: string;
  line_id: string | null;
}

async function gatheringDeals(db: Db, asset: { id: string; clientId: string; productId: string; institutionId: string }): Promise<GatheringDeal[]> {
  const rows = await queryRows<GatheringDeal>(
    db,
    `SELECT d.id, d.deal_date::text AS deal_date, p.name_he AS product_name, d.manufacturer_id,
            dk.name_he AS kind_name,
            COALESCE(scope.amount_agorot, ROUND(COALESCE(d.recognized_gross_scope, d.expected_gross_scope, 0) * 100))::text AS gross,
            COALESCE(scope.net_agorot, ROUND(COALESCE(d.recognized_net_scope, d.expected_net_scope, 0) * 100))::text AS net,
            scope.id::text AS line_id
     FROM deals d
     JOIN products p ON p.id = d.product_id
     LEFT JOIN deal_kinds dk ON dk.id = d.deal_kind_id
     LEFT JOIN LATERAL (
       SELECT id, amount_agorot, net_agorot
       FROM commission_lines
       WHERE deal_id = d.id AND kind = 'scope' AND voided_at IS NULL
       ORDER BY created_at
       LIMIT 1
     ) scope ON true
     WHERE d.asset_id = $1
       AND d.client_id = $2
       AND d.product_id = $3
       AND d.manufacturer_id = $4
       AND d.deal_status = 'ABSORBED'
       AND COALESCE(dk.counts_as_raise, false)
       AND COALESCE(dk.clawback_applies, true)`,
    [asset.id, asset.clientId, asset.productId, asset.institutionId],
  );
  return rows.filter((row) => gatheringCounts(row.kind_name));
}

function previewLabel(amountAgorot: bigint, percent: string): string {
  const shown = amountAgorot < 0n ? -amountAgorot : amountAgorot;
  return `קלאוובק צפוי: ${formatAgorotWords(shown)} (${formatRatePlain(percent)})`;
}

export async function previewAssetClawback(db: Db, assetId: string, closedOn: string): Promise<ClawbackPreview> {
  const asset = await assetsModel.findAsset(db, assetId);
  if (!asset) {
    return { amountAgorot: '0', percent: '0', label: previewLabel(0n, '0') };
  }
  const flag = await enabled(db);
  if (!flag) return { amountAgorot: '0', percent: '0', label: previewLabel(0n, '0') };
  const context = await quoteContext(db);
  let net = 0n;
  let percent = '0';
  for (const deal of await gatheringDeals(db, asset)) {
    const active = await queryRows<{ id: string }>(
      db,
      `SELECT id FROM commission_lines WHERE deal_id = $1 AND kind = 'clawback' AND voided_at IS NULL`,
      [deal.id],
    );
    const plan = planClientLeft({
      dealDate: deal.deal_date.slice(0, 10),
      leftOn: closedOn,
      versions: context.versions,
      clawbacks: context.clawbacks,
      decisions: context.decisions,
      scopeGrossAgorot: BigInt(deal.gross),
      scopeNetAgorot: BigInt(deal.net),
      alreadySettled: active.length > 0,
      enabled: true,
      productName: deal.product_name,
      institutionId: deal.manufacturer_id,
      transferIn: true,
    });
    if (plan.applied && plan.netAgorot != null) {
      net += plan.netAgorot;
      percent = plan.rule?.percent ?? percent;
    }
  }
  return { amountAgorot: net.toString(), percent, label: previewLabel(net, percent) };
}

export async function applyAssetClawback(db: Db, tenantId: string, assetId: string, closedOn: string): Promise<ClawbackPreview> {
  const preview = await previewAssetClawback(db, assetId, closedOn);
  const asset = await assetsModel.findAsset(db, assetId);
  if (!asset) return preview;
  const flag = await enabled(db);
  if (flag) {
    const context = await quoteContext(db);
    for (const deal of await gatheringDeals(db, asset)) {
      const active = await queryRows<{ id: string }>(
        db,
        `SELECT id FROM commission_lines WHERE deal_id = $1 AND kind = 'clawback' AND voided_at IS NULL`,
        [deal.id],
      );
      if (active.length > 0) continue;
      const gross = BigInt(deal.gross);
      const net = BigInt(deal.net);
      const plan = planClientLeft({
        dealDate: deal.deal_date.slice(0, 10),
        leftOn: closedOn,
        versions: context.versions,
        clawbacks: context.clawbacks,
        decisions: context.decisions,
        scopeGrossAgorot: gross,
        scopeNetAgorot: net,
        alreadySettled: false,
        enabled: true,
        productName: deal.product_name,
        institutionId: deal.manufacturer_id,
      });
      if (!plan.applied || plan.amountAgorot == null || plan.netAgorot == null) continue;
      const sourceId =
        deal.line_id ??
        (await dealsModel.upsertEarnedLine(db, {
          tenantId,
          dealId: deal.id,
          kind: 'scope',
          amountAgorot: gross === 0n ? shekelsToAgorot('0') : gross,
          netAgorot: net,
        }));
      await dealsModel.insertClawbackLine(db, {
        tenantId,
        dealId: deal.id,
        amountAgorot: plan.amountAgorot,
        netAgorot: plan.netAgorot,
        sourceLineId: sourceId,
        leftOn: closedOn,
        clawbackSnapshot: plan.rule,
      });
    }
  }
  await db.query(`UPDATE client_assets SET status = 'closed', closed_on = $2::date WHERE id = $1`, [assetId, closedOn]);
  return preview;
}

export async function restoreAssetClawback(db: Db, assetId: string): Promise<void> {
  const asset = await assetsModel.findAsset(db, assetId);
  if (!asset || asset.closedOn == null) return;
  await db.query(
    `UPDATE commission_lines cl
     SET voided_at = now()
     FROM deals d
     WHERE cl.deal_id = d.id
       AND cl.kind = 'clawback'
       AND cl.voided_at IS NULL
       AND cl.left_on = $4::date
       AND d.client_id = $1
       AND d.product_id = $2
       AND d.manufacturer_id = $3`,
    [asset.clientId, asset.productId, asset.institutionId, asset.closedOn],
  );
  await db.query(`UPDATE client_assets SET status = 'active', closed_on = NULL WHERE id = $1`, [assetId]);
}

export const clawbackRestoredMessage = labels.clientsPage.restore;
