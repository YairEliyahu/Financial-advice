-- Recruitment labels used when a deal creates its client inline.
-- Idempotent. Existing source rows stay. RLS stays forced.

CREATE OR REPLACE FUNCTION seed_recruitment_sources_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;

  INSERT INTO client_sources (tenant_id, name_he)
  SELECT tid, seed.name_he
  FROM (VALUES ('גיוס אישי'), ('גיוס שותפות')) AS seed(name_he)
  WHERE NOT EXISTS (
    SELECT 1 FROM client_sources existing
    WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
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
  PERFORM cleanup_structured_product_for_current_tenant();
  PERFORM seed_recruitment_sources_for_current_tenant();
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
    PERFORM seed_recruitment_sources_for_current_tenant();
  END LOOP;
END $$;

ALTER TABLE client_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients FORCE ROW LEVEL SECURITY;
ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals FORCE ROW LEVEL SECURITY;

SELECT grant_shadow_app_privileges();
