-- Agent appointment catalog.
-- Retires the legacy raise-style מינוי סוכן, renames מינוי סוכן ללא העברה to מינוי סוכן,
-- and adds מינוי סוכן (ארבע עונות). The sub-choice is inheritance_origin on the deal and the holding.
-- Idempotent. Row level security stays forced.

ALTER TABLE deal_kinds ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

ALTER TABLE deals ADD COLUMN IF NOT EXISTS inheritance_origin text;
ALTER TABLE client_assets ADD COLUMN IF NOT EXISTS inheritance_origin text;
ALTER TABLE client_assets ADD COLUMN IF NOT EXISTS deal_kind_id uuid;
ALTER TABLE expected_deals ADD COLUMN IF NOT EXISTS inheritance_origin text;
ALTER TABLE expected_deals ADD COLUMN IF NOT EXISTS deal_kind_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'client_assets_deal_kind_id_fkey'
  ) THEN
    ALTER TABLE client_assets
      ADD CONSTRAINT client_assets_deal_kind_id_fkey
      FOREIGN KEY (deal_kind_id) REFERENCES deal_kinds (id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'expected_deals_deal_kind_id_fkey'
  ) THEN
    ALTER TABLE expected_deals
      ADD CONSTRAINT expected_deals_deal_kind_id_fkey
      FOREIGN KEY (deal_kind_id) REFERENCES deal_kinds (id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_inheritance_origin_check;
ALTER TABLE client_assets DROP CONSTRAINT IF EXISTS client_assets_inheritance_origin_check;
ALTER TABLE expected_deals DROP CONSTRAINT IF EXISTS expected_deals_inheritance_origin_check;

ALTER TABLE deals
  ADD CONSTRAINT deals_inheritance_origin_check
  CHECK (inheritance_origin IS NULL OR inheritance_origin IN ('ירושה – ניוד', 'ירושה – מינוי סוכן'));

ALTER TABLE client_assets
  ADD CONSTRAINT client_assets_inheritance_origin_check
  CHECK (inheritance_origin IS NULL OR inheritance_origin IN ('ירושה – ניוד', 'ירושה – מינוי סוכן'));

ALTER TABLE expected_deals
  ADD CONSTRAINT expected_deals_inheritance_origin_check
  CHECK (inheritance_origin IS NULL OR inheritance_origin IN ('ירושה – ניוד', 'ירושה – מינוי סוכן'));

CREATE OR REPLACE FUNCTION seed_advisor_catalog_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
  plain_id uuid;
  named_id uuid;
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

  SELECT id INTO plain_id
  FROM deal_kinds
  WHERE tenant_id = tid AND name_he = 'מינוי סוכן ללא העברה';

  SELECT id INTO named_id
  FROM deal_kinds
  WHERE tenant_id = tid AND name_he = 'מינוי סוכן';

  IF plain_id IS NOT NULL AND named_id IS NOT NULL AND plain_id <> named_id THEN
    UPDATE deals SET deal_kind_id = plain_id WHERE deal_kind_id = named_id;
    UPDATE client_assets SET deal_kind_id = plain_id WHERE deal_kind_id = named_id;
    UPDATE expected_deals SET deal_kind_id = plain_id WHERE deal_kind_id = named_id;
    DELETE FROM deal_kinds WHERE id = named_id;
    UPDATE deal_kinds SET name_he = 'מינוי סוכן' WHERE id = plain_id;
    named_id := plain_id;
  ELSIF plain_id IS NOT NULL AND named_id IS NULL THEN
    UPDATE deal_kinds SET name_he = 'מינוי סוכן' WHERE id = plain_id;
    named_id := plain_id;
  END IF;

  IF named_id IS NULL THEN
    INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies, active)
    VALUES (tid, 'מינוי סוכן', false, false, 'insurer_only', false, true);
  ELSE
    UPDATE deal_kinds
    SET counts_as_raise = false,
        pays_scope = false,
        trailing_policy = 'insurer_only',
        clawback_applies = false,
        active = true
    WHERE id = named_id;
  END IF;

  INSERT INTO deal_kinds (tenant_id, name_he, counts_as_raise, pays_scope, trailing_policy, clawback_applies, active)
  SELECT tid, 'מינוי סוכן (ארבע עונות)', false, false, 'standard', false, true
  WHERE NOT EXISTS (
    SELECT 1 FROM deal_kinds existing
    WHERE existing.tenant_id = tid AND existing.name_he = 'מינוי סוכן (ארבע עונות)'
  );

  UPDATE deal_kinds
  SET counts_as_raise = false,
      pays_scope = false,
      trailing_policy = 'standard',
      clawback_applies = false,
      active = true
  WHERE tenant_id = tid AND name_he = 'מינוי סוכן (ארבע עונות)';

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

ALTER TABLE deal_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE deal_kinds FORCE ROW LEVEL SECURITY;
ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals FORCE ROW LEVEL SECURITY;
ALTER TABLE client_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE expected_deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE expected_deals FORCE ROW LEVEL SECURITY;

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
