-- Documents a visitor brings: for now, a contractor's certificate of insurance.
-- Uploaded at sign-in, kept as evidence (never edited), reused on later visits
-- while it is current, and flagged when it has expired (decision 0016).

-- Which documents a visitor type is asked for. A short fixed list of kinds,
-- so every kind has wording in both languages in the app, not in the data.
ALTER TABLE visitor_types
  ADD COLUMN documents text[] NOT NULL DEFAULT '{}'
    CHECK (documents <@ ARRAY['insurance']::text[]);

-- The documents this visit was asked for, as the visitor type stood then, so
-- a visit with none given still shows as missing them after the setting changes.
ALTER TABLE visits
  ADD COLUMN documents_required text[] NOT NULL DEFAULT '{}'
    CHECK (documents_required <@ ARRAY['insurance']::text[]);

-- What happens when a visitor's document has expired: 'warn' lets them in and
-- flags the visit for staff; 'block' stops sign-in, like a screening answer.
ALTER TABLE organizations
  ADD COLUMN expired_documents text NOT NULL DEFAULT 'warn'
    CHECK (expired_documents IN ('warn', 'block'));

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  person_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('insurance')),
  -- The last day it covers, as the visitor read it off the document.
  expires_on date NOT NULL,
  -- Raster images and PDF only, by the file's own bytes; never SVG or HTML.
  content_type text NOT NULL
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- Lets the visitor's own phone offer this document on the next visit. Only a
  -- hash is stored; the token itself is shown once.
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, person_id) REFERENCES people (org_id, id)
);
CREATE INDEX documents_person ON documents (org_id, person_id, kind, expires_on DESC);
CREATE INDEX documents_expiry ON documents (org_id, expires_on);
SELECT app.enable_tenant_rls('documents');
SELECT app.make_append_only('documents');

-- The documents a visit relied on, and whether each was current that day at
-- the site: the record of what was on file when the person came in.
CREATE TABLE visit_documents (
  org_id uuid NOT NULL REFERENCES organizations (id),
  visit_id uuid NOT NULL,
  document_id uuid NOT NULL,
  current boolean NOT NULL,
  PRIMARY KEY (visit_id, document_id),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id),
  FOREIGN KEY (org_id, document_id) REFERENCES documents (org_id, id)
);
CREATE INDEX visit_documents_document ON visit_documents (org_id, document_id);
SELECT app.enable_tenant_rls('visit_documents');
SELECT app.make_append_only('visit_documents');

-- Reminders already sent, so a document is reminded about once.
CREATE TABLE document_notices (
  org_id uuid NOT NULL REFERENCES organizations (id),
  document_id uuid NOT NULL,
  notice text NOT NULL CHECK (notice IN ('expiring')),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, notice),
  FOREIGN KEY (org_id, document_id) REFERENCES documents (org_id, id)
);
SELECT app.enable_tenant_rls('document_notices');
SELECT app.make_append_only('document_notices');

-- ── Reminders before a document expires ─────────────────────────────────────
-- Once a day is plenty; it runs hourly so a restart never skips a day. Every
-- site at once, so it is a reviewed cross-tenant function. It reads who and
-- when, never a file's contents.
--
-- A document is reminded about once, when it expires within p_days, if it is
-- the person's latest of its kind and they have visited in the past year (a
-- contractor who came once three years ago is not the site's concern). One
-- email per site lists them all, to each owner and admin.
CREATE FUNCTION app.queue_document_reminders(p_days int)
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  reminded int;
BEGIN
  -- Two API instances must not both remind about the same documents.
  PERFORM pg_advisory_xact_lock(hashtext('app.queue_document_reminders'));
  WITH due AS (
    SELECT d.org_id, d.id, d.expires_on, p.first_name, p.last_name, p.company
      FROM public.documents d
      JOIN public.people p ON p.id = d.person_id
     WHERE d.expires_on BETWEEN current_date AND current_date + p_days
       AND NOT EXISTS (
         SELECT 1 FROM public.documents newer
          WHERE newer.person_id = d.person_id AND newer.kind = d.kind
            AND newer.expires_on > d.expires_on)
       AND EXISTS (
         SELECT 1 FROM public.visits v
          WHERE v.person_id = d.person_id AND v.signed_in_at > now() - interval '365 days')
       AND NOT EXISTS (
         SELECT 1 FROM public.document_notices n
          WHERE n.document_id = d.id AND n.notice = 'expiring')
  ), noted AS (
    INSERT INTO public.document_notices (org_id, document_id, notice)
    SELECT org_id, id, 'expiring' FROM due
    RETURNING 1
  ), lists AS (
    SELECT org_id,
           jsonb_agg(jsonb_build_object(
             'name', first_name || ' ' || last_name,
             'company', company,
             'expiresOn', to_char(expires_on, 'YYYY-MM-DD'))
             ORDER BY expires_on, last_name, first_name) AS documents
      FROM due GROUP BY org_id
  ), queued AS (
    INSERT INTO public.outbound_emails (org_id, to_address, template, language, data)
    SELECT u.org_id, u.email, 'documents_expiring', 'en',
           jsonb_build_object('organizationName', o.name, 'documents', l.documents)
      FROM lists l
      JOIN public.organizations o ON o.id = l.org_id
      JOIN public.users u ON u.org_id = l.org_id
     WHERE u.role IN ('owner', 'admin') AND u.deactivated_at IS NULL
    RETURNING 1
  )
  SELECT count(*) INTO reminded FROM noted;
  RETURN reminded;
END
$$;

GRANT SELECT (id, org_id, person_id, kind, expires_on) ON documents TO app_resolver;
GRANT SELECT (id, first_name, last_name, company) ON people TO app_resolver;
GRANT SELECT, INSERT ON document_notices TO app_resolver;
GRANT INSERT ON outbound_emails TO app_resolver;
GRANT SELECT (role, name) ON users TO app_resolver;
-- Grants first: once ownership moves, this role can no longer change them.
REVOKE EXECUTE ON FUNCTION app.queue_document_reminders(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.queue_document_reminders(int) TO app_runtime;
ALTER FUNCTION app.queue_document_reminders(int) OWNER TO app_resolver;
