-- Separate "קופת גמל" and "קרן השתלמות" product types next to the combined
-- "גמל והשתלמות", which stays in place for existing holdings and deals.
-- Idempotent. Catalog rows only: rates are copied by db/advisorRates.ts.

CREATE OR REPLACE FUNCTION seed_split_gemel_study_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
  gemel_group uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;

  INSERT INTO products (tenant_id, name_he, sort_order, allows_investment_track)
  SELECT tid, seed.name_he, seed.sort_order, true
  FROM (VALUES ('קופת גמל', 1), ('קרן השתלמות', 1)) AS seed(name_he, sort_order)
  WHERE NOT EXISTS (
    SELECT 1 FROM products existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  SELECT id INTO gemel_group FROM target_groups
  WHERE tenant_id = tid AND name_he = 'גמל + השתלמות + גמל להשקעה';
  IF gemel_group IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
  SELECT gemel_group, tid, product.id, 'STUDY_FUND'
  FROM products AS product
  WHERE product.tenant_id = tid
    AND product.name_he IN ('קופת גמל', 'קרן השתלמות')
    AND NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = gemel_group
        AND member.product_id = product.id
        AND member.variant_id IS NULL
    );
END $$;

-- Same as 022, with the two new types in the gemel group.
CREATE OR REPLACE FUNCTION seed_target_groups_for_current_tenant()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  gemel_id uuid;
  savings_id uuid;
  pension_id uuid;
  standing_id uuid;
  product record;
  pension_product uuid;
  transfer_variant uuid;
BEGIN
  IF tid IS NULL THEN
    RAISE EXCEPTION 'app.tenant_id is required';
  END IF;

  INSERT INTO target_groups (tenant_id, name_he, sort_order, measure, target_agorot)
  SELECT tid, seed.name_he, seed.sort_order, seed.measure, seed.target_agorot
  FROM (
    VALUES
      ('גמל + השתלמות + גמל להשקעה', 1, 'raise', 350000000::bigint),
      ('חיסכון', 2, 'raise', 150000000::bigint),
      ('ניוד פנסיה', 3, 'raise', 50000000::bigint),
      ('גמל להשקעה – הוראת קבע', 4, 'standing_order', 1000000::bigint)
  ) AS seed(name_he, sort_order, measure, target_agorot)
  WHERE NOT EXISTS (
    SELECT 1 FROM target_groups AS existing
    WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  SELECT id INTO gemel_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'גמל + השתלמות + גמל להשקעה';
  SELECT id INTO savings_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'חיסכון';
  SELECT id INTO pension_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'ניוד פנסיה';
  SELECT id INTO standing_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'גמל להשקעה – הוראת קבע';

  FOR product IN
    SELECT id, name_he FROM products
    WHERE tenant_id = tid
      AND name_he IN ('גמל והשתלמות', 'גמל', 'השתלמות', 'קופת גמל', 'קרן השתלמות', 'גמל להשקעה')
  LOOP
    INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
    SELECT gemel_id, tid, product.id,
      CASE WHEN product.name_he = 'גמל להשקעה' THEN 'INVESTMENT_PROVIDENT_ONGOING' ELSE 'STUDY_FUND' END
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = gemel_id
        AND member.product_id = product.id
        AND member.variant_id IS NULL
    );
  END LOOP;

  FOR product IN
    SELECT id FROM products WHERE tenant_id = tid AND name_he = 'חיסכון'
  LOOP
    INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
    SELECT savings_id, tid, product.id, 'SAVINGS'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = savings_id AND member.product_id = product.id AND member.variant_id IS NULL
    );
  END LOOP;

  SELECT id INTO pension_product FROM products
  WHERE tenant_id = tid AND name_he = 'פנסיה'
  LIMIT 1;
  SELECT variant.id INTO transfer_variant
  FROM product_variants AS variant
  WHERE variant.tenant_id = tid
    AND variant.product_id = pension_product
    AND variant.name_he = 'ניוד צבירה'
  LIMIT 1;

  IF pension_id IS NOT NULL AND transfer_variant IS NOT NULL THEN
    INSERT INTO target_group_members (group_id, tenant_id, product_id, variant_id, product_type)
    SELECT pension_id, tid, pension_product, transfer_variant, 'PENSION_TRANSFER'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = pension_id AND member.variant_id = transfer_variant
    );
  ELSIF pension_id IS NOT NULL THEN
    INSERT INTO target_group_members (group_id, tenant_id, product_type)
    SELECT pension_id, tid, 'PENSION_TRANSFER'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = pension_id AND member.product_type = 'PENSION_TRANSFER' AND member.product_id IS NULL
    );
  END IF;

  FOR product IN
    SELECT id FROM products WHERE tenant_id = tid AND name_he = 'גמל להשקעה'
  LOOP
    INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
    SELECT standing_id, tid, product.id, 'INVESTMENT_PROVIDENT_ONGOING'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = standing_id AND member.product_id = product.id AND member.variant_id IS NULL
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION seed_settings_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  PERFORM seed_settings_phase1_for_current_tenant();
  PERFORM seed_institution_types_for_current_tenant();
  PERFORM seed_advisor_catalog_for_current_tenant();
  PERFORM seed_pension_contribution_for_current_tenant();
  PERFORM seed_split_gemel_study_for_current_tenant();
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
    PERFORM seed_split_gemel_study_for_current_tenant();
  END LOOP;
END $$;

SELECT grant_shadow_app_privileges();
