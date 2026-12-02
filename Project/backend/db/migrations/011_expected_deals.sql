-- Expected deals pipeline. Idempotent. Money is agorot.

CREATE TABLE IF NOT EXISTS expected_deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  client_id uuid NOT NULL REFERENCES clients (id),
  company_id uuid NOT NULL REFERENCES manufacturers (id),
  from_company_id uuid REFERENCES manufacturers (id),
  product_type text NOT NULL,
  deposit_kind text NOT NULL,
  expected_amount_agorot bigint NOT NULL,
  expected_date date NOT NULL,
  status text NOT NULL DEFAULT 'expected',
  actual_amount_agorot bigint,
  linked_deal_id uuid REFERENCES deals (id),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (product_type IN (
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
  CHECK (deposit_kind IN ('one_time', 'monthly')),
  CHECK (status IN ('expected', 'in_progress', 'executed', 'cancelled')),
  CHECK (expected_amount_agorot > 0),
  CHECK (actual_amount_agorot IS NULL OR actual_amount_agorot >= 0),
  CHECK (notes IS NULL OR char_length(notes) <= 2000),
  CHECK (
    (status = 'executed' AND linked_deal_id IS NOT NULL AND actual_amount_agorot IS NOT NULL)
    OR (status <> 'executed' AND linked_deal_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS expected_deals_tenant_status_idx
  ON expected_deals (tenant_id, status, expected_date);
CREATE INDEX IF NOT EXISTS expected_deals_client_idx
  ON expected_deals (tenant_id, client_id);
CREATE INDEX IF NOT EXISTS expected_deals_linked_deal_idx
  ON expected_deals (linked_deal_id);

ALTER TABLE expected_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE expected_deals FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS expected_deals_tenant ON expected_deals;
CREATE POLICY expected_deals_tenant ON expected_deals
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

SELECT grant_shadow_app_privileges();
