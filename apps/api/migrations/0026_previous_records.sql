-- Forward only, like every migration here.
--
-- Records from a site's previous system (decision 0060): files an owner or
-- admin uploads (the visitor log exported from paper scans, Lobbytrack, Envoy
-- and the like), kept with the site's own records. They are the site's own
-- copy of what came before Entrisa: Entrisa did not capture them and cannot
-- vouch for them, so they are never merged into visits, roll calls, counts or
-- the visit exports. The audit packet lists them, each with its SHA-256.
--
-- Stored like visitor documents (decision 0016): bytes in Postgres. CSV or PDF
-- only, by the file's own content; up to 25 MB.
CREATE TABLE previous_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  -- The site (location) the records are from.
  location_id uuid NOT NULL,
  -- The name it was uploaded with, shown and used for the download.
  original_filename text NOT NULL
    CHECK (length(btrim(original_filename)) BETWEEN 1 AND 255
           AND original_filename !~ '[\x00-\x1f\x7f/\\]'),
  content_type text NOT NULL CHECK (content_type IN ('text/csv', 'application/pdf')),
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 26214400),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- The bytes. Emptied when the file is deleted; the row stays as the record
  -- that it was there, until retention removes it.
  data bytea CHECK (data IS NULL OR octet_length(data) = size_bytes),
  uploaded_by uuid NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  -- The dates the records cover, as the owner entered them (both or neither).
  covered_from date,
  covered_to date,
  deleted_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, uploaded_by) REFERENCES users (org_id, id),
  CHECK ((covered_from IS NULL) = (covered_to IS NULL)),
  CHECK (covered_from IS NULL OR covered_from <= covered_to),
  -- A deleted file holds no bytes; a kept one always does.
  CHECK ((deleted_at IS NULL) = (data IS NOT NULL))
);
CREATE INDEX previous_records_org ON previous_records (org_id, uploaded_at DESC);
SELECT app.enable_tenant_rls('previous_records');

-- Retention (decision 0021): a file goes when its site's period has passed
-- since the last day it covers, or since it was uploaded if it gives no dates.
-- Its own function, called by the same nightly job right after
-- app.purge_expired_records(), so a later redefinition of that function never
-- drops this. Returns how many files were removed.
SET ROLE app_resolver;

CREATE FUNCTION app.purge_expired_previous_records()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  removed int;
BEGIN
  DELETE FROM public.previous_records r
   USING public.organizations o
   WHERE o.id = r.org_id
     AND coalesce(r.covered_to, (r.uploaded_at AT TIME ZONE 'UTC')::date)
         < (now() AT TIME ZONE 'UTC')::date - make_interval(years => o.retention_years);
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;

-- Granted by its owner: a grant by anyone else does nothing.
REVOKE EXECUTE ON FUNCTION app.purge_expired_previous_records() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purge_expired_previous_records() TO app_runtime;

RESET ROLE;
