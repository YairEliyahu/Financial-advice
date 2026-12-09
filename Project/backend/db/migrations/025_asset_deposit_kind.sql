-- How money entered a holding, as the advisor's client book records it.
-- Informational only: it does not price a deal or start a clawback clock.

ALTER TABLE client_assets ADD COLUMN IF NOT EXISTS deposit_kind text;

ALTER TABLE client_assets DROP CONSTRAINT IF EXISTS client_assets_deposit_kind_check;
ALTER TABLE client_assets
  ADD CONSTRAINT client_assets_deposit_kind_check
  CHECK (deposit_kind IS NULL OR deposit_kind IN ('new_money', 'transfer', 'standing_new_money', 'standing_transfer'));

SELECT grant_shadow_app_privileges();
