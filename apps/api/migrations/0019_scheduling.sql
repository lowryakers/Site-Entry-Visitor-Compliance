-- Forward only, like every migration here. To undo it, a later migration would drop the three tables and two functions, and restore purge_expired_records from 0015; no code before this one reads them.
-- Appointment scheduling (decision 0047): a site's public booking page for
-- deliveries, pickups and visits, turned into the visit at check-in. Off by
-- default twice over: the server's SCHEDULING_ENABLED flag, and each site's
-- booking_settings.enabled.

-- One row per location: whether booking is on, its page link, and the rules.
CREATE TABLE booking_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  -- The booking page link. Printed on a poster, so the token is kept, like a
  -- QR code's (decision 0008); lookups go by hash.
  page_token text NOT NULL UNIQUE,
  page_token_hash text NOT NULL UNIQUE CHECK (page_token_hash ~ '^[0-9a-f]{64}$'),
  -- Trucks at once: deliveries and pickups share the doors; visits use none.
  doors int NOT NULL DEFAULT 1 CHECK (doors BETWEEN 1 AND 50),
  -- By weekday, Sunday = 0: null when closed, else {"open": "HH:MM", "close": "HH:MM"}.
  hours jsonb NOT NULL DEFAULT '[null, {"open": "08:00", "close": "16:00"}, {"open": "08:00", "close": "16:00"}, {"open": "08:00", "close": "16:00"}, {"open": "08:00", "close": "16:00"}, {"open": "08:00", "close": "16:00"}, null]'
    CHECK (jsonb_typeof(hours) = 'array' AND jsonb_array_length(hours) = 7),
  -- Length of each kind in minutes; 0 means the kind is not offered.
  minutes jsonb NOT NULL DEFAULT '{"delivery": 60, "pickup": 60, "visit": 30}'
    CHECK (jsonb_typeof(minutes) = 'object'),
  min_notice_minutes int NOT NULL DEFAULT 120 CHECK (min_notice_minutes BETWEEN 0 AND 10080),
  require_approval boolean NOT NULL DEFAULT false,
  address text CHECK (address IS NULL OR char_length(address) <= 300),
  -- {"en": "...", "es": "..."}: customer-written, English required, Spanish optional.
  instructions jsonb CHECK (
    instructions IS NULL OR (
      app.is_localized_text(instructions)
      AND char_length(instructions ->> 'en') <= 500
      AND (NOT instructions ? 'es' OR char_length(instructions ->> 'es') <= 500)
    )
  ),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, location_id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  CHECK (encode(sha256(convert_to(page_token, 'UTF8')), 'hex') = page_token_hash)
);
SELECT app.enable_tenant_rls('booking_settings');

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  location_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('delivery', 'pickup', 'visit')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('requested', 'booked', 'arrived', 'no_show', 'canceled')),
  door int CHECK (door IS NULL OR door >= 1),
  booker_name text NOT NULL CHECK (char_length(booker_name) BETWEEN 1 AND 120),
  booker_company text NOT NULL CHECK (char_length(booker_company) BETWEEN 1 AND 160),
  booker_email text NOT NULL CHECK (char_length(booker_email) <= 254),
  reference text CHECK (reference IS NULL OR char_length(reference) <= 80),
  language text NOT NULL CHECK (language IN ('en', 'es')),
  confirmation_code text NOT NULL CHECK (confirmation_code ~ '^[2-9A-HJ-NP-Z]{6}$'),
  -- Only hashes: the manage token (the booker's) and the details token (can
  -- be forwarded to a carrier) are shown once.
  manage_token_hash text NOT NULL UNIQUE CHECK (manage_token_hash ~ '^[0-9a-f]{64}$'),
  details_token_hash text NOT NULL UNIQUE CHECK (details_token_hash ~ '^[0-9a-f]{64}$'),
  driver_name text CHECK (driver_name IS NULL OR char_length(driver_name) <= 120),
  driver_phone text CHECK (driver_phone IS NULL OR char_length(driver_phone) <= 40),
  trailer text CHECK (trailer IS NULL OR char_length(trailer) <= 40),
  details_updated_at timestamptz,
  -- The visit it became at check-in. Visits never change (guard_visit_update),
  -- so the link lives here. When a visit is purged, only this column empties.
  visit_id uuid,
  arrived_at timestamptz,
  canceled_at timestamptz,
  canceled_by text CHECK (canceled_by IS NULL OR canceled_by IN ('booker', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, location_id, confirmation_code),
  FOREIGN KEY (org_id, location_id) REFERENCES locations (org_id, id),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id) ON DELETE SET NULL (visit_id),
  CHECK (ends_at > starts_at),
  CHECK (status <> 'arrived' OR arrived_at IS NOT NULL)
);
CREATE INDEX bookings_day ON bookings (org_id, location_id, starts_at);
CREATE INDEX bookings_open ON bookings (org_id, location_id, starts_at)
  WHERE status IN ('requested', 'booked', 'arrived');
-- One booking per visit.
CREATE UNIQUE INDEX bookings_visit ON bookings (org_id, visit_id) WHERE visit_id IS NOT NULL;
SELECT app.enable_tenant_rls('bookings');

-- A booking's bill of lading. A replacement is a new row; the newest is shown.
CREATE TABLE booking_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  booking_id uuid NOT NULL,
  -- Raster images and PDF only, by the file's own bytes; never SVG or HTML.
  content_type text NOT NULL
    CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 8388608),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, booking_id) REFERENCES bookings (org_id, id)
);
CREATE INDEX booking_files_booking ON booking_files (org_id, booking_id, uploaded_at DESC);
SELECT app.enable_tenant_rls('booking_files');
SELECT app.make_append_only('booking_files');

-- ── Cross-tenant functions (decision 0047) ──────────────────────────────────
-- A booking page and a booking link are opened before any org is known, like
-- a QR code (resolve_entry_point). Each answers one narrow question.

-- Which org and location does this live booking page belong to? Only while
-- the site has booking switched on.
CREATE FUNCTION app.resolve_booking_page(p_token_hash text)
  RETURNS TABLE (org_id uuid, location_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT s.org_id, s.location_id
    FROM public.booking_settings s
    WHERE s.page_token_hash = p_token_hash AND s.enabled
  $$;

-- Which booking does this link open, and with which power: 'manage' (the
-- booker's: reschedule, cancel) or 'details' (forwardable: driver and BOL)?
-- Only while the booking is open and its site has booking on, until 12 hours
-- after its slot: arrival, cancel or no-show ends both links with no extra column.
CREATE FUNCTION app.resolve_booking_token(p_token_hash text)
  RETURNS TABLE (org_id uuid, booking_id uuid, scope text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT b.org_id, b.id,
           CASE WHEN b.manage_token_hash = p_token_hash THEN 'manage' ELSE 'details' END
    FROM public.bookings b
    JOIN public.booking_settings s ON s.org_id = b.org_id AND s.location_id = b.location_id
    WHERE (b.manage_token_hash = p_token_hash OR b.details_token_hash = p_token_hash)
      AND s.enabled
      AND b.status IN ('requested', 'booked')
      AND now() < b.ends_at + interval '12 hours'
  $$;

GRANT SELECT (org_id, location_id, page_token_hash, enabled) ON booking_settings TO app_resolver;
GRANT SELECT (id, org_id, location_id, manage_token_hash, details_token_hash, status, ends_at)
  ON bookings TO app_resolver;
-- Grants first: once ownership moves, this role can no longer change them.
REVOKE EXECUTE ON FUNCTION app.resolve_booking_page(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_booking_page(text) TO app_runtime;
ALTER FUNCTION app.resolve_booking_page(text) OWNER TO app_resolver;
REVOKE EXECUTE ON FUNCTION app.resolve_booking_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_booking_token(text) TO app_runtime;
ALTER FUNCTION app.resolve_booking_token(text) OWNER TO app_resolver;

-- ── Retention (decisions 0021, 0047) ────────────────────────────────────────
-- The body from 0015, unchanged, plus the bookings ahead of the visits.
SET ROLE app_resolver;

CREATE OR REPLACE FUNCTION app.purge_expired_records()
  RETURNS int
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  removed int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('app.retention'));
  PERFORM set_config('app.retention_purge', 'on', true);

  -- Bookings (decision 0047), before the visits: one that never became a visit
  -- (canceled, no-show, never arrived) goes 90 days after its slot; one that
  -- did goes with the site's period. Their bills of lading go first.
  DELETE FROM public.booking_files f
   USING public.bookings b
   WHERE f.booking_id = b.id AND b.visit_id IS NULL
     AND b.starts_at < now() - interval '90 days';
  DELETE FROM public.bookings b
   WHERE b.visit_id IS NULL AND b.starts_at < now() - interval '90 days';
  DELETE FROM public.booking_files f
   USING public.bookings b, public.organizations o
   WHERE f.booking_id = b.id AND o.id = b.org_id AND b.visit_id IS NOT NULL
     AND b.starts_at < now() - make_interval(years => o.retention_years);
  DELETE FROM public.bookings b
   USING public.organizations o
   WHERE o.id = b.org_id AND b.visit_id IS NOT NULL
     AND b.starts_at < now() - make_interval(years => o.retention_years);

  -- Closed visits older than their site's period, unless a kept visit still
  -- relies on one of their signatures. Recomputed per statement: every delete
  -- below is idempotent. Coverage rows go first, then what they point at.
  DELETE FROM public.signature_reuses r
   WHERE r.visit_id IN (SELECT id FROM app.expired_visits());
  DELETE FROM public.roll_call_people rp
   WHERE rp.visit_id IN (SELECT id FROM app.expired_visits());
  DELETE FROM public.visit_documents vd
   WHERE vd.visit_id IN (SELECT id FROM app.expired_visits());
  DELETE FROM public.signatures s
   WHERE s.visit_id IN (SELECT id FROM app.expired_visits());
  DELETE FROM public.visits v
   WHERE v.id IN (SELECT id FROM app.expired_visits());
  GET DIAGNOSTICS removed = ROW_COUNT;

  -- Documents no remaining visit relied on, older than the site's period.
  DELETE FROM public.document_notices n
   WHERE n.document_id IN (SELECT id FROM app.stale_documents());
  DELETE FROM public.documents d
   WHERE d.id IN (SELECT id FROM app.stale_documents());

  -- Returning tokens no remaining visit was signed in with, older than the
  -- site's period. A phone still holding one simply signs as a new visitor.
  DELETE FROM public.returning_tokens t
   USING public.organizations o
   WHERE o.id = t.org_id
     AND t.created_at < now() - make_interval(years => o.retention_years)
     AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.returning_token_id = t.id);

  -- People with nothing left: no visits, no documents, no returning tokens.
  DELETE FROM public.people p
   WHERE NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.person_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.documents d WHERE d.person_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM public.returning_tokens t WHERE t.person_id = p.id);

  -- Roll calls past the period (their lists are gone with the visits).
  DELETE FROM public.roll_call_people rp
   USING public.roll_calls r, public.organizations o
   WHERE rp.roll_call_id = r.id AND o.id = r.org_id
     AND r.started_at < now() - make_interval(years => o.retention_years);
  DELETE FROM public.roll_calls r
   USING public.organizations o
   WHERE o.id = r.org_id AND r.finished_at IS NOT NULL
     AND r.started_at < now() - make_interval(years => o.retention_years);

  -- Audit entries made by visitors (they carry names) and by staff (exports,
  -- setting changes) expire with the site's period. System entries stay.
  DELETE FROM public.audit_log a
   USING public.organizations o
   WHERE o.id = a.org_id AND a.actor_type IN ('visitor', 'user')
     AND a.occurred_at < now() - make_interval(years => o.retention_years);

  -- Sent or failed emails are kept 90 days for troubleshooting, then go.
  DELETE FROM public.outbound_emails
   WHERE (sent_at IS NOT NULL OR failed_at IS NOT NULL)
     AND created_at < now() - interval '90 days';

  PERFORM set_config('app.retention_purge', 'off', true);
  RETURN removed;
END
$$;

RESET ROLE;
