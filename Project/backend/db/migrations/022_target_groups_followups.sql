-- Standing monthly targets by product group, and a sales follow-up list.
-- Idempotent. Money is agorot. The follow-up list is its own table:
-- tasks have no potential, outcome, or deal link, and expected deals require a
-- company and product and drop out of the open pipeline when cancelled.
-- "לא סגר" stays visible. "סגר" links one deal after the deal form is saved.
-- Expected deals stay a separate pipeline so the two are not added together.

CREATE TABLE IF NOT EXISTS target_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  name_he text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  measure text NOT NULL DEFAULT 'raise',
  target_agorot bigint NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (char_length(name_he) BETWEEN 1 AND 80),
  CHECK (measure IN ('raise', 'standing_order')),
  CHECK (target_agorot >= 0),
  UNIQUE (tenant_id, name_he)
);

CREATE TABLE IF NOT EXISTS target_group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES target_groups (id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  product_id uuid REFERENCES products (id),
  variant_id uuid REFERENCES product_variants (id),
  product_type text,
  CHECK (product_id IS NOT NULL OR product_type IS NOT NULL),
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
  ))
);

CREATE UNIQUE INDEX IF NOT EXISTS target_group_members_key
  ON target_group_members (
    group_id,
    COALESCE(product_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(product_type, '')
  );

CREATE INDEX IF NOT EXISTS target_groups_tenant_idx ON target_groups (tenant_id, sort_order);
CREATE INDEX IF NOT EXISTS target_group_members_group_idx ON target_group_members (group_id);

ALTER TABLE target_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE target_groups FORCE ROW LEVEL SECURITY;
ALTER TABLE target_group_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE target_group_members FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS target_groups_tenant ON target_groups;
CREATE POLICY target_groups_tenant ON target_groups
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS target_group_members_tenant ON target_group_members;
CREATE POLICY target_group_members_tenant ON target_group_members
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE TABLE IF NOT EXISTS sales_follow_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES clients (id),
  meeting_on date NOT NULL,
  potential_agorot bigint NOT NULL,
  next_meeting_on date,
  status text NOT NULL DEFAULT 'open',
  note text,
  linked_deal_id uuid REFERENCES deals (id),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (potential_agorot >= 0),
  CHECK (status IN ('open', 'won', 'lost')),
  CHECK (note IS NULL OR char_length(note) <= 2000),
  CHECK (status <> 'won' OR linked_deal_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS sales_follow_ups_tenant_idx
  ON sales_follow_ups (tenant_id, status)
  WHERE archived_at IS NULL;

ALTER TABLE sales_follow_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_follow_ups FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sales_follow_ups_tenant ON sales_follow_ups;
CREATE POLICY sales_follow_ups_tenant ON sales_follow_ups
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION seed_target_groups_for_current_tenant()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  gemel_id uuid;
  savings_id uuid;
  pension_id uuid;
  standing_id uuid;
  product record;
  pension_product uuid;
  transfer_variant uuid;
BEGIN
  IF tid IS NULL THEN
    RAISE EXCEPTION 'app.tenant_id is required';
  END IF;

  INSERT INTO target_groups (tenant_id, name_he, sort_order, measure, target_agorot)
  SELECT tid, seed.name_he, seed.sort_order, seed.measure, seed.target_agorot
  FROM (
    VALUES
      ('גמל + השתלמות + גמל להשקעה', 1, 'raise', 350000000::bigint),
      ('חיסכון', 2, 'raise', 150000000::bigint),
      ('ניוד פנסיה', 3, 'raise', 50000000::bigint),
      ('גמל להשקעה – הוראת קבע', 4, 'standing_order', 1000000::bigint)
  ) AS seed(name_he, sort_order, measure, target_agorot)
  WHERE NOT EXISTS (
    SELECT 1 FROM target_groups AS existing
    WHERE existing.tenant_id = tid AND existing.name_he = seed.name_he
  );

  SELECT id INTO gemel_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'גמל + השתלמות + גמל להשקעה';
  SELECT id INTO savings_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'חיסכון';
  SELECT id INTO pension_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'ניוד פנסיה';
  SELECT id INTO standing_id FROM target_groups
  WHERE tenant_id = tid AND name_he = 'גמל להשקעה – הוראת קבע';

  FOR product IN
    SELECT id, name_he FROM products
    WHERE tenant_id = tid
      AND name_he IN ('גמל והשתלמות', 'גמל', 'השתלמות', 'גמל להשקעה')
  LOOP
    INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
    SELECT gemel_id, tid, product.id,
      CASE WHEN product.name_he = 'גמל להשקעה' THEN 'INVESTMENT_PROVIDENT_ONGOING' ELSE 'STUDY_FUND' END
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = gemel_id
        AND member.product_id = product.id
        AND member.variant_id IS NULL
    );
  END LOOP;

  FOR product IN
    SELECT id FROM products WHERE tenant_id = tid AND name_he = 'חיסכון'
  LOOP
    INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
    SELECT savings_id, tid, product.id, 'SAVINGS'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = savings_id AND member.product_id = product.id AND member.variant_id IS NULL
    );
  END LOOP;

  SELECT id INTO pension_product FROM products
  WHERE tenant_id = tid AND name_he = 'פנסיה'
  LIMIT 1;
  SELECT variant.id INTO transfer_variant
  FROM product_variants AS variant
  WHERE variant.tenant_id = tid
    AND variant.product_id = pension_product
    AND variant.name_he = 'ניוד צבירה'
  LIMIT 1;

  IF pension_id IS NOT NULL AND transfer_variant IS NOT NULL THEN
    INSERT INTO target_group_members (group_id, tenant_id, product_id, variant_id, product_type)
    SELECT pension_id, tid, pension_product, transfer_variant, 'PENSION_TRANSFER'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = pension_id AND member.variant_id = transfer_variant
    );
  ELSIF pension_id IS NOT NULL THEN
    INSERT INTO target_group_members (group_id, tenant_id, product_type)
    SELECT pension_id, tid, 'PENSION_TRANSFER'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = pension_id AND member.product_type = 'PENSION_TRANSFER' AND member.product_id IS NULL
    );
  END IF;

  FOR product IN
    SELECT id FROM products WHERE tenant_id = tid AND name_he = 'גמל להשקעה'
  LOOP
    INSERT INTO target_group_members (group_id, tenant_id, product_id, product_type)
    SELECT standing_id, tid, product.id, 'INVESTMENT_PROVIDENT_ONGOING'
    WHERE NOT EXISTS (
      SELECT 1 FROM target_group_members AS member
      WHERE member.group_id = standing_id AND member.product_id = product.id AND member.variant_id IS NULL
    );
  END LOOP;
END;
$$;

DO $$
DECLARE
  tenant record;
BEGIN
  FOR tenant IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tenant.id::text, true);
    PERFORM seed_target_groups_for_current_tenant();
  END LOOP;
END $$;

SELECT grant_shadow_app_privileges();
