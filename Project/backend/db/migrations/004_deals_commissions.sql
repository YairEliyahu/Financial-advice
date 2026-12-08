-- Phase 4 deals: catalog links, calculation snapshot, receipts, and commission lines.
-- Idempotent. Commission lines are not deleted.

ALTER TABLE deals ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES products (id);
ALTER TABLE deals ADD COLUMN IF NOT EXISTS variant_id uuid REFERENCES product_variants (id);
ALTER TABLE deals ADD COLUMN IF NOT EXISTS deal_kind_id uuid REFERENCES deal_kinds (id);
ALTER TABLE deals ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES client_assets (id);
ALTER TABLE deals ADD COLUMN IF NOT EXISTS received_agorot bigint NOT NULL DEFAULT 0;
ALTER TABLE deals ADD COLUMN IF NOT EXISTS calculation_snapshot jsonb;

CREATE INDEX IF NOT EXISTS deals_product_idx ON deals (product_id);
CREATE INDEX IF NOT EXISTS deals_asset_idx ON deals (asset_id);

CREATE TABLE IF NOT EXISTS commission_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  deal_id uuid NOT NULL REFERENCES deals (id),
  kind text NOT NULL,
  amount_agorot bigint NOT NULL,
  net_agorot bigint NOT NULL,
  source_line_id uuid REFERENCES commission_lines (id),
  left_on date,
  clawback_snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind IN ('scope', 'trailing', 'clawback'))
);

CREATE INDEX IF NOT EXISTS commission_lines_deal_idx ON commission_lines (deal_id, kind);
CREATE UNIQUE INDEX IF NOT EXISTS commission_lines_one_earned
  ON commission_lines (deal_id, kind)
  WHERE kind IN ('scope', 'trailing');
CREATE UNIQUE INDEX IF NOT EXISTS commission_lines_one_clawback
  ON commission_lines (deal_id)
  WHERE kind = 'clawback';

ALTER TABLE commission_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE commission_lines FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS commission_lines_tenant ON commission_lines;
CREATE POLICY commission_lines_tenant ON commission_lines
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DO $$
DECLARE
  constraint_name text;
BEGIN
  -- 021 widened this check with pension_ongoing_base. Replaying the short list
  -- would reject those rows and shrink the constraint.
  IF EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'rule_decisions'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%pension_ongoing_base%'
  ) THEN
    RETURN;
  END IF;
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
  ALTER TABLE rule_decisions
    ADD CONSTRAINT rule_decisions_decision_key_check
    CHECK (decision_key IN (
      'scope_precedence',
      'success_fee_base',
      'annual_payment_month',
      'phoenix_entity',
      'migdal_entity',
      'clawback_base'
    ));
END $$;

DO $$
DECLARE
  tid uuid;
BEGIN
  FOR tid IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tid::text, true);
    INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
    SELECT tid, version.id, 'clawback_base', 'open', 'gross_incl_vat'
    FROM agreement_versions AS version
    WHERE version.tenant_id = tid
      AND NOT EXISTS (
        SELECT 1 FROM rule_decisions existing
        WHERE existing.agreement_version_id = version.id
          AND existing.decision_key = 'clawback_base'
      );
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE proname = 'seed_settings_phase1_for_current_tenant'
  ) THEN
    ALTER FUNCTION seed_settings_for_current_tenant() RENAME TO seed_settings_phase1_for_current_tenant;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION seed_settings_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  PERFORM seed_settings_phase1_for_current_tenant();
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
  SELECT tid, version.id, 'clawback_base', 'open', 'gross_incl_vat'
  FROM agreement_versions AS version
  WHERE version.tenant_id = tid
    AND NOT EXISTS (
      SELECT 1 FROM rule_decisions existing
      WHERE existing.agreement_version_id = version.id
        AND existing.decision_key = 'clawback_base'
    );
END $$;
