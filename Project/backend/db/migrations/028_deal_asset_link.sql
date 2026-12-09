-- A deal may point at a holding that already exists. The link stays nullable:
-- a new product has no asset until one is opened, and a top-up uses the existing row.
-- Idempotent. Row level security on deals and client_assets is left as it is.

ALTER TABLE deals ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES client_assets (id);

CREATE INDEX IF NOT EXISTS deals_asset_idx ON deals (asset_id);

SELECT grant_shadow_app_privileges();
