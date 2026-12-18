-- מוצר מובנה is the only bank structured product. מוצר מנוהל is folded into it.
-- Scope comes from the deal's issuance fee (minimum 3%). Trailing rules are removed.
-- Idempotent. RLS stays forced.

ALTER TABLE deals ADD COLUMN IF NOT EXISTS issuance_fee_pct numeric(6, 3);
ALTER TABLE expected_deals ADD COLUMN IF NOT EXISTS issuance_fee_pct numeric(6, 3);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deals_issuance_fee_pct_min') THEN
    ALTER TABLE deals
      ADD CONSTRAINT deals_issuance_fee_pct_min
      CHECK (issuance_fee_pct IS NULL OR issuance_fee_pct >= 3);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expected_deals_issuance_fee_pct_min') THEN
    ALTER TABLE expected_deals
      ADD CONSTRAINT expected_deals_issuance_fee_pct_min
      CHECK (issuance_fee_pct IS NULL OR issuance_fee_pct >= 3);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION cleanup_structured_product_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
  structured_id uuid;
  managed_id uuid;
  ref record;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;

  PERFORM seed_advisor_catalog_for_current_tenant();

  INSERT INTO institution_types (tenant_id, name_he)
  SELECT tid, 'בנקים'
  WHERE NOT EXISTS (
    SELECT 1 FROM institution_types existing WHERE existing.tenant_id = tid AND existing.name_he = 'בנקים'
  );

  UPDATE manufacturers AS maker
  SET institution_type_id = institution.id
  FROM institution_types AS institution
  WHERE maker.tenant_id = tid
    AND institution.tenant_id = tid
    AND institution.name_he = 'בנקים'
    AND maker.name_he = 'מנוהל בבנק (מחוץ למערכת)'
    AND maker.institution_type_id IS DISTINCT FROM institution.id;

  SELECT id INTO structured_id FROM products WHERE tenant_id = tid AND name_he = 'מוצר מובנה' LIMIT 1;
  SELECT id INTO managed_id FROM products WHERE tenant_id = tid AND name_he = 'מוצר מנוהל' LIMIT 1;

  IF structured_id IS NOT NULL THEN
    DELETE FROM rate_rules
    WHERE tenant_id = tid AND product_id = structured_id AND kind = 'trailing';
  END IF;

  IF managed_id IS NULL OR structured_id IS NULL OR managed_id = structured_id THEN
    RETURN;
  END IF;

  FOR ref IN
    SELECT c.relname AS table_name, a.attname AS column_name
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN LATERAL unnest(con.conkey) AS cols(attnum) ON true
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = cols.attnum
    WHERE con.contype = 'f'
      AND con.confrelid = 'public.products'::regclass
      AND n.nspname = 'public'
      AND cardinality(con.conkey) = 1
  LOOP
    IF ref.table_name IN ('rate_rules', 'product_variants', 'product_legacy_codes') THEN
      EXECUTE format('DELETE FROM %I WHERE %I = $1', ref.table_name, ref.column_name) USING managed_id;
    ELSE
      BEGIN
        EXECUTE format('UPDATE %I SET %I = $1 WHERE %I = $2', ref.table_name, ref.column_name, ref.column_name)
          USING structured_id, managed_id;
      EXCEPTION WHEN unique_violation THEN
        EXECUTE format('DELETE FROM %I WHERE %I = $1', ref.table_name, ref.column_name) USING managed_id;
      END;
    END IF;
  END LOOP;

  BEGIN
    DELETE FROM products WHERE id = managed_id AND tenant_id = tid;
  EXCEPTION WHEN foreign_key_violation THEN
    UPDATE products SET active = false WHERE id = managed_id AND tenant_id = tid;
  END;
END $$;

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
  PERFORM seed_outside_system_institution_for_current_tenant();
  PERFORM cleanup_structured_product_for_current_tenant();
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
    PERFORM cleanup_structured_product_for_current_tenant();
  END LOOP;
END $$;

ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals FORCE ROW LEVEL SECURITY;
ALTER TABLE expected_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE expected_deals FORCE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
ALTER TABLE rate_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE manufacturers ENABLE ROW LEVEL SECURITY;
ALTER TABLE manufacturers FORCE ROW LEVEL SECURITY;
ALTER TABLE institution_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE institution_types FORCE ROW LEVEL SECURITY;

SELECT grant_shadow_app_privileges();
