-- Staff accounts, emailed sign-in links, sessions, outgoing email, and
-- automatic sign-out of visits nobody closed.

-- ── Staff ───────────────────────────────────────────────────────────────────
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  email text NOT NULL CHECK (email = lower(btrim(email)) AND email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' AND length(email) <= 254),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  deactivated_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (org_id, email)
);
SELECT app.enable_tenant_rls('users');

-- A sign-in link: single use, short-lived, stored only as a hash.
CREATE TABLE login_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  user_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  UNIQUE (org_id, id),
  CHECK (expires_at > created_at),
  FOREIGN KEY (org_id, user_id) REFERENCES users (org_id, id)
);
SELECT app.enable_tenant_rls('login_tokens');

-- A signed-in browser. The cookie holds the token; only its hash is stored.
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  user_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  UNIQUE (org_id, id),
  CHECK (expires_at > created_at),
  FOREIGN KEY (org_id, user_id) REFERENCES users (org_id, id)
);
SELECT app.enable_tenant_rls('sessions');

-- ── Outgoing email ──────────────────────────────────────────────────────────
-- Written in the same transaction as the change that causes it, so an email is
-- never lost to a crash between "saved" and "sent", and never sent for a
-- change that rolled back. A dispatcher sends and retries.
CREATE TABLE outbound_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  to_address text NOT NULL CHECK (length(to_address) <= 254),
  template text NOT NULL CHECK (template ~ '^[a-z][a-z0-9_]{0,39}$'),
  language text NOT NULL CHECK (language IN ('en', 'es')),
  -- What the template needs. Cleared once sent: it can hold a sign-in link.
  data jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(data) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  failed_at timestamptz,
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 1000),
  UNIQUE (org_id, id),
  CHECK (sent_at IS NULL OR failed_at IS NULL)
);
CREATE INDEX outbound_emails_due ON outbound_emails (next_attempt_at)
  WHERE sent_at IS NULL AND failed_at IS NULL;
SELECT app.enable_tenant_rls('outbound_emails');

-- ── Locations and entry points ──────────────────────────────────────────────
-- A visit still open this many hours after sign-in is closed automatically,
-- and recorded as 'auto': the time is when the record closed, not when the
-- person left.
ALTER TABLE locations
  ADD COLUMN auto_sign_out_hours int NOT NULL DEFAULT 12 CHECK (auto_sign_out_hours BETWEEN 1 AND 48);

-- The QR token itself, kept so a site can reprint its poster (decision 0008).
-- Lookups still go by hash. NULL only for entry points created before this.
ALTER TABLE entry_points
  ADD COLUMN token text UNIQUE
  CHECK (token IS NULL OR encode(sha256(convert_to(token, 'UTF8')), 'hex') = token_hash);

-- ── Cross-tenant functions (decision 0005) ──────────────────────────────────
-- Each answers one narrow question that must be answered before an org is
-- known, or that the system asks of every org. Owned by app_resolver.

GRANT SELECT (id, name) ON organizations TO app_resolver;
GRANT SELECT (id, org_id, email, deactivated_at) ON users TO app_resolver;
GRANT SELECT (org_id, user_id, token_hash, expires_at, used_at) ON login_tokens TO app_resolver;
GRANT SELECT (id, org_id, user_id, token_hash, expires_at, revoked_at) ON sessions TO app_resolver;
GRANT SELECT, UPDATE ON outbound_emails TO app_resolver;
GRANT SELECT (id, auto_sign_out_hours) ON locations TO app_resolver;
GRANT SELECT, UPDATE ON visits TO app_resolver;
GRANT INSERT ON audit_log TO app_resolver;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO app_resolver;

-- Who has an active account with this email, at which orgs. Used only to send
-- each of them a sign-in link; the caller never learns whether there were any.
CREATE FUNCTION app.find_login_accounts(p_email text)
  RETURNS TABLE (org_id uuid, user_id uuid, org_name text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT u.org_id, u.id, o.name
    FROM public.users u JOIN public.organizations o ON o.id = u.org_id
    WHERE u.email = lower(btrim(p_email)) AND u.deactivated_at IS NULL
  $$;

-- The org and user of an unused, unexpired sign-in link.
CREATE FUNCTION app.resolve_login_token(p_token_hash text)
  RETURNS TABLE (org_id uuid, user_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT t.org_id, t.user_id
    FROM public.login_tokens t JOIN public.users u ON u.id = t.user_id
    WHERE t.token_hash = p_token_hash AND t.used_at IS NULL AND t.expires_at > now()
      AND u.deactivated_at IS NULL
  $$;

-- The org, user and session behind a session cookie, if it is still good.
CREATE FUNCTION app.resolve_session(p_token_hash text)
  RETURNS TABLE (org_id uuid, user_id uuid, session_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.org_id, s.user_id, s.id
    FROM public.sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
      AND u.deactivated_at IS NULL
  $$;

-- Takes up to p_limit due emails for sending. Each claim counts as an attempt
-- and pushes the next attempt back, so a dispatcher that dies mid-send does
-- not lose the email, and two dispatchers never send the same one at once.
CREATE FUNCTION app.claim_outbound_emails(p_limit int)
  RETURNS SETOF public.outbound_emails
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.outbound_emails e
       SET attempts = e.attempts + 1,
           next_attempt_at = now() + make_interval(mins => power(2, e.attempts)::int)
     WHERE e.id IN (
       SELECT id FROM public.outbound_emails
        WHERE sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT p_limit
        FOR UPDATE SKIP LOCKED)
    RETURNING e.*
  $$;

-- Records the outcome of a send. Success clears the message data; after the
-- fifth failure the email is given up on, with its last error kept.
CREATE FUNCTION app.finish_outbound_email(p_id uuid, p_error text)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.outbound_emails
       SET sent_at = CASE WHEN p_error IS NULL THEN now() END,
           data = CASE WHEN p_error IS NULL THEN '{}'::jsonb ELSE data END,
           last_error = left(p_error, 1000),
           failed_at = CASE WHEN p_error IS NOT NULL AND attempts >= 5 THEN now() END
     WHERE id = p_id AND sent_at IS NULL AND failed_at IS NULL
  $$;

-- Closes every visit, at every site, that has been open longer than its
-- location allows, recording each as 'auto'. Returns how many it closed.
CREATE FUNCTION app.close_stale_visits()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  closed int;
BEGIN
  WITH stale AS (
    UPDATE public.visits v
       SET signed_out_at = now(), signed_out_method = 'auto'
      FROM public.locations l
     WHERE l.id = v.location_id
       AND v.signed_out_at IS NULL
       AND v.signed_in_at <= now() - make_interval(hours => l.auto_sign_out_hours)
    RETURNING v.org_id, v.id
  ), logged AS (
    INSERT INTO public.audit_log (org_id, actor_type, action, subject_type, subject_id, data)
    SELECT org_id, 'system', 'visit.signed_out', 'visit', id::text, '{"method":"auto"}'::jsonb
    FROM stale
    RETURNING 1
  )
  SELECT count(*) INTO closed FROM logged;
  RETURN closed;
END
$$;

-- Grants first: once ownership moves, this role can no longer change them.
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app.find_login_accounts(text)',
    'app.resolve_login_token(text)',
    'app.resolve_session(text)',
    'app.claim_outbound_emails(int)',
    'app.finish_outbound_email(uuid, text)',
    'app.close_stale_visits()'
  ] LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO app_runtime', f);
    EXECUTE format('ALTER FUNCTION %s OWNER TO app_resolver', f);
  END LOOP;
END
$$;
