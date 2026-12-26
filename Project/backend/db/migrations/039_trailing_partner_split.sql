-- Portfolio-management trailing is stored as annual gross before HQ, the partner
-- split, and VAT. Other trailing products already include the partner split in
-- the stored rate. Idempotent. RLS stays enabled and forced. rate_value is unchanged.

ALTER TABLE rate_rules ADD COLUMN IF NOT EXISTS trailing_partner_split boolean NOT NULL DEFAULT false;

UPDATE rate_rules AS rule
SET trailing_partner_split = true
FROM products AS product
WHERE product.id = rule.product_id
  AND product.tenant_id = rule.tenant_id
  AND product.name_he = 'ניהול תיקים'
  AND rule.kind = 'trailing'
  AND rule.trailing_partner_split IS DISTINCT FROM true;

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
    is_exception, requires_manual_amount, pending_confirmation, trailing_partner_split
  )
  SELECT tid, version.id, product.id, variant.id, NULL, NULL,
    'trailing', 'percent', seed.rate_value, NULL, 'aum', 'monthly', false, false, false,
    seed.product_name = 'ניהול תיקים'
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

  UPDATE rate_rules AS rule
  SET trailing_partner_split = true
  FROM products AS product
  WHERE product.id = rule.product_id
    AND product.tenant_id = rule.tenant_id
    AND rule.tenant_id = tid
    AND product.name_he = 'ניהול תיקים'
    AND rule.kind = 'trailing'
    AND rule.trailing_partner_split IS DISTINCT FROM true;
END $$;

ALTER TABLE rate_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_rules FORCE ROW LEVEL SECURITY;

SELECT grant_shadow_app_privileges();
