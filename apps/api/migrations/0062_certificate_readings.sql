-- Reading a contractor's certificate of insurance (decision 0109).
--
-- certificate_readings: what was read off one file, for a person to check.
-- The reading starts the moment the file is chosen, while the person fills
-- in the date, so it can come before the document is stored, or after. It is
-- tied to the document by the file's own SHA-256, whichever comes first:
-- a document stored links the readings of the same bytes made in the last
-- day, and a reading made later links the newest document with those bytes.
-- A reading never tied to a document (the person chose another file, or never
-- signed in) is deleted after a day.
--
-- certificate_details: what a person confirmed, one row per confirmation,
-- never edited: the person who uploaded it (the contractor, or staff adding a
-- late file), or staff checking it later from the visit. Each value says
-- whether it was kept as read, corrected, or filled in where nothing was read.
-- The latest row is what is shown.
--
-- Neither changes a document: documents stay append-only, and a document's
-- expires_on is always the date the person gave with the file. Both go when
-- the document goes (retention, or the site's deletion): ON DELETE CASCADE.
-- Neither ever holds a screening answer (decision 0021).
--
-- No location_id: a document belongs to a person, not a location. Staff reach
-- a reading only through a document they can open (decision 0106).
--
-- Forward only. To undo it, a later migration drops the trigger, the two
-- functions and the two tables.

CREATE TABLE certificate_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  -- Null until a document with the same bytes is stored.
  document_id uuid,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- The validated reading (CertificateRead in @app/shared). Never the reply's
  -- text, never a screening answer.
  read jsonb NOT NULL CHECK (jsonb_typeof(read) = 'object'),
  read_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, document_id) REFERENCES documents (org_id, id) ON DELETE CASCADE
);
CREATE INDEX certificate_readings_document ON certificate_readings (org_id, document_id);
CREATE INDEX certificate_readings_unlinked ON certificate_readings (org_id, sha256)
  WHERE document_id IS NULL;
SELECT app.enable_tenant_rls('certificate_readings');

CREATE TABLE certificate_details (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  reading_id uuid NOT NULL,
  -- ConfirmedDetails in @app/shared: each value with read, corrected or filled_in.
  details jsonb NOT NULL CHECK (jsonb_typeof(details) = 'object'),
  confirmed_by text NOT NULL CHECK (confirmed_by IN ('uploader', 'staff')),
  -- The staff member; null for the person who uploaded it at sign-in or
  -- through a certificate link (staff adding a late file are named).
  user_id uuid,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (confirmed_by = 'uploader' OR user_id IS NOT NULL),
  FOREIGN KEY (org_id, reading_id) REFERENCES certificate_readings (org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, user_id) REFERENCES users (org_id, id)
);
CREATE INDEX certificate_details_reading ON certificate_details (org_id, reading_id, confirmed_at DESC);
SELECT app.enable_tenant_rls('certificate_details');

-- A document stored links the readings of its bytes. It runs as the role that
-- stored the document, inside that site's transaction, under its RLS.
CREATE FUNCTION app.link_certificate_readings() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  UPDATE public.certificate_readings
     SET document_id = NEW.id
   WHERE org_id = NEW.org_id
     AND sha256 = NEW.sha256
     AND document_id IS NULL
     AND read_at > now() - interval '1 day';
  RETURN NULL;
END
$$;
CREATE TRIGGER documents_link_readings AFTER INSERT ON documents
  FOR EACH ROW EXECUTE FUNCTION app.link_certificate_readings();

-- ── Readings never tied to a document: gone after a day ────────────────────
-- Every site at once, so a reviewed cross-tenant function. Returns a count.
GRANT SELECT (id, document_id, read_at), DELETE ON certificate_readings TO app_resolver;
SET ROLE app_resolver;
CREATE FUNCTION app.purge_unlinked_certificate_readings()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  removed int;
BEGIN
  WITH gone AS (
    DELETE FROM public.certificate_readings r
     WHERE r.document_id IS NULL
       AND r.read_at <= now() - interval '1 day'
    RETURNING 1)
  SELECT count(*) INTO removed FROM gone;
  RETURN removed;
END
$$;
-- Granted by its owner: a grant by anyone else does nothing.
REVOKE EXECUTE ON FUNCTION app.purge_unlinked_certificate_readings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_unlinked_certificate_readings() TO app_runtime;
RESET ROLE;
