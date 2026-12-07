-- Tiered clawback on the existing clawback_rules table.
-- Idempotent. Rows stay versioned by agreement_version_id.
-- A voided commission line stays in place so a later clawback can be recorded again.

ALTER TABLE clawback_rules ADD COLUMN IF NOT EXISTS from_month integer;
ALTER TABLE clawback_rules ADD COLUMN IF NOT EXISTS to_month integer;
ALTER TABLE clawback_rules ADD COLUMN IF NOT EXISTS product_scope text;
ALTER TABLE clawback_rules ADD COLUMN IF NOT EXISTS institution_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clawback_rules_institution_id_fkey'
  ) THEN
    ALTER TABLE clawback_rules
      ADD CONSTRAINT clawback_rules_institution_id_fkey
      FOREIGN KEY (institution_id) REFERENCES manufacturers (id);
  END IF;
END $$;

UPDATE clawback_rules
SET from_month = 0
WHERE from_month IS NULL;

UPDATE clawback_rules
SET to_month = within_months
WHERE to_month IS NULL;

ALTER TABLE clawback_rules ALTER COLUMN from_month SET DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM clawback_rules WHERE from_month IS NULL
  ) THEN
    RETURN;
  END IF;
  ALTER TABLE clawback_rules ALTER COLUMN from_month SET NOT NULL;
EXCEPTION
  WHEN others THEN
    NULL;
END $$;

ALTER TABLE clawback_rules DROP CONSTRAINT IF EXISTS clawback_rules_agreement_version_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS clawback_rules_tier_idx ON clawback_rules (
  agreement_version_id,
  COALESCE(product_scope, ''),
  COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid),
  from_month
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clawback_rules_scope_check'
  ) THEN
    ALTER TABLE clawback_rules
      ADD CONSTRAINT clawback_rules_scope_check
      CHECK (
        product_scope IS NULL
        OR product_scope IN ('pension', 'provident', 'study_fund', 'investment_provident', 'savings')
      );
  END IF;
END $$;

ALTER TABLE commission_lines ADD COLUMN IF NOT EXISTS voided_at timestamptz;

DROP INDEX IF EXISTS commission_lines_one_clawback;
CREATE UNIQUE INDEX IF NOT EXISTS commission_lines_one_clawback
  ON commission_lines (deal_id)
  WHERE kind = 'clawback' AND voided_at IS NULL;

ALTER TABLE clients ADD COLUMN IF NOT EXISTS archive_reason text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS left_on date;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clients_archive_reason_check'
  ) THEN
    ALTER TABLE clients
      ADD CONSTRAINT clients_archive_reason_check
      CHECK (archive_reason IS NULL OR archive_reason IN ('left', 'mistake'));
  END IF;
END $$;

-- Pilot tenant only: the advisor's tiers, and the clawback flag on.
DO $$
DECLARE
  tid uuid := '11111111-1111-4111-8111-111111111111';
  version_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;
  PERFORM set_config('app.tenant_id', tid::text, true);
  UPDATE tenants SET clawback_enabled = true WHERE id = tid;

  SELECT id INTO version_id
  FROM agreement_versions
  WHERE tenant_id = tid AND valid_to IS NULL
  ORDER BY valid_from DESC
  LIMIT 1;
  IF version_id IS NULL THEN
    RETURN;
  END IF;

  DELETE FROM clawback_rules
  WHERE agreement_version_id = version_id
    AND product_scope IS NULL;

  INSERT INTO clawback_rules (
    tenant_id, agreement_version_id, within_months, percent, from_month, to_month, product_scope
  )
  SELECT tid, version_id, seed.to_month, seed.percent, seed.from_month, seed.to_month, seed.product_scope
  FROM (VALUES
    ('pension', 0, 12, 1::numeric),
    ('pension', 12, 24, 0.5),
    ('provident', 0, 12, 1),
    ('provident', 12, 24, 0.5),
    ('study_fund', 0, 12, 1),
    ('study_fund', 12, 24, 0.5),
    ('investment_provident', 0, 12, 1),
    ('investment_provident', 12, 24, 0.5),
    ('savings', 0, 12, 1),
    ('savings', 12, 24, 0.5)
  ) AS seed(product_scope, from_month, to_month, percent)
  WHERE NOT EXISTS (
    SELECT 1 FROM clawback_rules existing
    WHERE existing.agreement_version_id = version_id
      AND existing.product_scope = seed.product_scope
      AND existing.from_month = seed.from_month
      AND existing.institution_id IS NULL
  );
END $$;
