-- A company option for products managed at the bank, outside the system.
-- Holdings there count in the client's assets but not in AUM, base salary, or scope.
-- Idempotent.

ALTER TABLE manufacturers ADD COLUMN IF NOT EXISTS outside_system boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION seed_outside_system_institution_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;

  UPDATE manufacturers
  SET outside_system = true
  WHERE tenant_id = tid
    AND name_he = 'מנוהל בבנק (מחוץ למערכת)'
    AND NOT outside_system;

  INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type, outside_system)
  SELECT gen_random_uuid(), tid, 'מנוהל בבנק (מחוץ למערכת)', NULL, true
  WHERE NOT EXISTS (
    SELECT 1 FROM manufacturers existing
    WHERE existing.tenant_id = tid AND existing.name_he = 'מנוהל בבנק (מחוץ למערכת)'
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
  PERFORM seed_split_gemel_study_for_current_tenant();
  PERFORM seed_outside_system_institution_for_current_tenant();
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
    PERFORM seed_outside_system_institution_for_current_tenant();
  END LOOP;
END $$;

SELECT grant_shadow_app_privileges();
