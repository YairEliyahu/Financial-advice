-- Advisor catalog: agent appointment, structured product, investment tracks, deposit base.
-- Idempotent. Rate values themselves are applied by db/advisorRates.ts, not here.

ALTER TABLE deal_kinds ADD COLUMN IF NOT EXISTS pays_scope boolean NOT NULL DEFAULT true;
ALTER TABLE deal_kinds ADD COLUMN IF NOT EXISTS trailing_policy text NOT NULL DEFAULT 'standard';
ALTER TABLE deal_kinds ADD COLUMN IF NOT EXISTS clawback_applies boolean NOT NULL DEFAULT true;

ALTER TABLE products ADD COLUMN IF NOT EXISTS allows_investment_track boolean NOT NULL DEFAULT false;

ALTER TABLE client_assets ADD COLUMN IF NOT EXISTS investment_track_id uuid;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS investment_track_id uuid;

CREATE TABLE IF NOT EXISTS investment_tracks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  name_he text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name_he)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'client_assets_investment_track_id_fkey'
  ) THEN
    ALTER TABLE client_assets
      ADD CONSTRAINT client_assets_investment_track_id_fkey
      FOREIGN KEY (investment_track_id) REFERENCES investment_tracks (id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'deals_investment_track_id_fkey'
  ) THEN
    ALTER TABLE deals
      ADD CONSTRAINT deals_investment_track_id_fkey
      FOREIGN KEY (investment_track_id) REFERENCES investment_tracks (id);
  END IF;
END $$;

DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'deal_kinds'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%trailing_policy%'
  LOOP
    EXECUTE format('ALTER TABLE deal_kinds DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE deal_kinds
  ADD CONSTRAINT deal_kinds_trailing_policy_check
  CHECK (trailing_policy IN ('standard', 'none', 'insurer_only'));

DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'rate_rules'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%calculation_base%'
  LOOP
    EXECUTE format('ALTER TABLE rate_rules DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE rate_rules
  ADD CONSTRAINT rate_rules_calculation_base_check
  CHECK (calculation_base IS NULL OR calculation_base IN ('aum', 'annual_deposits', 'premium', 'deposit'));

DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'deals'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%calculation_base%'
  LOOP
    EXECUTE format('ALTER TABLE deals DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_calculation_base_check
  CHECK (calculation_base IS NULL OR calculation_base IN ('AUM', 'ANNUAL_DEPOSITS', 'PREMIUM', 'DEPOSIT'));

DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'rule_decisions'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%decision_key%'
  LOOP
    EXECUTE format('ALTER TABLE rule_decisions DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE rule_decisions
  ADD CONSTRAINT rule_decisions_decision_key_check
  CHECK (decision_key IN (
    'scope_precedence',
    'success_fee_base',
    'annual_payment_month',
    'phoenix_entity',
    'migdal_entity',
    'clawback_base',
    'pension_ongoing_base'
  ));

ALTER TABLE investment_tracks ENABLE ROW LEVEL SECURITY;
ALTER TABLE investment_tracks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS investment_tracks_tenant ON investment_tracks;
CREATE POLICY investment_tracks_tenant ON investment_tracks
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION seed_advisor_catalog_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;

  INSERT INTO products (tenant_id, name_he, sort_order, allows_investment_track)
  SELECT tid, 'מוצר מובנה', 7, false
  WHERE NOT EXISTS (
    SELECT 1 FROM products existing WHERE existing.tenant_id = tid AND existing.name_he = 'מוצר מובנה'
  );

  INSERT INTO product_legacy_codes (tenant_id, product_id, legacy_code)
  SELECT tid, product.id, 'STRUCTURED'
  FROM products AS product
  WHERE product.tenant_id = tid AND product.name_he = 'מוצר מובנה'
    AND NOT EXISTS (
      SELECT 1 FROM product_legacy_codes existing
      WHERE existing.tenant_id = tid AND existing.legacy_code = 'STRUCTURED'
    );

  UPDATE products
  SET allows_investment_track = true
  WHERE tenant_id = tid
    AND name_he IN ('גמל והשתלמות', 'גמל', 'השתלמות', 'גמל להשקעה', 'פנסיה', 'חיסכון');

  INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies)
  SELECT tid, 'מינוי סוכן ללא העברה', false, false, 'insurer_only', false
  WHERE NOT EXISTS (
    SELECT 1 FROM deal_kinds existing
    WHERE existing.tenant_id = tid AND existing.name_he = 'מינוי סוכן ללא העברה'
  );

  INSERT INTO investment_tracks (tenant_id, name_he, sort_order)
  SELECT tid, seed.name_he, seed.sort_order
  FROM (VALUES
    ('מניות', 1),
    ('מניות סחיר', 2),
    ('עוקב מדדי מניות', 3),
    ('מדד S&P 500', 4),
    ('כללי', 5),
    ('אשראי ואג"ח', 6),
    ('אשראי ואג"ח עד 25% מניות', 7),
    ('הלכה', 8),
    ('עוקב מדדים גמיש', 9),
    ('משולב סחיר', 10)
  ) AS seed(name_he, sort_order)
  WHERE NOT EXISTS (
    SELECT 1 FROM investment_tracks existing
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
  PERFORM seed_advisor_catalog_for_current_tenant();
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
    PERFORM seed_advisor_catalog_for_current_tenant();
  END LOOP;
END $$;

SELECT grant_shadow_app_privileges();
