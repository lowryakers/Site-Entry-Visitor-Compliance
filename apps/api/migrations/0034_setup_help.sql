-- Forward only, like every migration here.
--
-- Setup help (decision 0074): Entrisa as a helper for 7 days, and the form a
-- site sends with "Want us to set this up?", kept 30 days.

-- ── The helper ──────────────────────────────────────────────────────────────
-- A team member an owner invited as "Entrisa": always the address in code
-- (COMPANY.email), always an admin, and only until this time. Set once, by the
-- invite; never cleared, so the helper's rows stay recognisable after it ends.
ALTER TABLE users ADD COLUMN helper_until timestamptz;
ALTER TABLE users ADD CONSTRAINT users_helper_is_admin
  CHECK (helper_until IS NULL OR role = 'admin');

-- Whatever a helper does is recorded as Entrisa's ('support'), not the site's
-- own people's: every audit entry written for that user, from any code, now or
-- added later, without each caller remembering. Runs as the inserting role
-- under its row-level security, so it only ever sees the same site's users.
CREATE FUNCTION app.mark_helper_audit() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NEW.actor_type = 'user' AND EXISTS (
       SELECT 1 FROM public.users u
        WHERE u.id::text = NEW.actor_id AND u.helper_until IS NOT NULL) THEN
    NEW.actor_type := 'support';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER audit_log_helper BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION app.mark_helper_audit();

-- The session lookup refuses a helper past its end, at the request itself,
-- whether or not the job below has run yet. It also returns the end, so the
-- API can check it against its own clock. Same signature as before (0004).
GRANT SELECT (helper_until) ON users TO app_resolver;
SET ROLE app_resolver;
DROP FUNCTION app.resolve_session(text);
CREATE FUNCTION app.resolve_session(p_token_hash text)
  RETURNS TABLE (org_id uuid, user_id uuid, session_id uuid, role text, helper_until timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.org_id, s.user_id, s.id, u.role, u.helper_until
    FROM public.sessions s JOIN public.users u ON u.id = s.user_id
    WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
      AND u.deactivated_at IS NULL
      AND (u.helper_until IS NULL OR u.helper_until > now())
  $$;
REVOKE EXECUTE ON FUNCTION app.resolve_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_session(text) TO app_runtime;
RESET ROLE;

-- ── The form sent with "Want us to set this up?" ────────────────────────────
-- A photo or PDF of the sign-in form the site uses today. Owners and admins
-- see it (the helper is an admin). Deleted, row and file, 30 days after it was
-- uploaded. In the bucket where there is one (decision 0058), else in
-- Postgres: one or the other, never both.
CREATE TABLE setup_forms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  original_filename text NOT NULL
    CHECK (length(btrim(original_filename)) BETWEEN 1 AND 255
           AND original_filename !~ '[\x00-\x1f\x7f/\\]'),
  content_type text NOT NULL
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  data bytea CHECK (data IS NULL OR octet_length(data) = size_bytes),
  storage_key text UNIQUE CHECK (
    storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  uploaded_by uuid NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, uploaded_by) REFERENCES users (org_id, id),
  CHECK (num_nonnulls(data, storage_key) = 1)
);
CREATE INDEX setup_forms_age ON setup_forms (uploaded_at);
SELECT app.enable_tenant_rls('setup_forms');

-- A form sent straight to the bucket goes through pending_uploads like every
-- other file (0027): scope 'setup', kind 'setup_form', no visit, booking or
-- expiry date. The verifier never leases one (it has no visit or booking); an
-- upload never named expires and its object is listed for deletion as before.
ALTER TABLE pending_uploads ADD COLUMN setup_form_id uuid;
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_scope_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_scope_check
  CHECK (scope IN ('entry', 'late', 'booking', 'setup'));
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_kind_check;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_kind_check
  CHECK (kind IN ('insurance', 'bill_of_lading', 'setup_form'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_setup_kind
  CHECK ((scope = 'setup') = (kind = 'setup_form'));
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_setup_by
  CHECK (scope <> 'setup' OR added_by IS NOT NULL);
-- Was: scope = 'booking' OR expires_on IS NOT NULL.
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_check3;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_expiry
  CHECK (scope IN ('booking', 'setup') OR expires_on IS NOT NULL);
-- Was: state <> 'attached' OR num_nonnulls(document_id, booking_file_id) = 1.
ALTER TABLE pending_uploads DROP CONSTRAINT pending_uploads_check5;
ALTER TABLE pending_uploads ADD CONSTRAINT pending_uploads_attached_to
  CHECK (state <> 'attached' OR num_nonnulls(document_id, booking_file_id, setup_form_id) = 1);

-- ── The job ─────────────────────────────────────────────────────────────────
-- Hourly (jobs.ts). One function for the three things setup help leaves behind:
--   1. a helper past its end is removed from the team, its sessions ended,
--      with a system entry in the audit log;
--   2. a form 30 days after upload is deleted, its bucket object listed for
--      deletion in the same statement, and the uploads that carried it go too;
--   3. the helper's own audit entries ('support') expire with the site's
--      period, as its people's ('user') do in app.purge_expired_records().
-- Its own function, so a later redefinition of the purge never drops it.
-- app_resolver already reads and deletes every table (default privileges) and
-- adds to audit_log and storage.deletions; these two updates are new.
GRANT UPDATE (deactivated_at) ON users TO app_resolver;
GRANT UPDATE (revoked_at) ON sessions TO app_resolver;
SET ROLE app_resolver;
CREATE FUNCTION app.end_setup_help()
  RETURNS TABLE (helpers_ended int, forms_deleted int)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  ended int;
  deleted int;
BEGIN
  WITH ended_helpers AS (
    UPDATE public.users u SET deactivated_at = now()
     WHERE u.helper_until IS NOT NULL AND u.helper_until <= now()
       AND u.deactivated_at IS NULL
    RETURNING u.org_id, u.id),
  revoked AS (
    UPDATE public.sessions s SET revoked_at = now()
      FROM ended_helpers h
     WHERE s.user_id = h.id AND s.revoked_at IS NULL
    RETURNING s.id),
  logged AS (
    INSERT INTO public.audit_log (org_id, actor_type, action, subject_type, subject_id, data)
    SELECT h.org_id, 'system', 'user.helper_ended', 'user', h.id::text, '{}'::jsonb
      FROM ended_helpers h
    RETURNING 1)
  SELECT count(*) INTO ended FROM logged;

  WITH gone AS (
    DELETE FROM public.setup_forms f
     WHERE f.uploaded_at <= now() - interval '30 days'
    RETURNING f.id, f.storage_key),
  listed AS (
    INSERT INTO storage.deletions (storage_key)
    SELECT storage_key FROM gone WHERE storage_key IS NOT NULL
    RETURNING 1)
  SELECT count(*) INTO deleted FROM gone;
  -- The uploads that carried a form, and any never named, 30 days on. An
  -- attached one's object was listed when it was copied; an open one's here.
  WITH gone AS (
    DELETE FROM public.pending_uploads p
     WHERE p.scope = 'setup' AND p.created_at <= now() - interval '30 days'
    RETURNING CASE WHEN p.state IN ('issued', 'uploaded') THEN p.storage_key END AS storage_key)
  INSERT INTO storage.deletions (storage_key)
  SELECT storage_key FROM gone WHERE storage_key IS NOT NULL;

  PERFORM set_config('app.retention_purge', 'on', true);
  DELETE FROM public.audit_log a
   USING public.organizations o
   WHERE o.id = a.org_id AND a.actor_type = 'support'
     AND a.occurred_at < now() - make_interval(years => o.retention_years);
  PERFORM set_config('app.retention_purge', 'off', true);

  helpers_ended := ended;
  forms_deleted := deleted;
  RETURN NEXT;
END
$$;
REVOKE EXECUTE ON FUNCTION app.end_setup_help() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.end_setup_help() TO app_runtime;
RESET ROLE;
