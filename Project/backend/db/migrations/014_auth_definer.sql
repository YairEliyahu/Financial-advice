-- Login and session lookup for the runtime role.
-- The table owner bypasses forced row level security inside these functions.
-- Idempotent. No connection string is stored here.

ALTER TABLE users ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION app_login_user(lookup text)
RETURNS TABLE (id uuid, tenant_id uuid, password_hash text, active boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM set_config('row_security', 'off', true);
  RETURN QUERY
  SELECT u.id, u.tenant_id, u.password_hash, u.active
  FROM public.users AS u
  WHERE u.phone = lookup
     OR (u.email IS NOT NULL AND lower(u.email) = lower(lookup))
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION app_login_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_login_user(text) TO shadow_app;

CREATE OR REPLACE FUNCTION app_session_lookup(p_session_id uuid)
RETURNS TABLE (id uuid, user_id uuid, tenant_id uuid, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM set_config('row_security', 'off', true);
  RETURN QUERY
  SELECT s.id, s.user_id, s.tenant_id, s.expires_at
  FROM public.sessions AS s
  WHERE s.id = p_session_id
    AND s.expires_at > pg_catalog.now()
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION app_session_lookup(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_session_lookup(uuid) TO shadow_app;
