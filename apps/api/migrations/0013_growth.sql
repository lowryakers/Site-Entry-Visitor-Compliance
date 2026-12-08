-- Lead follow-up, version 1 (decision 0023). Clinker's own prospects live in
-- their own schema, `growth`: `public` holds customers' (tenant) tables only.
--
-- Numbered 0013: 0012 is taken by the retention follow-up (decision 0021,
-- owner's decisions of December 7), written before this and merging first.

CREATE SCHEMA growth;
REVOKE ALL ON SCHEMA growth FROM PUBLIC;
GRANT USAGE ON SCHEMA growth TO app_runtime;

-- ── Leads ───────────────────────────────────────────────────────────────────
-- One per address. org_id has no foreign key: deleting a site (retention)
-- never touches the lead, and the lead never holds the site's data.
CREATE TABLE growth.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  email text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
  language text NOT NULL CHECK (language IN ('en', 'es')),
  timezone text NOT NULL CHECK (length(timezone) BETWEEN 1 AND 64),
  company text NOT NULL CHECK (length(btrim(company)) BETWEEN 1 AND 200),
  -- Kept only with consent to text, and only US and Canadian numbers.
  phone_e164 text CHECK (phone_e164 ~ '^\+1[2-9][0-9]{2}[2-9][0-9]{6}$'),
  sms_consent_at timestamptz,
  sms_consent_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'stopped')),
  stop_reason text CHECK (
    stop_reason IN ('replied', 'paid', 'unsubscribed', 'bounced', 'complaint', 'manual')
  ),
  replied_at timestamptz,
  CHECK ((phone_e164 IS NULL) = (sms_consent_at IS NULL)),
  CHECK ((sms_consent_at IS NULL) = (sms_consent_version IS NULL)),
  CHECK ((status = 'stopped') = (stop_reason IS NOT NULL))
);
CREATE INDEX leads_org ON growth.leads (org_id);
CREATE INDEX leads_created ON growth.leads (created_at);

-- ── What is scheduled ───────────────────────────────────────────────────────
-- One row per lead and touch. Claimed with FOR UPDATE SKIP LOCKED, so several
-- instances never send the same touch twice.
CREATE TABLE growth.touches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES growth.leads (id) ON DELETE CASCADE,
  key text NOT NULL CHECK (key IN ('V1-E1', 'V1-E2', 'V1-E3', 'V1-E4', 'V1-E5', 'V1-SMS1')),
  channel text NOT NULL CHECK (channel IN ('email', 'sms')),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'claimed', 'sent', 'skipped', 'canceled')),
  skip_reason text,
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  sent_at timestamptz,
  UNIQUE (lead_id, key)
);
CREATE INDEX touches_due ON growth.touches (due_at) WHERE status = 'pending';

-- ── What happened ───────────────────────────────────────────────────────────
-- Append-only: how we know what was sent, skipped or stopped. lead_id has no
-- foreign key so the record outlives a lead's deleted personal data. It holds
-- no address, name or phone number.
CREATE TABLE growth.lead_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  type text NOT NULL CHECK (type IN (
    'lead_created', 'email_sent', 'email_skipped', 'sms_sent', 'sms_skipped',
    'unsubscribed', 'replied', 'stopped', 'send_failed'
  )),
  touch text,
  channel text CHECK (channel IN ('email', 'sms')),
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  dry_run boolean NOT NULL DEFAULT false
);
CREATE INDEX lead_events_lead ON growth.lead_events (lead_id, at);
SELECT app.make_append_only('growth.lead_events');

-- ── Never contact again ─────────────────────────────────────────────────────
-- A sha256 of the lowercased address or the E.164 number: survives a lead's
-- deleted personal data, so an unsubscribed address is never emailed again.
CREATE TABLE growth.suppressions (
  kind text NOT NULL CHECK (kind IN ('email', 'phone')),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
  reason text NOT NULL CHECK (
    reason IN ('unsubscribed', 'bounced', 'complaint', 'sms_stop', 'manual')
  ),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, hash)
);

-- Row privileges only; on the events record, add and read.
GRANT SELECT, INSERT, UPDATE, DELETE ON growth.leads, growth.touches, growth.suppressions
  TO app_runtime;
GRANT SELECT, INSERT ON growth.lead_events TO app_runtime;

-- ── The one cross-tenant read ───────────────────────────────────────────────
-- For the sites asked about: where the owner is in getting started. Nothing
-- else: no names, no visits, no addresses.
CREATE FUNCTION app.growth_lead_signals(p_orgs uuid[])
  RETURNS TABLE (
    org_id uuid,
    confirmed_at timestamptz,
    trial_started_at timestamptz,
    trial_end timestamptz,
    status text,
    cancel_at_period_end boolean,
    first_visitor_at timestamptz
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $f$
    SELECT o.id,
           (SELECT min(t.used_at)
              FROM public.login_tokens t
              JOIN public.users u ON u.id = t.user_id AND u.org_id = t.org_id
             WHERE t.org_id = o.id AND u.role = 'owner'),
           CASE WHEN s.trial_end IS NOT NULL THEN
             (SELECT min(b.received_at) FROM public.billing_events b WHERE b.org_id = o.id)
           END,
           s.trial_end,
           s.status,
           coalesce(s.cancel_at_period_end, false),
           (SELECT min(v.signed_in_at) FROM public.visits v WHERE v.org_id = o.id)
      FROM public.organizations o
      LEFT JOIN public.subscriptions s ON s.org_id = o.id
     WHERE o.id = ANY (p_orgs)
  $f$;

REVOKE EXECUTE ON FUNCTION app.growth_lead_signals(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.growth_lead_signals(uuid[]) TO app_runtime;
ALTER FUNCTION app.growth_lead_signals(uuid[]) OWNER TO app_resolver;
