-- Files in a private bucket instead of Postgres (decision 0058).
--
-- Contractor certificates (documents) and bills of lading (booking_files) were
-- bytea, up to 8 MB each. From here a file lives in the bucket under a key of
-- <org_id>/<random uuid>, and the row keeps the key, the size and the sha256.
-- A row holds its bytes or a key, never both and never neither. Rows written
-- before this keep their bytes until the backfill moves them.
--
-- Forward only, like every migration here. Numbered 0027, after 0026 (records
-- from a previous system); 0028 replaces the purge functions.

-- ── Documents and bills of lading: a key instead of the bytes ──────────────
ALTER TABLE documents
  ADD COLUMN storage_key text UNIQUE,
  ADD COLUMN size_bytes int CHECK (size_bytes BETWEEN 1 AND 8388608),
  ALTER COLUMN data DROP NOT NULL,
  ADD CONSTRAINT documents_one_place CHECK (num_nonnulls(data, storage_key) = 1),
  -- The key names this row's own organization and nothing about the visitor.
  ADD CONSTRAINT documents_storage_key_form CHECK (
    storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  ADD CONSTRAINT documents_stored_size CHECK (storage_key IS NULL OR size_bytes IS NOT NULL);

ALTER TABLE booking_files
  ADD COLUMN storage_key text UNIQUE,
  ADD COLUMN size_bytes int CHECK (size_bytes BETWEEN 1 AND 8388608),
  ALTER COLUMN data DROP NOT NULL,
  ADD CONSTRAINT booking_files_one_place CHECK (num_nonnulls(data, storage_key) = 1),
  ADD CONSTRAINT booking_files_storage_key_form CHECK (
    storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  ADD CONSTRAINT booking_files_stored_size CHECK (storage_key IS NULL OR size_bytes IS NOT NULL);

-- ── The one permitted change to a document or bill of lading ───────────────
-- Both tables stay append-only. The single exception is the backfill's move:
-- bytes to null and key from null to a key in the same UPDATE, the size set to
-- the length of the bytes it replaces, every other column unchanged, run by
-- app.move_to_storage (as app_resolver, with app.storage_move on). The body is
-- 0011's, with only that branch added.
CREATE OR REPLACE FUNCTION app.forbid_mutation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP = 'DELETE'
     AND current_user = 'app_resolver'
     AND current_setting('app.retention_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  -- Nested on purpose: OLD.data exists only on these two tables.
  IF TG_OP = 'UPDATE'
     AND TG_TABLE_SCHEMA = 'public'
     AND TG_TABLE_NAME IN ('documents', 'booking_files')
     AND current_user = 'app_resolver'
     AND current_setting('app.storage_move', true) = 'on' THEN
    IF OLD.data IS NOT NULL AND NEW.data IS NULL
       AND OLD.storage_key IS NULL AND NEW.storage_key IS NOT NULL
       AND NEW.size_bytes IS NOT DISTINCT FROM octet_length(OLD.data)
       AND (to_jsonb(NEW) - ARRAY['data', 'storage_key', 'size_bytes'])
           = (to_jsonb(OLD) - ARRAY['data', 'storage_key', 'size_bytes']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'SEA01';
END
$$;

-- ── Files on their way to the bucket ────────────────────────────────────────
-- Issued when the browser asks to send a file (a signed PUT valid 10 minutes),
-- then confirmed by the API (size, type and the file's own first bytes) before
-- any document or bill of lading row is written. Not evidence: its state moves
-- issued -> uploaded -> attached, or to failed (linked to a visit or booking,
-- never arrived) or expired (never used). No foreign key to the document or
-- file it became, so the purge removes those exactly as before.
CREATE TABLE pending_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  -- entry: a visitor before sign-in; late: staff after sign-in (decision 0045);
  -- booking: a carrier's bill of lading (decision 0047).
  scope text NOT NULL CHECK (scope IN ('entry', 'late', 'booking')),
  kind text NOT NULL CHECK (kind IN ('insurance', 'bill_of_lading')),
  storage_key text NOT NULL UNIQUE CHECK (
    storage_key ~ ('^' || org_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
  ),
  content_type text NOT NULL
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes int NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
  -- Worked out by the browser over the bytes it sends.
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- The document's last day, as typed (entry and late only).
  expires_on date,
  visit_id uuid,
  booking_id uuid,
  added_by uuid,
  state text NOT NULL DEFAULT 'issued'
    CHECK (state IN ('issued', 'uploaded', 'attached', 'failed', 'expired')),
  -- When a sign-in, a late document or a booking first named it. From then a
  -- retry may not issue a new signed PUT for it.
  submitted_at timestamptz,
  -- Retries from the visitor's pass after sign-in, at most 5 a visit in an
  -- hour: the count in the current hour's window and when that window began.
  retries_in_window int NOT NULL DEFAULT 0 CHECK (retries_in_window >= 0),
  retry_window_started_at timestamptz,
  -- What it became, once attached. Ids only: no foreign key (see above).
  document_id uuid,
  booking_file_id uuid,
  -- The background verifier's lease: rows it holds are not taken again before this.
  next_check_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- When the signed PUT stops working; a retry issues a new one and moves it.
  expires_at timestamptz NOT NULL DEFAULT now() + interval '15 minutes',
  settled_at timestamptz,
  UNIQUE (org_id, id),
  CHECK ((scope = 'booking') = (kind = 'bill_of_lading')),
  CHECK (scope <> 'booking' OR booking_id IS NOT NULL),
  CHECK (scope = 'booking' OR expires_on IS NOT NULL),
  CHECK (scope <> 'late' OR (visit_id IS NOT NULL AND added_by IS NOT NULL)),
  CHECK (state <> 'attached' OR num_nonnulls(document_id, booking_file_id) = 1),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id),
  FOREIGN KEY (org_id, booking_id) REFERENCES bookings (org_id, id),
  FOREIGN KEY (org_id, added_by) REFERENCES users (org_id, id)
);
CREATE INDEX pending_uploads_visit ON pending_uploads (org_id, visit_id) WHERE visit_id IS NOT NULL;
CREATE INDEX pending_uploads_booking ON pending_uploads (org_id, booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX pending_uploads_open ON pending_uploads (next_check_at)
  WHERE state IN ('issued', 'uploaded');
CREATE INDEX pending_uploads_day ON pending_uploads (org_id, location_id, created_at);
SELECT app.enable_tenant_rls('pending_uploads');

-- ── Bookkeeping that is nobody's customer data ──────────────────────────────
-- In its own schema, like growth (decision 0023): `public` holds tenant tables
-- only, and deleting an organization must not delete the list of its objects
-- still to remove from the bucket.
CREATE SCHEMA storage;
REVOKE ALL ON SCHEMA storage FROM PUBLIC;
GRANT USAGE ON SCHEMA storage TO app_runtime, app_resolver;

-- Objects to delete from the bucket: written by the purge functions in the same
-- statement as the row they belonged to; a job deletes them and stamps the row.
CREATE TABLE storage.deletions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  storage_key text NOT NULL CHECK (length(storage_key) BETWEEN 1 AND 200),
  enqueued_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  -- The job's lease, so two instances never work the same row at once.
  claimed_until timestamptz
);
CREATE INDEX deletions_open ON storage.deletions (id) WHERE deleted_at IS NULL;
GRANT SELECT, UPDATE ON storage.deletions TO app_runtime;
GRANT INSERT ON storage.deletions TO app_runtime, app_resolver;

-- The backfill's place and pause switch (scripts/storage-backfill.ts): one row.
CREATE TABLE storage.backfill_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  cursor_table text CHECK (cursor_table IN ('documents', 'booking_files')),
  cursor_at timestamptz,
  cursor_id uuid,
  paused boolean NOT NULL DEFAULT false,
  scanned bigint NOT NULL DEFAULT 0,
  moved bigint NOT NULL DEFAULT 0,
  skipped bigint NOT NULL DEFAULT 0,
  failed bigint NOT NULL DEFAULT 0,
  bytes_moved bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON storage.backfill_state TO app_runtime;

-- One row per night the orphan sweep ran, so only one instance runs it.
CREATE TABLE storage.sweeps (
  night date PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  listed int,
  deleted int
);
GRANT SELECT, INSERT, UPDATE ON storage.sweeps TO app_runtime;

-- ── Cross-tenant functions (decision 0058) ─────────────────────────────────
-- Each answers one narrow question for a background job or the backfill. None
-- returns a file, a name or an email.
GRANT UPDATE (data, storage_key, size_bytes) ON documents, booking_files TO app_resolver;
GRANT UPDATE (state, settled_at, next_check_at, attempts) ON pending_uploads TO app_resolver;

-- The backfill's move: bytes out, key in, only if the sha256 is the row's.
-- Refuses a key that is not this row's organization's.
CREATE FUNCTION app.move_to_storage(p_table text, p_id uuid, p_key text, p_sha256 text)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  found_sha text;
  found_org uuid;
  moved int;
BEGIN
  IF p_table NOT IN ('documents', 'booking_files') THEN
    RAISE EXCEPTION 'move_to_storage: % is not a file table', p_table USING ERRCODE = '22023';
  END IF;
  EXECUTE format('SELECT sha256, org_id FROM public.%I WHERE id = $1 AND data IS NOT NULL', p_table)
    INTO found_sha, found_org USING p_id;
  IF found_sha IS NULL THEN
    RETURN false;  -- moved already, or no such row: nothing to do
  END IF;
  IF found_sha <> p_sha256 THEN
    RAISE EXCEPTION 'move_to_storage: sha256 does not match the row' USING ERRCODE = '22023';
  END IF;
  IF p_key IS NULL OR split_part(p_key, '/', 1) <> found_org::text THEN
    RAISE EXCEPTION 'move_to_storage: the key is not this organization''s' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('app.storage_move', 'on', true);
  EXECUTE format(
    'UPDATE public.%I SET storage_key = $2, size_bytes = octet_length(data), data = NULL
      WHERE id = $1 AND data IS NOT NULL AND storage_key IS NULL AND sha256 = $3', p_table)
    USING p_id, p_key, p_sha256;
  GET DIAGNOSTICS moved = ROW_COUNT;
  PERFORM set_config('app.storage_move', 'off', true);
  RETURN moved = 1;
END
$$;

-- What the backfill has left, a page at a time in (uploaded_at, id) order:
-- ids and sizes only, never the bytes.
CREATE FUNCTION app.storage_backfill_candidates(
  p_table text, p_after_at timestamptz, p_after_id uuid, p_limit int)
  RETURNS TABLE (org_id uuid, id uuid, uploaded_at timestamptz, size_bytes int)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF p_table NOT IN ('documents', 'booking_files') THEN
    RAISE EXCEPTION 'storage_backfill_candidates: % is not a file table', p_table USING ERRCODE = '22023';
  END IF;
  RETURN QUERY EXECUTE format(
    'SELECT org_id, id, uploaded_at, octet_length(data)::int FROM public.%I
      WHERE data IS NOT NULL AND ($1::timestamptz IS NULL OR (uploaded_at, id) > ($1, $2))
      ORDER BY uploaded_at, id LIMIT $3', p_table)
    USING p_after_at, p_after_id, least(greatest(p_limit, 1), 500);
END
$$;

-- The verifier's work (every minute): first settles what is overdue (30
-- minutes after issue, or after a retry's new link ran out): failed if a visit
-- or booking waits on it, expired if nothing does, and its object, if one ever
-- arrived, goes on the deletion list. Then leases up to p_limit uploads a visit
-- or booking waits on, so two instances never check the same one at once.
CREATE FUNCTION app.claim_pending_uploads(p_limit int)
  RETURNS TABLE (org_id uuid, id uuid)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  WITH overdue AS (
    UPDATE public.pending_uploads p
       SET state = CASE WHEN p.visit_id IS NULL AND p.booking_id IS NULL THEN 'expired' ELSE 'failed' END,
           settled_at = now()
     WHERE p.state IN ('issued', 'uploaded') AND p.expires_at < now() - interval '15 minutes'
    RETURNING p.storage_key)
  INSERT INTO storage.deletions (storage_key) SELECT storage_key FROM overdue;

  RETURN QUERY
  UPDATE public.pending_uploads p
     SET next_check_at = now() + interval '1 minute', attempts = p.attempts + 1
   WHERE p.id IN (
     SELECT q.id FROM public.pending_uploads q
      WHERE q.state IN ('issued', 'uploaded')
        AND (q.visit_id IS NOT NULL OR q.booking_id IS NOT NULL)
        AND q.next_check_at <= now()
      ORDER BY q.next_check_at
      LIMIT least(greatest(p_limit, 1), 100)
      FOR UPDATE SKIP LOCKED)
  RETURNING p.org_id, p.id;
END
$$;

-- For the storage monitor: how many uploads wait, and how many failed today.
CREATE FUNCTION app.storage_upload_counts()
  RETURNS TABLE (pending int, failed_24h int)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT
      (SELECT count(*) FROM public.pending_uploads
        WHERE state IN ('issued', 'uploaded')
          AND (visit_id IS NOT NULL OR booking_id IS NOT NULL))::int,
      (SELECT count(*) FROM public.pending_uploads
        WHERE state = 'failed' AND settled_at > now() - interval '24 hours')::int
  $$;

-- Grants first: once ownership moves, this role can no longer change them.
REVOKE EXECUTE ON FUNCTION app.move_to_storage(text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.move_to_storage(text, uuid, text, text) TO app_runtime;
ALTER FUNCTION app.move_to_storage(text, uuid, text, text) OWNER TO app_resolver;
REVOKE EXECUTE ON FUNCTION app.storage_backfill_candidates(text, timestamptz, uuid, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.storage_backfill_candidates(text, timestamptz, uuid, int) TO app_runtime;
ALTER FUNCTION app.storage_backfill_candidates(text, timestamptz, uuid, int) OWNER TO app_resolver;
REVOKE EXECUTE ON FUNCTION app.claim_pending_uploads(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_pending_uploads(int) TO app_runtime;
ALTER FUNCTION app.claim_pending_uploads(int) OWNER TO app_resolver;
REVOKE EXECUTE ON FUNCTION app.storage_upload_counts() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.storage_upload_counts() TO app_runtime;
ALTER FUNCTION app.storage_upload_counts() OWNER TO app_resolver;
