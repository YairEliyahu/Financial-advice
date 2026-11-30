-- Phase 1 settings catalog and versioned commission rules.
-- Idempotent. Seed runs for the tenant in app.tenant_id, and again for the pilot tenant.

ALTER TABLE manufacturers ALTER COLUMN manufacturer_type DROP NOT NULL;

CREATE TABLE IF NOT EXISTS institution_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  name_he text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name_he)
);

ALTER TABLE manufacturers ADD COLUMN IF NOT EXISTS institution_type_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'manufacturers_institution_type_id_fkey'
  ) THEN
    ALTER TABLE manufacturers
      ADD CONSTRAINT manufacturers_institution_type_id_fkey
      FOREIGN KEY (institution_type_id) REFERENCES institution_types (id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  name_he text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name_he)
);

CREATE TABLE IF NOT EXISTS product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  product_id uuid NOT NULL REFERENCES products (id),
  name_he text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, product_id, name_he)
);

CREATE TABLE IF NOT EXISTS product_legacy_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  product_id uuid NOT NULL REFERENCES products (id),
  legacy_code text NOT NULL,
  UNIQUE (tenant_id, legacy_code)
);

CREATE TABLE IF NOT EXISTS client_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  name_he text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name_he)
);

CREATE TABLE IF NOT EXISTS client_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  name_he text NOT NULL,
  legacy_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name_he)
);

CREATE UNIQUE INDEX IF NOT EXISTS client_statuses_legacy_idx
  ON client_statuses (tenant_id, legacy_key)
  WHERE legacy_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS deal_kinds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  name_he text NOT NULL,
  counts_as_raise boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name_he)
);

CREATE TABLE IF NOT EXISTS rate_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  agreement_version_id uuid NOT NULL REFERENCES agreement_versions (id),
  product_id uuid NOT NULL REFERENCES products (id),
  variant_id uuid REFERENCES product_variants (id),
  institution_type_id uuid REFERENCES institution_types (id),
  institution_id uuid REFERENCES manufacturers (id),
  kind text NOT NULL,
  rate_type text NOT NULL,
  rate_value numeric(14, 6),
  cap_shekels numeric(14, 2),
  calculation_base text,
  payment_frequency text NOT NULL,
  is_exception boolean NOT NULL DEFAULT false,
  requires_manual_amount boolean NOT NULL DEFAULT false,
  pending_confirmation boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (kind IN ('scope', 'ongoing_deposits', 'trailing', 'success_fee')),
  CHECK (rate_type IN ('per_million', 'percent', 'fixed', 'none')),
  CHECK (calculation_base IS NULL OR calculation_base IN ('aum', 'annual_deposits', 'premium')),
  CHECK (payment_frequency IN ('one_time', 'annual', 'monthly'))
);

CREATE UNIQUE INDEX IF NOT EXISTS rate_rules_identity_idx ON rate_rules (
  agreement_version_id,
  product_id,
  kind,
  COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

CREATE TABLE IF NOT EXISTS partner_split_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  agreement_version_id uuid NOT NULL REFERENCES agreement_versions (id),
  product_id uuid REFERENCES products (id),
  rate numeric(8, 4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS partner_split_all_products_idx
  ON partner_split_rules (agreement_version_id)
  WHERE product_id IS NULL;

CREATE TABLE IF NOT EXISTS clawback_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  agreement_version_id uuid NOT NULL REFERENCES agreement_versions (id),
  within_months integer NOT NULL,
  percent numeric(8, 4) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_version_id)
);

CREATE TABLE IF NOT EXISTS rule_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  agreement_version_id uuid NOT NULL REFERENCES agreement_versions (id),
  decision_key text NOT NULL,
  status text NOT NULL,
  value text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_version_id, decision_key),
  CHECK (decision_key IN (
    'scope_precedence', 'success_fee_base', 'annual_payment_month', 'phoenix_entity', 'migdal_entity'
  )),
  CHECK (status IN ('open', 'decided'))
);

ALTER TABLE institution_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE institution_types FORCE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
ALTER TABLE product_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_variants FORCE ROW LEVEL SECURITY;
ALTER TABLE product_legacy_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE product_legacy_codes FORCE ROW LEVEL SECURITY;
ALTER TABLE client_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE client_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_statuses FORCE ROW LEVEL SECURITY;
ALTER TABLE deal_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE deal_kinds FORCE ROW LEVEL SECURITY;
ALTER TABLE rate_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE partner_split_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_split_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE clawback_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE clawback_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE rule_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE rule_decisions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS institution_types_tenant ON institution_types;
CREATE POLICY institution_types_tenant ON institution_types
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS products_tenant ON products;
CREATE POLICY products_tenant ON products
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS product_variants_tenant ON product_variants;
CREATE POLICY product_variants_tenant ON product_variants
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS product_legacy_codes_tenant ON product_legacy_codes;
CREATE POLICY product_legacy_codes_tenant ON product_legacy_codes
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS client_sources_tenant ON client_sources;
CREATE POLICY client_sources_tenant ON client_sources
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS client_statuses_tenant ON client_statuses;
CREATE POLICY client_statuses_tenant ON client_statuses
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS deal_kinds_tenant ON deal_kinds;
CREATE POLICY deal_kinds_tenant ON deal_kinds
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS rate_rules_tenant ON rate_rules;
CREATE POLICY rate_rules_tenant ON rate_rules
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS partner_split_rules_tenant ON partner_split_rules;
CREATE POLICY partner_split_rules_tenant ON partner_split_rules
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS clawback_rules_tenant ON clawback_rules;
CREATE POLICY clawback_rules_tenant ON clawback_rules
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS rule_decisions_tenant ON rule_decisions;
CREATE POLICY rule_decisions_tenant ON rule_decisions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION seed_settings_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = tid) THEN
    RETURN;
  END IF;

  INSERT INTO institution_types (tenant_id, name_he)
  SELECT tid, name_he
  FROM (VALUES ('בתי השקעות'), ('חברות ביטוח')) AS seed(name_he)
  WHERE NOT EXISTS (
    SELECT 1 FROM institution_types existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  UPDATE manufacturers AS maker
  SET institution_type_id = institution.id
  FROM institution_types AS institution
  WHERE maker.tenant_id = tid
    AND institution.tenant_id = tid
    AND maker.institution_type_id IS NULL
    AND (
      (maker.manufacturer_type = 'INVESTMENT_HOUSE' AND institution.name_he = 'בתי השקעות')
      OR (maker.manufacturer_type = 'INSURANCE' AND institution.name_he = 'חברות ביטוח')
    );

  INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type)
  SELECT gen_random_uuid(), tid, name_he, NULL
  FROM (VALUES ('איביאי'), ('אנליסט'), ('הראל'), ('מגדל'), ('מור'), ('מיטב'), ('מנורה'), ('מגדל שוקי הון')) AS seed(name_he)
  WHERE NOT EXISTS (
    SELECT 1 FROM manufacturers existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  INSERT INTO products (tenant_id, name_he, sort_order)
  SELECT tid, name_he, sort_order
  FROM (VALUES
    ('גמל והשתלמות', 1),
    ('גמל להשקעה', 2),
    ('חיסכון', 3),
    ('סיכונים', 4),
    ('פנסיה', 5),
    ('ניהול תיקים', 6)
  ) AS seed(name_he, sort_order)
  WHERE NOT EXISTS (
    SELECT 1 FROM products existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  INSERT INTO product_legacy_codes (tenant_id, product_id, legacy_code)
  SELECT tid, product.id, seed.legacy_code
  FROM (VALUES
    ('גמל והשתלמות', 'STUDY_FUND'),
    ('גמל להשקעה', 'INVESTMENT_PROVIDENT_ONGOING'),
    ('חיסכון', 'SAVINGS'),
    ('חיסכון', 'SAVINGS_ONGOING'),
    ('סיכונים', 'RISK'),
    ('פנסיה', 'PENSION_TRANSFER'),
    ('פנסיה', 'PENSION_ONGOING'),
    ('ניהול תיקים', 'PORTFOLIO_MANAGEMENT'),
    ('ניהול תיקים', 'HEDGE_TRUST')
  ) AS seed(name_he, legacy_code)
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = seed.name_he
  WHERE NOT EXISTS (
    SELECT 1 FROM product_legacy_codes existing
    WHERE existing.tenant_id = tid AND existing.legacy_code = seed.legacy_code
  );

  INSERT INTO product_variants (tenant_id, product_id, name_he)
  SELECT tid, product.id, seed.variant_name
  FROM (VALUES
    ('גמל להשקעה', 'הפקדות שוטפות'),
    ('חיסכון', 'הפקדות שוטפות'),
    ('פנסיה', 'הפקדות שוטפות'),
    ('פנסיה', 'ניוד צבירה'),
    ('ניהול תיקים', 'קרן גידור בנאמנות')
  ) AS seed(name_he, variant_name)
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = seed.name_he
  WHERE NOT EXISTS (
    SELECT 1 FROM product_variants existing
    WHERE existing.tenant_id = tid AND existing.product_id = product.id AND existing.name_he = seed.variant_name
  );

  INSERT INTO client_sources (tenant_id, name_he)
  SELECT tid, name_he
  FROM (VALUES ('הועבר מהחברה'), ('גויס עצמאית')) AS seed(name_he)
  WHERE NOT EXISTS (
    SELECT 1 FROM client_sources existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  INSERT INTO client_statuses (tenant_id, name_he, legacy_key)
  SELECT tid, name_he, legacy_key
  FROM (VALUES ('פעיל', 'ACTIVE'), ('לא פעיל', 'INACTIVE')) AS seed(name_he, legacy_key)
  WHERE NOT EXISTS (
    SELECT 1 FROM client_statuses existing WHERE existing.tenant_id = tid AND existing.legacy_key = seed.legacy_key
  );

  INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise)
  SELECT tid, name_he, counts_as_raise
  FROM (VALUES ('כסף חדש', true), ('מינוי סוכן', true), ('ניוד פנימי', false)) AS seed(name_he, counts_as_raise)
  WHERE NOT EXISTS (
    SELECT 1 FROM deal_kinds existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  INSERT INTO partner_split_rules (tenant_id, agreement_version_id, product_id, rate)
  SELECT tid, version.id, NULL, 0.50
  FROM agreement_versions AS version
  WHERE version.tenant_id = tid
    AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM partner_split_rules existing
      WHERE existing.agreement_version_id = version.id AND existing.product_id IS NULL
    );

  INSERT INTO clawback_rules (tenant_id, agreement_version_id, within_months, percent)
  SELECT tid, version.id, 12, 1
  FROM agreement_versions AS version
  WHERE version.tenant_id = tid
    AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM clawback_rules existing WHERE existing.agreement_version_id = version.id
    );

  INSERT INTO rule_decisions (tenant_id, agreement_version_id, decision_key, status, value)
  SELECT tid, version.id, seed.decision_key, seed.status, seed.value
  FROM agreement_versions AS version
  CROSS JOIN (VALUES
    ('scope_precedence', 'decided', 'company_wins'),
    ('success_fee_base', 'open', NULL),
    ('annual_payment_month', 'open', NULL),
    ('phoenix_entity', 'open', NULL),
    ('migdal_entity', 'open', NULL)
  ) AS seed(decision_key, status, value)
  WHERE version.tenant_id = tid
    AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rule_decisions existing
      WHERE existing.agreement_version_id = version.id AND existing.decision_key = seed.decision_key
    );

  -- Type-level scope. גמל והשתלמות has no company rows.
  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, NULL, institution.id, NULL,
    'scope', 'per_million', seed.rate_value, NULL, 'aum', 'one_time', false, false, false
  FROM agreement_versions AS version
  JOIN (VALUES
    ('גמל והשתלמות', 'בתי השקעות', 7000),
    ('גמל והשתלמות', 'חברות ביטוח', 9000),
    ('חיסכון', 'חברות ביטוח', 10000),
    ('ניהול תיקים', 'בתי השקעות', 3000),
    ('ניהול תיקים', 'חברות ביטוח', 3500)
  ) AS seed(product_name, type_name, rate_value) ON true
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = seed.product_name
  JOIN institution_types AS institution ON institution.tenant_id = tid AND institution.name_he = seed.type_name
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id IS NULL
        AND existing.institution_type_id = institution.id
        AND existing.institution_id IS NULL
        AND existing.kind = 'scope'
    );

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, institution.id, NULL,
    'scope', 'per_million', 3000, NULL, 'aum', 'one_time', false, false, false
  FROM agreement_versions AS version
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = 'פנסיה'
  JOIN product_variants AS variant ON variant.product_id = product.id AND variant.name_he = 'ניוד צבירה'
  JOIN institution_types AS institution ON institution.tenant_id = tid
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id = variant.id
        AND existing.institution_type_id = institution.id
        AND existing.institution_id IS NULL
        AND existing.kind = 'scope'
    );

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, NULL, maker.id,
    'scope', 'none', NULL, NULL, 'aum', 'one_time', true, true, false
  FROM agreement_versions AS version
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = 'פנסיה'
  JOIN product_variants AS variant ON variant.product_id = product.id AND variant.name_he = 'ניוד צבירה'
  JOIN manufacturers AS maker ON maker.tenant_id = tid AND maker.name_he IN ('הפניקס', 'כלל')
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id = variant.id
        AND existing.institution_id = maker.id
        AND existing.kind = 'scope'
    );

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, institution.id, NULL,
    'ongoing_deposits', 'percent', seed.rate_value, NULL, 'annual_deposits', 'annual', false, false, false
  FROM agreement_versions AS version
  JOIN (VALUES
    ('פנסיה', 'בתי השקעות', 0.07),
    ('פנסיה', 'חברות ביטוח', 0.10)
  ) AS seed(product_name, type_name, rate_value) ON true
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = seed.product_name
  JOIN product_variants AS variant ON variant.product_id = product.id AND variant.name_he = 'הפקדות שוטפות'
  JOIN institution_types AS institution ON institution.tenant_id = tid AND institution.name_he = seed.type_name
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id = variant.id
        AND existing.institution_type_id = institution.id
        AND existing.institution_id IS NULL
        AND existing.kind = 'ongoing_deposits'
    );

  -- Company scope rates. הכשרה savings is 9,000 and still editable, pending confirmation.
  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, NULL, NULL, maker.id,
    'scope', 'per_million', seed.rate_value, NULL, 'aum', 'one_time',
    seed.product_name = 'חיסכון', false, seed.product_name = 'חיסכון'
  FROM agreement_versions AS version
  JOIN (VALUES
    ('חיסכון', 'הכשרה', 9000),
    ('ניהול תיקים', 'איביאי', 3000),
    ('ניהול תיקים', 'אלטשולר שחם', 4250),
    ('ניהול תיקים', 'אנליסט', 2500),
    ('ניהול תיקים', 'הפניקס', 4000),
    ('ניהול תיקים', 'הראל', 3000),
    ('ניהול תיקים', 'מגדל שוקי הון', 3000),
    ('ניהול תיקים', 'מור', 2000),
    ('ניהול תיקים', 'מיטב', 3000)
  ) AS seed(product_name, maker_name, rate_value) ON true
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = seed.product_name
  JOIN manufacturers AS maker ON maker.tenant_id = tid AND maker.name_he = seed.maker_name
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id IS NULL
        AND existing.institution_id = maker.id
        AND existing.kind = 'scope'
    );

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, NULL, maker.id,
    'ongoing_deposits', 'percent', seed.rate_value, seed.cap_shekels, 'annual_deposits', 'annual', true, false, false
  FROM agreement_versions AS version
  JOIN (VALUES
    ('גמל להשקעה', 'אלטשולר שחם', 0.05, NULL::numeric),
    ('גמל להשקעה', 'הפניקס', 0.05, NULL::numeric),
    ('חיסכון', 'הכשרה', 0.04, 2000)
  ) AS seed(product_name, maker_name, rate_value, cap_shekels) ON true
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = seed.product_name
  JOIN product_variants AS variant ON variant.product_id = product.id AND variant.name_he = 'הפקדות שוטפות'
  JOIN manufacturers AS maker ON maker.tenant_id = tid AND maker.name_he = seed.maker_name
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id = variant.id
        AND existing.institution_id = maker.id
        AND existing.kind = 'ongoing_deposits'
    );

  PERFORM seed_settings_trailing_for_current_tenant();

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, NULL, NULL,
    'scope', 'none', 0, NULL, 'aum', 'one_time', true, false, false
  FROM agreement_versions AS version
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = 'ניהול תיקים'
  JOIN product_variants AS variant ON variant.product_id = product.id AND variant.name_he = 'קרן גידור בנאמנות'
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id = variant.id
        AND existing.institution_id IS NULL
        AND existing.kind = 'scope'
    );

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, NULL, maker.id,
    'success_fee', 'percent', seed.rate_value, NULL, NULL, 'annual', true, false, false
  FROM agreement_versions AS version
  JOIN (VALUES
    ('איביאי', 0.30),
    ('הראל', 0.25),
    ('מגדל', 0.25)
  ) AS seed(maker_name, rate_value) ON true
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = 'ניהול תיקים'
  JOIN product_variants AS variant ON variant.product_id = product.id AND variant.name_he = 'קרן גידור בנאמנות'
  JOIN manufacturers AS maker ON maker.tenant_id = tid AND maker.name_he = seed.maker_name
  WHERE version.tenant_id = tid AND version.valid_to IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.variant_id = variant.id
        AND existing.institution_id = maker.id
        AND existing.kind = 'success_fee'
    );
END $$;

CREATE OR REPLACE FUNCTION seed_settings_trailing_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO rate_rules (
    tenant_id, agreement_version_id, product_id, variant_id, institution_type_id, institution_id,
    kind, rate_type, rate_value, cap_shekels, calculation_base, payment_frequency,
    is_exception, requires_manual_amount, pending_confirmation
  )
  SELECT tid, version.id, product.id, variant.id, NULL, NULL,
    'trailing', 'percent', seed.rate_value, NULL, 'aum', 'monthly', false, false, false
  FROM agreement_versions AS version
  JOIN (VALUES
    ('גמל והשתלמות', NULL::text, 0.0030),
    ('חיסכון', NULL::text, 0.0040),
    ('גמל להשקעה', 'הפקדות שוטפות', 0.0030),
    ('פנסיה', 'הפקדות שוטפות', 0.0050),
    ('ניהול תיקים', NULL::text, 0.0035)
  ) AS seed(product_name, variant_name, rate_value) ON true
  JOIN products AS product ON product.tenant_id = tid AND product.name_he = seed.product_name
  LEFT JOIN product_variants AS variant
    ON variant.tenant_id = tid AND variant.product_id = product.id AND variant.name_he = seed.variant_name
  WHERE version.tenant_id = tid
    AND version.valid_to IS NULL
    AND (seed.variant_name IS NULL OR variant.id IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM rate_rules existing
      WHERE existing.agreement_version_id = version.id
        AND existing.product_id = product.id
        AND existing.kind = 'trailing'
        AND existing.variant_id IS NOT DISTINCT FROM variant.id
        AND existing.institution_id IS NULL
        AND existing.institution_type_id IS NULL
    );
END $$;

DO $$
BEGIN
  PERFORM set_config('app.tenant_id', '11111111-1111-4111-8111-111111111111', true);
  PERFORM seed_settings_for_current_tenant();
END $$;
