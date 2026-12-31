-- Rename deal kind ניוד פנימי to ניוד and treat it as a real raise.
-- Advisor confirmation 31/12/2026: ניוד pays trailing and scope, counts in the
-- raise report and the overall balance. Idempotent. Never deletes deal_kinds.
-- Does not reprice stored commission amounts. FORCE RLS stays on.
-- Fresh tenants still seed the historical name from 001/007; this file converts
-- that row after seed so new catalogs also end as ניוד.

CREATE OR REPLACE FUNCTION convert_niyud_kind_for_current_tenant()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
  old_id uuid;
  new_id uuid;
  cash_policy text;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;

  SELECT trailing_policy
    INTO cash_policy
  FROM deal_kinds
  WHERE tenant_id = tid AND name_he = 'כסף חדש'
  ORDER BY active DESC, created_at
  LIMIT 1;
  cash_policy := COALESCE(NULLIF(btrim(cash_policy), ''), 'standard');

  SELECT id INTO old_id
  FROM deal_kinds
  WHERE tenant_id = tid AND name_he = 'ניוד פנימי'
  LIMIT 1;

  SELECT id INTO new_id
  FROM deal_kinds
  WHERE tenant_id = tid AND name_he = 'ניוד'
  LIMIT 1;

  IF old_id IS NOT NULL AND new_id IS NOT NULL AND old_id <> new_id THEN
    UPDATE deals SET deal_kind_id = new_id WHERE tenant_id = tid AND deal_kind_id = old_id;
    UPDATE client_assets SET deal_kind_id = new_id WHERE tenant_id = tid AND deal_kind_id = old_id;
    UPDATE expected_deals SET deal_kind_id = new_id WHERE tenant_id = tid AND deal_kind_id = old_id;
    UPDATE deal_kinds SET active = false WHERE id = old_id AND tenant_id = tid;
  ELSIF old_id IS NOT NULL AND new_id IS NULL THEN
    UPDATE deal_kinds SET name_he = 'ניוד' WHERE id = old_id AND tenant_id = tid;
    new_id := old_id;
  END IF;

  IF new_id IS NULL THEN
    INSERT INTO deal_kinds (
      tenant_id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies, active
    ) VALUES (tid, 'ניוד', true, true, cash_policy, true, true)
    RETURNING id INTO new_id;
  ELSE
    UPDATE deal_kinds
    SET counts_as_raise = true,
        pays_scope = true,
        trailing_policy = cash_policy,
        clawback_applies = true,
        active = true
    WHERE id = new_id AND tenant_id = tid;
  END IF;

  UPDATE deals
  SET calculation_snapshot = CASE
        WHEN calculation_snapshot IS NULL THEN calculation_snapshot
        ELSE jsonb_set(
          replace(calculation_snapshot::text, 'ניוד פנימי', 'ניוד')::jsonb,
          '{countsAsRaise}',
          'true'::jsonb,
          true
        )
      END,
      rule_snapshot = CASE
        WHEN rule_snapshot IS NULL THEN rule_snapshot
        ELSE jsonb_set(
          replace(rule_snapshot::text, 'ניוד פנימי', 'ניוד')::jsonb,
          '{countsAsRaise}',
          'true'::jsonb,
          true
        )
      END
  WHERE tenant_id = tid
    AND deal_kind_id = new_id
    AND (
      calculation_snapshot IS NOT NULL
      OR rule_snapshot IS NOT NULL
    );
END;
$$;

DO $$
BEGIN
  IF to_regprocedure('public.seed_settings_phase1_before_niyud()') IS NULL THEN
    ALTER FUNCTION seed_settings_phase1_for_current_tenant() RENAME TO seed_settings_phase1_before_niyud;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION seed_settings_phase1_for_current_tenant()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM seed_settings_phase1_before_niyud();
  PERFORM convert_niyud_kind_for_current_tenant();
END;
$$;

DO $$
DECLARE
  tid uuid;
BEGIN
  FOR tid IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tid::text, true);
    PERFORM convert_niyud_kind_for_current_tenant();
  END LOOP;
END $$;

ALTER TABLE deal_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE deal_kinds FORCE ROW LEVEL SECURITY;
ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals FORCE ROW LEVEL SECURITY;
ALTER TABLE client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE expected_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE expected_deals FORCE ROW LEVEL SECURITY;

SELECT grant_shadow_app_privileges();
