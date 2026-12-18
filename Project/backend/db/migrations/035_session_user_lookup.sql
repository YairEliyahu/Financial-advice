-- One lookup for a session cookie: the session row and its user phone.
-- SECURITY DEFINER, same boundary as app_session_lookup. row_security is
-- turned off only inside this function, and only for the current transaction
-- (set_config's third argument is true). The pooled shadow_app role never
-- receives a session-level tenant id. The function returns the single
-- unexpired session that was asked for, joined to that session's own user.
-- Idempotent. No connection string is stored here.

CREATE OR REPLACE FUNCTION app_session_user(p_session_id uuid)
RETURNS TABLE (id uuid, user_id uuid, tenant_id uuid, expires_at timestamptz, phone text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM set_config('row_security', 'off', true);
  RETURN QUERY
  SELECT s.id, s.user_id, s.tenant_id, s.expires_at, u.phone
  FROM public.sessions AS s
  JOIN public.users AS u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
  WHERE s.id = p_session_id
    AND s.expires_at > pg_catalog.now()
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION app_session_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_session_user(uuid) TO shadow_app;
