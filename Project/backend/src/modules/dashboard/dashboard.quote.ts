import { queryRows, type Db } from '../../db/transaction.js';
import type { ExpectedScopeRow } from './dashboard.board.js';
import { memoKeys, memoized } from './dashboard.memo.js';
import type {
  DealKindRow,
  DecisionRow,
  InstitutionRow,
  ProductRow,
  RateRow,
  SplitRow,
  VersionRow,
} from '../settings/settings.model.js';

const TENANT = `NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

export interface QuoteBundle {
  products: ProductRow[];
  variants: Array<{ id: string; productId: string; nameHe: string }>;
  institutions: InstitutionRow[];
  kinds: DealKindRow[];
  legacyCodes: Array<{ product_id: string; legacy_code: string }>;
  context: {
    versions: VersionRow[];
    rates: RateRow[];
    splits: SplitRow[];
    decisions: DecisionRow[];
  };
  expected: ExpectedScopeRow[];
}

function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function text(value: unknown): string {
  return value == null ? '' : String(value);
}

function nullableText(value: unknown): string | null {
  return value == null || value === '' ? null : String(value);
}

/** Catalog, agreement rules, and open expected deals in one tenant-scoped read. */
export function loadQuoteBundle(db: Db): Promise<QuoteBundle> {
  return memoized(memoKeys.quote, async () => {
    const rows = await queryRows<{ payload: Record<string, unknown> }>(
      db,
      `SELECT jsonb_build_object(
         'products', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', p.id::text,
             'nameHe', p.name_he,
             'active', p.active,
             'sortOrder', p.sort_order,
             'ruleCount', (SELECT count(*) FROM rate_rules r WHERE r.product_id = p.id),
             'allowsInvestmentTrack', p.allows_investment_track
           ) ORDER BY p.sort_order, p.name_he)
           FROM products p
         ), '[]'::jsonb),
         'variants', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', id::text, 'productId', product_id::text, 'nameHe', name_he
           ) ORDER BY name_he)
           FROM product_variants WHERE active
         ), '[]'::jsonb),
         'institutions', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', m.id::text,
             'nameHe', m.name_he,
             'institutionTypeId', m.institution_type_id::text,
             'institutionTypeName', t.name_he,
             'manufacturerType', m.manufacturer_type,
             'outsideSystem', m.outside_system
           ) ORDER BY m.name_he)
           FROM manufacturers m
           LEFT JOIN institution_types t ON t.id = m.institution_type_id
           WHERE m.merged_into_manufacturer_id IS NULL
         ), '[]'::jsonb),
         'kinds', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', id::text,
             'nameHe', name_he,
             'countsAsRaise', counts_as_raise,
             'paysScope', pays_scope,
             'trailingPolicy', CASE WHEN trailing_policy IN ('none', 'insurer_only') THEN trailing_policy ELSE 'standard' END,
             'clawbackApplies', clawback_applies
           ) ORDER BY name_he)
           FROM deal_kinds WHERE active
         ), '[]'::jsonb),
         'legacy', COALESCE((
           SELECT jsonb_agg(jsonb_build_object('product_id', product_id::text, 'legacy_code', legacy_code))
           FROM product_legacy_codes
           WHERE tenant_id = ${TENANT}
         ), '[]'::jsonb),
         'versions', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', id::text,
             'validFrom', valid_from::text,
             'validTo', valid_to::text,
             'vatRate', vat_rate::text,
             'hqOverheadRate', hq_overhead_rate::text,
             'partnerSplitRate', partner_split_rate::text
           ) ORDER BY valid_from DESC)
           FROM agreement_versions
           WHERE tenant_id = ${TENANT}
         ), '[]'::jsonb),
         'rates', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', r.id::text,
             'versionId', r.agreement_version_id::text,
             'productId', r.product_id::text,
             'productName', p.name_he,
             'variantId', r.variant_id::text,
             'variantName', v.name_he,
             'institutionTypeId', r.institution_type_id::text,
             'institutionTypeName', t.name_he,
             'institutionId', r.institution_id::text,
             'institutionName', m.name_he,
             'kind', r.kind,
             'rateType', r.rate_type,
             'rateValue', r.rate_value::text,
             'capShekels', r.cap_shekels::text,
             'calculationBase', r.calculation_base,
             'paymentFrequency', r.payment_frequency,
             'isException', r.is_exception,
             'requiresManualAmount', r.requires_manual_amount,
             'pendingConfirmation', r.pending_confirmation,
             'trailingPartnerSplit', r.trailing_partner_split
           ) ORDER BY av.valid_from DESC, p.sort_order, p.name_he, r.kind, m.name_he NULLS FIRST)
           FROM rate_rules r
           JOIN products p ON p.id = r.product_id
           LEFT JOIN product_variants v ON v.id = r.variant_id
           LEFT JOIN institution_types t ON t.id = r.institution_type_id
           LEFT JOIN manufacturers m ON m.id = r.institution_id
           JOIN agreement_versions av ON av.id = r.agreement_version_id
           WHERE r.active AND r.tenant_id = ${TENANT}
         ), '[]'::jsonb),
         'splits', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', id::text,
             'versionId', agreement_version_id::text,
             'productId', product_id::text,
             'rate', rate::text
           ))
           FROM partner_split_rules
           WHERE tenant_id = ${TENANT}
         ), '[]'::jsonb),
         'decisions', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', id::text,
             'versionId', agreement_version_id::text,
             'key', decision_key,
             'status', status,
             'value', value
           ) ORDER BY decision_key)
           FROM rule_decisions
           WHERE tenant_id = ${TENANT}
         ), '[]'::jsonb),
         'expected', COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
             'id', e.id::text,
             'company_id', e.company_id::text,
             'product_type', e.product_type,
             'deposit_kind', e.deposit_kind,
             'expected_amount_agorot', e.expected_amount_agorot::text,
             'expected_date', e.expected_date::text,
             'client_id', e.client_id::text,
             'deal_kind_id', e.deal_kind_id::text,
             'inheritance_origin', e.inheritance_origin
           ))
           FROM expected_deals e
           JOIN clients c ON c.id = e.client_id AND c.tenant_id = ${TENANT}
           WHERE e.tenant_id = ${TENANT}
             AND e.status IN ('expected', 'in_progress')
             AND c.archived_at IS NULL
             AND c.merged_into_client_id IS NULL
         ), '[]'::jsonb)
       ) AS payload`,
    );
    const payload = rows[0]?.payload ?? {};
    const versions = list<VersionRow>(payload.versions).map((row) => ({
      ...row,
      validFrom: text(row.validFrom).slice(0, 10),
      validTo: row.validTo == null ? null : text(row.validTo).slice(0, 10),
      vatRate: text(row.vatRate),
      hqOverheadRate: text(row.hqOverheadRate),
      partnerSplitRate: text(row.partnerSplitRate),
    }));
    return {
      products: list<ProductRow>(payload.products),
      variants: list<{ id: string; productId: string; nameHe: string }>(payload.variants),
      institutions: list<InstitutionRow>(payload.institutions),
      kinds: list<DealKindRow>(payload.kinds),
      legacyCodes: list<{ product_id: string; legacy_code: string }>(payload.legacy),
      context: {
        versions,
        rates: list<RateRow>(payload.rates).map((row) => ({
          ...row,
          rateValue: nullableText(row.rateValue),
          capShekels: nullableText(row.capShekels),
          calculationBase: nullableText(row.calculationBase),
          paymentFrequency: text(row.paymentFrequency),
          trailingPartnerSplit: row.trailingPartnerSplit === true,
        })),
        splits: list<SplitRow>(payload.splits).map((row) => ({ ...row, rate: text(row.rate) })),
        decisions: list<DecisionRow>(payload.decisions),
      },
      expected: list<ExpectedScopeRow>(payload.expected).map((row) => ({
        ...row,
        expected_date: text(row.expected_date).slice(0, 10),
        expected_amount_agorot: text(row.expected_amount_agorot),
      })),
    };
  });
}
