-- The session lookup also returns the user's role, so routes that need one
-- (editing the site's questions and agreements) check it once, centrally.

DROP FUNCTION app.resolve_session(text);

GRANT SELECT (role) ON users TO app_resolver;

CREATE FUNCTION app.resolve_session(p_token_hash text)
  RETURNS TABLE (org_id uuid, user_id uuid, session_id uuid, role text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.org_id, s.user_id, s.id, u.role
    FROM public.sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
      AND u.deactivated_at IS NULL
  $$;

-- Grants first: once ownership moves, this role can no longer change them.
REVOKE EXECUTE ON FUNCTION app.resolve_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_session(text) TO app_runtime;
ALTER FUNCTION app.resolve_session(text) OWNER TO app_resolver;
