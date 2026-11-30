-- Phase 2 clients: contact fields, review flags, import history.
-- Idempotent. National ID columns become nullable because an imported name has no ID.

ALTER TABLE clients ALTER COLUMN id_number_iv DROP NOT NULL;
ALTER TABLE clients ALTER COLUMN id_number_ciphertext DROP NOT NULL;
ALTER TABLE clients ALTER COLUMN id_number_auth_tag DROP NOT NULL;

ALTER TABLE clients ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS joined_on date;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS source_id uuid;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS status_id uuid;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS last_contact_on date;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS next_contact_on date;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS needs_review boolean NOT NULL DEFAULT false;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS review_reason text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS merged_into_client_id uuid;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS normalized_name text;

UPDATE clients
SET normalized_name = regexp_replace(btrim(full_name), '\s+', ' ', 'g')
WHERE normalized_name IS NULL;

ALTER TABLE clients ALTER COLUMN normalized_name SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clients_source_id_fkey'
  ) THEN
    ALTER TABLE clients
      ADD CONSTRAINT clients_source_id_fkey
      FOREIGN KEY (source_id) REFERENCES client_sources (id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clients_status_id_fkey'
  ) THEN
    ALTER TABLE clients
      ADD CONSTRAINT clients_status_id_fkey
      FOREIGN KEY (status_id) REFERENCES client_statuses (id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'clients_merged_into_client_id_fkey'
  ) THEN
    ALTER TABLE clients
      ADD CONSTRAINT clients_merged_into_client_id_fkey
      FOREIGN KEY (merged_into_client_id) REFERENCES clients (id);
  END IF;
END $$;

ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_not_merged_into_self;
ALTER TABLE clients
  ADD CONSTRAINT clients_not_merged_into_self
  CHECK (merged_into_client_id IS NULL OR merged_into_client_id <> id);

CREATE UNIQUE INDEX IF NOT EXISTS clients_active_name_idx
  ON clients (tenant_id, normalized_name)
  WHERE merged_into_client_id IS NULL;

CREATE INDEX IF NOT EXISTS clients_tenant_review_idx ON clients (tenant_id, needs_review);

CREATE TABLE IF NOT EXISTS client_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  content_hash text NOT NULL,
  file_name text NOT NULL,
  total_rows integer NOT NULL,
  unique_clients integer NOT NULL,
  merged_count integer NOT NULL,
  skipped_count integer NOT NULL,
  needs_review_count integer NOT NULL,
  created_count integer NOT NULL,
  reused_count integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, content_hash)
);

CREATE TABLE IF NOT EXISTS client_import_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  batch_id uuid NOT NULL REFERENCES client_import_batches (id),
  line_number integer NOT NULL,
  raw_name text NOT NULL,
  normalized_name text NOT NULL,
  client_id uuid NOT NULL REFERENCES clients (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (batch_id, line_number)
);

CREATE INDEX IF NOT EXISTS client_import_lines_client_idx ON client_import_lines (client_id);

CREATE TABLE IF NOT EXISTS review_name_patterns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  pattern_key text NOT NULL,
  label_he text NOT NULL,
  kind text NOT NULL,
  value text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, pattern_key),
  CHECK (kind IN ('contains', 'single_token', 'near_duplicate'))
);

ALTER TABLE client_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_import_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE client_import_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_import_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE review_name_patterns ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_name_patterns FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS client_import_batches_tenant ON client_import_batches;
CREATE POLICY client_import_batches_tenant ON client_import_batches
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS client_import_lines_tenant ON client_import_lines;
CREATE POLICY client_import_lines_tenant ON client_import_lines
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

DROP POLICY IF EXISTS review_name_patterns_tenant ON review_name_patterns;
CREATE POLICY review_name_patterns_tenant ON review_name_patterns
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE OR REPLACE FUNCTION seed_client_review_patterns_for_current_tenant() RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO review_name_patterns (tenant_id, pattern_key, label_he, kind, value)
  SELECT tid, seed.pattern_key, seed.label_he, seed.kind, seed.value
  FROM (VALUES
    ('family', 'השם מתאר משפחה ולא אדם בודד', 'contains', 'משפחה'),
    ('single_token', 'השם הוא מילה אחת בלבד', 'single_token', NULL),
    ('near_duplicate', 'השם דומה לשם אחר בהבדל של אות אחת ולא מוזג אוטומטית', 'near_duplicate', NULL)
  ) AS seed(pattern_key, label_he, kind, value)
  ON CONFLICT (tenant_id, pattern_key) DO NOTHING;
END $$;

DO $$
DECLARE
  tid uuid;
BEGIN
  FOR tid IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tid::text, true);
    PERFORM seed_client_review_patterns_for_current_tenant();
  END LOOP;
END $$;
