-- Dashboard revenue target and balance-reading source.
-- Idempotent. client_asset_balances stays the dated snapshot table:
-- as_of is the snapshot date (as_of_date is not added beside it).
-- A new as_of inserts a new row. The same as_of is corrected by deleting
-- that row and inserting the replacement. Updates stay rejected.

ALTER TABLE client_asset_balances
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'reading';

DO $$
BEGIN
  -- Keep 020's wider list (quarterly, manual). This name is only added when missing.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'client_asset_balances_source_check'
  ) THEN
    ALTER TABLE client_asset_balances
      ADD CONSTRAINT client_asset_balances_source_check
      CHECK (source IN ('reading', 'import', 'cancel', 'correction'));
  END IF;
END $$;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS quiet_contact_days integer NOT NULL DEFAULT 90;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tenants_quiet_contact_days_check'
  ) THEN
    ALTER TABLE tenants
      ADD CONSTRAINT tenants_quiet_contact_days_check
      CHECK (quiet_contact_days BETWEEN 1 AND 3650);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS monthly_revenue_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  month date NOT NULL,
  target_agorot bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (month = date_trunc('month', month)::date),
  CHECK (target_agorot >= 0),
  UNIQUE (tenant_id, month)
);

CREATE INDEX IF NOT EXISTS monthly_revenue_targets_tenant_month_idx
  ON monthly_revenue_targets (tenant_id, month);

ALTER TABLE monthly_revenue_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_revenue_targets FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS monthly_revenue_targets_tenant ON monthly_revenue_targets;
CREATE POLICY monthly_revenue_targets_tenant ON monthly_revenue_targets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
