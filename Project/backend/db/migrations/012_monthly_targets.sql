-- Monthly recruitment targets. Idempotent. Money is agorot.
-- product_type NULL means the overall target for the month.
-- Two partial unique indexes keep a single overall row and one row per product.

CREATE TABLE IF NOT EXISTS monthly_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  month date NOT NULL,
  product_type text,
  one_time_target_agorot bigint NOT NULL DEFAULT 0,
  monthly_target_agorot bigint NOT NULL DEFAULT 0,
  commission_target_agorot bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (month = date_trunc('month', month)::date),
  CHECK (product_type IS NULL OR product_type IN (
    'STUDY_FUND',
    'INVESTMENT_PROVIDENT_ONGOING',
    'SAVINGS',
    'SAVINGS_ONGOING',
    'RISK',
    'PENSION_TRANSFER',
    'PENSION_ONGOING',
    'PORTFOLIO_MANAGEMENT',
    'HEDGE_TRUST',
    'STRUCTURED'
  )),
  CHECK (one_time_target_agorot >= 0),
  CHECK (monthly_target_agorot >= 0),
  CHECK (commission_target_agorot >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS monthly_targets_overall_idx
  ON monthly_targets (tenant_id, month)
  WHERE product_type IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS monthly_targets_product_idx
  ON monthly_targets (tenant_id, month, product_type)
  WHERE product_type IS NOT NULL;
CREATE INDEX IF NOT EXISTS monthly_targets_tenant_month_idx
  ON monthly_targets (tenant_id, month);

ALTER TABLE monthly_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_targets FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS monthly_targets_tenant ON monthly_targets;
CREATE POLICY monthly_targets_tenant ON monthly_targets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
