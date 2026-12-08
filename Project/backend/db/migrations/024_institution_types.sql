-- Types every institution the settings seed creates. Existing tenants are
-- not rewritten here; the rates script sets the pilot rows under the
-- production opt-in.

CREATE OR REPLACE FUNCTION seed_institution_types_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;

  UPDATE manufacturers AS maker
  SET manufacturer_type = seed.manufacturer_type,
      institution_type_id = institution.id
  FROM institution_types AS institution
  JOIN (VALUES
    ('איביאי', 'בתי השקעות', 'INVESTMENT_HOUSE'),
    ('אנליסט', 'בתי השקעות', 'INVESTMENT_HOUSE'),
    ('הראל', 'חברות ביטוח', 'INSURANCE'),
    ('מגדל', 'חברות ביטוח', 'INSURANCE'),
    ('מור', 'בתי השקעות', 'INVESTMENT_HOUSE'),
    ('מיטב', 'בתי השקעות', 'INVESTMENT_HOUSE'),
    ('מנורה', 'חברות ביטוח', 'INSURANCE'),
    ('מגדל שוקי הון', 'בתי השקעות', 'INVESTMENT_HOUSE')
  ) AS seed(name_he, type_name, manufacturer_type) ON institution.name_he = seed.type_name
  WHERE maker.tenant_id = tid
    AND institution.tenant_id = tid
    AND maker.name_he = seed.name_he
    AND (
      maker.institution_type_id IS DISTINCT FROM institution.id
      OR maker.manufacturer_type IS DISTINCT FROM seed.manufacturer_type
    );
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

SELECT grant_shadow_app_privileges();
