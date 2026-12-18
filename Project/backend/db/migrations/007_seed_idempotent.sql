-- Idempotent. Natural keys stop a second settings seed from inserting another copy.

CREATE UNIQUE INDEX IF NOT EXISTS rate_rules_identity_idx ON rate_rules (
  agreement_version_id,
  product_id,
  kind,
  COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
  COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
);

CREATE UNIQUE INDEX IF NOT EXISTS partner_split_rules_version_product_idx
  ON partner_split_rules (agreement_version_id, COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid));

DO $$
BEGIN
  -- 017 replaced this one-row key with clawback_rules_tier_idx. Re-adding it
  -- rejects a version that already has more than one tier.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clawback_rules_agreement_version_id_key'
  )
  AND NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'clawback_rules_tier_idx'
  )
  AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'clawback_rules'
      AND column_name = 'from_month'
  ) THEN
    ALTER TABLE clawback_rules ADD CONSTRAINT clawback_rules_agreement_version_id_key UNIQUE (agreement_version_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rule_decisions_agreement_version_id_decision_key_key'
  ) THEN
    ALTER TABLE rule_decisions
      ADD CONSTRAINT rule_decisions_agreement_version_id_decision_key_key UNIQUE (agreement_version_id, decision_key);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION seed_settings_phase1_for_current_tenant() RETURNS void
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

  INSERT INTO manufacturers (id, tenant_id, name_he, manufacturer_type)
  SELECT gen_random_uuid(), tid, seed.name_he, seed.manufacturer_type
  FROM (VALUES
    ('איביאי', 'INVESTMENT_HOUSE'),
    ('אנליסט', 'INVESTMENT_HOUSE'),
    ('הראל', 'INSURANCE'),
    ('מגדל', 'INSURANCE'),
    ('מור', 'INVESTMENT_HOUSE'),
    ('מיטב', 'INVESTMENT_HOUSE'),
    ('מנורה', 'INSURANCE'),
    ('מגדל שוקי הון', 'INVESTMENT_HOUSE')
  ) AS seed(name_he, manufacturer_type)
  WHERE NOT EXISTS (
    SELECT 1 FROM manufacturers existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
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
  FROM (VALUES ('כסף חדש', true), ('ניוד פנימי', false)) AS seed(name_he, counts_as_raise)
  WHERE NOT EXISTS (
    SELECT 1 FROM deal_kinds existing WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  INSERT INTO partner_split_rules (tenant_id, agreement_version_id, product_id, rate)
  SELECT tid, version.id, NULL, 0.50
  FROM agreement_versions AS version
  WHERE version.tenant_id = tid
    AND version.valid_to IS NULL
  ON CONFLICT (agreement_version_id, COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid)) DO NOTHING;

  INSERT INTO clawback_rules (tenant_id, agreement_version_id, within_months, percent, from_month, to_month)
  SELECT tid, version.id, 12, 1, 0, 12
  FROM agreement_versions AS version
  WHERE version.tenant_id = tid
    AND version.valid_to IS NULL
  ON CONFLICT (
    agreement_version_id,
    COALESCE(product_scope, ''),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid),
    from_month
  ) DO NOTHING;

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
  ON CONFLICT (agreement_version_id, decision_key) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;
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

  -- מוצר מובנה is scope-only. A fresh seed never keeps a trailing rule for it,
  -- and retires the duplicate "מוצר מנוהל" catalog row when nothing still points at it.
  DELETE FROM rate_rules AS rule
  USING products AS product
  WHERE rule.tenant_id = tid
    AND product.id = rule.product_id
    AND product.tenant_id = tid
    AND product.name_he = 'מוצר מובנה'
    AND rule.kind = 'trailing';

  BEGIN
    DELETE FROM rate_rules
    WHERE product_id IN (SELECT id FROM products WHERE tenant_id = tid AND name_he = 'מוצר מנוהל');
    DELETE FROM product_variants
    WHERE product_id IN (SELECT id FROM products WHERE tenant_id = tid AND name_he = 'מוצר מנוהל');
    DELETE FROM product_legacy_codes
    WHERE product_id IN (SELECT id FROM products WHERE tenant_id = tid AND name_he = 'מוצר מנוהל');
    DELETE FROM products WHERE tenant_id = tid AND name_he = 'מוצר מנוהל';
  EXCEPTION WHEN foreign_key_violation THEN
    UPDATE products SET active = false WHERE tenant_id = tid AND name_he = 'מוצר מנוהל';
  END;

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
  ON CONFLICT (
    agreement_version_id,
    product_id,
    kind,
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_type_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(institution_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) DO NOTHING;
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
  ON CONFLICT (agreement_version_id, decision_key) DO NOTHING;
END $$;


UPDATE agreement_versions
SET valid_to = NULL
WHERE id = '827f7394-5143-4a26-903a-fd8297362c77'
  AND tenant_id = '11111111-1111-4111-8111-111111111111'
  AND valid_from = '2020-01-01'
  AND valid_to IS NOT NULL;
