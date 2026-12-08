-- Pension contribution tracks. Variants only for tenants that already exist,
-- so an open agreement version that deals are pinned to is not rewritten here.
-- New tenants receive the variants, the 7%/10% rules, and the decided base
-- through seed_settings_for_current_tenant.

CREATE OR REPLACE FUNCTION seed_pension_variants_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO product_variants (tenant_id, product_id, name_he)
  SELECT product.tenant_id, product.id, seed.name_he
  FROM products AS product
  JOIN (VALUES ('קרן פנסיה מקיפה'), ('קרן פנסיה משלימה')) AS seed(name_he) ON true
  WHERE product.tenant_id = tid
    AND product.name_he = 'פנסיה'
  ON CONFLICT (tenant_id, product_id, name_he) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION seed_pension_contribution_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  PERFORM seed_pension_variants_for_current_tenant();
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, institution.id, NULL,
    'ongoing_deposits', 'percent', seed.rate_value, NULL, 'deposit', 'one_time', false, false, false
  FROM agreement_versions AS version
  JOIN (VALUES
    ('קרן פנסיה מקיפה', 'בתי השקעות', 0.07),
    ('קרן פנסיה מקיפה', 'חברות ביטוח', 0.10),
    ('קרן פנסיה משלימה', 'בתי השקעות', 0.07),
    ('קרן פנסיה משלימה', 'חברות ביטוח', 0.10)
  ) AS seed(variant_name, type_name, rate_value) ON true
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = 'פנסיה'
  JOIN product_variants AS variant
    ON variant.tenant_id = tid AND variant.product_id = product.id AND variant.name_he = seed.variant_name
  JOIN institution_types AS institution ON institution.tenant_id = tid AND institution.name_he = seed.type_name
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

  INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
  SELECT tid, version.id, 'pension_ongoing_base', 'decided', 'annualized_monthly'
  FROM agreement_versions AS version
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
  ON CONFLICT (agreement_version_id, decision_key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION seed_settings_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  PERFORM seed_settings_phase1_for_current_tenant();
  PERFORM seed_advisor_catalog_for_current_tenant();
  PERFORM seed_pension_contribution_for_current_tenant();
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
  SELECT tid, version.id, 'clawback_base', 'open', 'gross_incl_vat'
  FROM agreement_versions AS version
  WHERE version.tenant_id = tid
  ON CONFLICT (agreement_version_id, decision_key) DO NOTHING;
END $$;

DO $$
DECLARE
  tid uuid;
BEGIN
  FOR tid IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tid::text, true);
    PERFORM seed_pension_variants_for_current_tenant();
  END LOOP;
END $$;

SELECT grant_shadow_app_privileges();
