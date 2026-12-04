-- The visit loop: entry points, visitor types, agreements, people, visits and
-- signatures. Customer-authored text (names, questions, agreement wording) is
-- stored as localized jsonb: {"en": "...", "es": "..."}, English required.

CREATE FUNCTION app.is_localized_text(v jsonb) RETURNS boolean
  LANGUAGE sql IMMUTABLE
  -- COALESCE: a CHECK that evaluates to NULL passes, so a missing key must make
  -- this false, never NULL.
  AS $$
    SELECT COALESCE(
      jsonb_typeof(v) = 'object'
      AND jsonb_typeof(v -> 'en') = 'string'
      AND length(btrim(v ->> 'en')) > 0
      AND (NOT v ? 'es' OR jsonb_typeof(v -> 'es') = 'string')
      AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(v) k WHERE k NOT IN ('en', 'es')),
      false)
  $$;

-- ── Entry points ────────────────────────────────────────────────────────────
-- A QR poster or a kiosk tablet at a location. Its token is printed in the QR
-- code; only a hash is stored. Revoking one (a poster taken down, a tablet
-- lost) stops it working without touching any other.
CREATE TABLE entry_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('qr', 'kiosk')),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id)
);
SELECT app.enable_tenant_rls('entry_points');

-- ── Visitor types ───────────────────────────────────────────────────────────
-- Guest, contractor, driver... each with its own questions and agreements, all
-- behind one QR code. Questions are a validated array (see @app/shared).
CREATE TABLE visitor_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  name jsonb NOT NULL CHECK (app.is_localized_text(name)),
  questions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(questions) = 'array'),
  sort_order int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, key)
);
SELECT app.enable_tenant_rls('visitor_types');

-- ── Agreements ──────────────────────────────────────────────────────────────
-- The agreement itself is a name and a rule; its wording lives in revisions.
CREATE TABLE agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,39}$'),
  require_signature boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  UNIQUE (org_id, id),
  UNIQUE (org_id, key)
);
SELECT app.enable_tenant_rls('agreements');

-- The exact words, frozen. Re-issuing an agreement inserts the next revision;
-- the latest revision is the one offered. Nothing here is ever edited.
CREATE TABLE agreement_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  agreement_id uuid NOT NULL,
  revision int NOT NULL CHECK (revision >= 1),
  title jsonb NOT NULL CHECK (app.is_localized_text(title)),
  body jsonb NOT NULL CHECK (app.is_localized_text(body)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (agreement_id, revision),
  FOREIGN KEY (org_id, agreement_id) REFERENCES agreements (org_id, id),
  -- A Spanish title without Spanish wording (or the reverse) would show a
  -- visitor a document in two languages at once.
  CHECK ((title ? 'es') = (body ? 'es'))
);
SELECT app.enable_tenant_rls('agreement_revisions');
SELECT app.make_append_only('agreement_revisions');

-- What a visitor signs is the title and body in one language. Its hash is
-- computed here, from the stored words, never taken from a client.
CREATE FUNCTION app.revision_content_hash(title jsonb, body jsonb, language text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT
  AS $$
    SELECT encode(sha256(convert_to((title ->> language) || E'\n\n' || (body ->> language), 'UTF8')), 'hex')
  $$;

CREATE TABLE visitor_type_agreements (
  org_id uuid NOT NULL REFERENCES organizations (id),
  visitor_type_id uuid NOT NULL,
  agreement_id uuid NOT NULL,
  -- The order the visitor is shown them in: the site's choice, not alphabetical.
  position int NOT NULL CHECK (position >= 0),
  PRIMARY KEY (visitor_type_id, agreement_id),
  UNIQUE (visitor_type_id, position),
  FOREIGN KEY (org_id, visitor_type_id) REFERENCES visitor_types (org_id, id),
  FOREIGN KEY (org_id, agreement_id) REFERENCES agreements (org_id, id)
);
SELECT app.enable_tenant_rls('visitor_type_agreements');

-- ── People ──────────────────────────────────────────────────────────────────
-- A person who comes back. Matched on email when given, so a returning
-- contractor is one person with fifty visits, not fifty strangers.
CREATE TABLE people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  first_name text NOT NULL CHECK (length(btrim(first_name)) BETWEEN 1 AND 80),
  last_name text NOT NULL CHECK (length(btrim(last_name)) BETWEEN 1 AND 80),
  email text CHECK (email IS NULL OR length(email) <= 254),
  phone text CHECK (phone IS NULL OR length(phone) <= 40),
  company text CHECK (company IS NULL OR length(company) <= 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE UNIQUE INDEX people_org_email ON people (org_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX people_org_name ON people (org_id, lower(last_name), lower(first_name));
SELECT app.enable_tenant_rls('people');

-- ── Visits ──────────────────────────────────────────────────────────────────
CREATE TABLE visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  entry_point_id uuid NOT NULL,
  person_id uuid NOT NULL,
  visitor_type_id uuid NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'es')),
  host_name text CHECK (host_name IS NULL OR length(host_name) <= 120),
  -- The questions as they were asked, with the answers given: a snapshot, so a
  -- question reworded later does not change what this visitor was asked.
  answers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(answers) = 'array'),
  -- The visitor's phone pass. Only a hash is stored.
  pass_token_hash text NOT NULL UNIQUE CHECK (pass_token_hash ~ '^[0-9a-f]{64}$'),
  signed_in_at timestamptz NOT NULL DEFAULT now(),
  signed_out_at timestamptz,
  -- HOW a visit ended matters as much as when. 'self': the visitor signed out
  -- and we know when they left. 'host': staff closed it. 'replaced': they
  -- signed in again without signing out. 'auto': it timed out, and the time is
  -- when the record closed, NOT when the person left. (From ReadyDoc.)
  signed_out_method text CHECK (signed_out_method IN ('self', 'host', 'replaced', 'auto')),
  signed_out_by text CHECK (signed_out_by IS NULL OR length(signed_out_by) <= 120),
  UNIQUE (org_id, id),
  CHECK ((signed_out_at IS NULL) = (signed_out_method IS NULL)),
  CHECK (signed_out_at IS NULL OR signed_out_at >= signed_in_at),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, entry_point_id) REFERENCES entry_points (org_id, id),
  FOREIGN KEY (org_id, person_id) REFERENCES people (org_id, id),
  FOREIGN KEY (org_id, visitor_type_id) REFERENCES visitor_types (org_id, id)
);
CREATE INDEX visits_on_site ON visits (org_id, location_id) WHERE signed_out_at IS NULL;
CREATE INDEX visits_org_time ON visits (org_id, signed_in_at DESC);
CREATE INDEX visits_person ON visits (org_id, person_id, signed_in_at DESC);
SELECT app.enable_tenant_rls('visits');

-- A visit's sign-in facts never change. The only permitted update is closing
-- an open visit, once.
CREATE FUNCTION app.guard_visit_update() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF OLD.signed_out_at IS NOT NULL THEN
    RAISE EXCEPTION 'visit % is already closed', OLD.id USING ERRCODE = 'SEA02';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['signed_out_at', 'signed_out_method', 'signed_out_by'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['signed_out_at', 'signed_out_method', 'signed_out_by']) THEN
    RAISE EXCEPTION 'only the sign-out of visit % may change', OLD.id USING ERRCODE = 'SEA02';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER visits_guard BEFORE UPDATE ON visits
  FOR EACH ROW EXECUTE FUNCTION app.guard_visit_update();

-- ── Signatures ──────────────────────────────────────────────────────────────
CREATE TABLE signatures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  visit_id uuid NOT NULL,
  agreement_revision_id uuid NOT NULL,
  language text NOT NULL CHECK (language IN ('en', 'es')),
  -- Set by trigger from the stored wording; whatever a client sends is replaced.
  -- The check (evaluated after the trigger) fails the insert if it did not run.
  content_sha256 text NOT NULL DEFAULT '' CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  -- The typed name is the signature; a drawn mark is added when the visitor can
  -- draw one. 'typed' exists so that drawing is never the only way to sign.
  signed_name text NOT NULL CHECK (length(btrim(signed_name)) BETWEEN 1 AND 160),
  method text NOT NULL CHECK (method IN ('drawn', 'typed')),
  drawing_svg_path text CHECK (drawing_svg_path IS NULL OR length(drawing_svg_path) <= 100000),
  signed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (visit_id, agreement_revision_id),
  CHECK ((method = 'drawn') = (drawing_svg_path IS NOT NULL)),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id),
  FOREIGN KEY (org_id, agreement_revision_id) REFERENCES agreement_revisions (org_id, id)
);
CREATE INDEX signatures_visit ON signatures (org_id, visit_id);
SELECT app.enable_tenant_rls('signatures');
SELECT app.make_append_only('signatures');

CREATE FUNCTION app.set_signature_hash() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  r record;
BEGIN
  SELECT title, body INTO r FROM agreement_revisions WHERE id = NEW.agreement_revision_id;
  IF NOT FOUND OR NOT (r.body ? NEW.language) THEN
    RAISE EXCEPTION 'revision % has no % wording', NEW.agreement_revision_id, NEW.language
      USING ERRCODE = 'SEA03';
  END IF;
  NEW.content_sha256 := app.revision_content_hash(r.title, r.body, NEW.language);
  RETURN NEW;
END
$$;
CREATE TRIGGER signatures_hash BEFORE INSERT ON signatures
  FOR EACH ROW EXECUTE FUNCTION app.set_signature_hash();

-- ── Finding a customer from a QR code ───────────────────────────────────────
-- A visitor scanning a poster has no session, so the org is not known until the
-- token is looked up, and RLS hides every row until it is. This one narrow
-- function, owned by app_resolver (BYPASSRLS, NOLOGIN), answers exactly one
-- question: which org, location and entry point does this live token belong to?
CREATE FUNCTION app.resolve_entry_point(p_token_hash text)
  RETURNS TABLE (org_id uuid, location_id uuid, entry_point_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT e.org_id, e.location_id, e.id
    FROM public.entry_points e
    WHERE e.token_hash = p_token_hash AND e.revoked_at IS NULL
  $$;
GRANT USAGE ON SCHEMA public TO app_resolver;
GRANT USAGE, CREATE ON SCHEMA app TO app_resolver;
GRANT SELECT (org_id, location_id, id, token_hash, revoked_at) ON entry_points TO app_resolver;
-- Grants first: once ownership moves, this role can no longer change them.
REVOKE EXECUTE ON FUNCTION app.resolve_entry_point(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_entry_point(text) TO app_runtime;
ALTER FUNCTION app.resolve_entry_point(text) OWNER TO app_resolver;
