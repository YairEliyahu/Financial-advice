-- Lior's answers. Schema only. Rate and institution changes go through a new
-- agreement version in the application, so an existing snapshot is not rewritten.

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS clawback_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

ALTER TABLE rate_rules ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

ALTER TABLE manufacturers ADD COLUMN IF NOT EXISTS merged_into_manufacturer_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'manufacturers_merged_into_manufacturer_id_fkey'
  ) THEN
    ALTER TABLE manufacturers
      ADD CONSTRAINT manufacturers_merged_into_manufacturer_id_fkey
      FOREIGN KEY (merged_into_manufacturer_id) REFERENCES manufacturers (id);
  END IF;
END $$;

ALTER TABLE clients ADD COLUMN IF NOT EXISTS id_number_hash text;

CREATE UNIQUE INDEX IF NOT EXISTS clients_id_hash_idx
  ON clients (tenant_id, id_number_hash)
  WHERE id_number_hash IS NOT NULL;

COMMENT ON COLUMN clients.id_number_hash IS
  'HMAC blind index of the national ID digits. Search compares this column and never decrypts the ciphertext.';

CREATE TABLE IF NOT EXISTS manufacturer_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  manufacturer_id uuid NOT NULL REFERENCES manufacturers (id),
  alias_he text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, alias_he)
);

ALTER TABLE manufacturer_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE manufacturer_aliases FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS manufacturer_aliases_tenant ON manufacturer_aliases;
CREATE POLICY manufacturer_aliases_tenant ON manufacturer_aliases
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
