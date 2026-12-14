-- Forward only, like every migration here.
--
-- Staff emails (decision 0078): a red note when a host alert fails, an email
-- to the owners when one is given up on, a weekly one-line summary to the
-- owners, and an opt-in daily on-site log to an address an owner types.

-- ── Which visit a host alert was for ────────────────────────────────────────
-- Set on a "visitor arrived" alert, so On site now can mark the visit whose
-- host was not told. No foreign key: the outbox and visits are purged on their
-- own schedules (0011, 0028), and a sent email outliving its visit is harmless.
ALTER TABLE outbound_emails ADD COLUMN visit_id uuid;
CREATE INDEX outbound_emails_visit ON outbound_emails (org_id, visit_id)
  WHERE visit_id IS NOT NULL;
-- The Hosts list and the weekly count read alerts by address and by time.
CREATE INDEX outbound_emails_host_alerts ON outbound_emails (org_id, to_address, created_at)
  WHERE template IN ('visitor_arrived', 'visitor_stopped');

-- ── The site's choices ──────────────────────────────────────────────────────
-- One row per site, written the first time an owner saves. No row reads as
-- the defaults: weekly summary on, no daily log, English.
CREATE TABLE staff_email_settings (
  org_id uuid PRIMARY KEY REFERENCES organizations (id),
  weekly_summary boolean NOT NULL DEFAULT true,
  -- Where the daily on-site log goes. Any address, inside the site's team or
  -- not: visitor names leave the account, so only an owner sets it, and every
  -- change is in the audit log.
  daily_log_to text CHECK (
    daily_log_to IS NULL OR (
      length(daily_log_to) <= 254 AND daily_log_to ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    )
  ),
  -- The language of the screen the owner saved from; the emails use it.
  language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'es')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_rls('staff_email_settings');

-- ── What has been sent ──────────────────────────────────────────────────────
-- One row per email the job queued, so each is queued once however many
-- instances run the job: the week (its Monday), the day, or the failed alert's
-- outbox id. Written in the same transaction as the email it stands for.
CREATE TABLE staff_email_runs (
  org_id uuid NOT NULL REFERENCES organizations (id),
  kind text NOT NULL CHECK (kind IN ('weekly', 'daily', 'alert_failed')),
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 64),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, kind, key)
);
CREATE INDEX staff_email_runs_age ON staff_email_runs (created_at);
SELECT app.enable_tenant_rls('staff_email_runs');

-- ── The job's one question across sites ─────────────────────────────────────
-- Hourly (jobs.ts): which site has which staff email due at p_now. Returns
-- ids, a kind, a key and the site's time zone, never a name or an address; the
-- API then writes each email inside that site's own tenant transaction.
--   weekly        Monday 07:00 or later in the site's zone, the summary on,
--                 the site older than that Monday, none queued for the week.
--   daily         06:00 or later, an address set, none queued for the day.
--   alert_failed  a host alert the outbox gave up on in the last 7 days,
--                 not yet told to the owners.
-- The demo site (decision 0049) is never one of them. Also drops its own
-- bookkeeping after 90 days.
SET ROLE app_resolver;
CREATE FUNCTION app.staff_emails_due(p_now timestamptz)
  RETURNS TABLE (org_id uuid, kind text, key text, timezone text)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  DELETE FROM public.staff_email_runs r WHERE r.created_at < p_now - interval '90 days';
  RETURN QUERY
  WITH sites AS (
    SELECT o.id AS org_id, o.created_at,
           (SELECT l.timezone FROM public.locations l
             WHERE l.org_id = o.id ORDER BY l.created_at, l.id LIMIT 1) AS tz
      FROM public.organizations o
     WHERE NOT o.is_demo
  ), local AS (
    SELECT s.org_id, s.created_at, s.tz, (p_now AT TIME ZONE s.tz) AS at,
           coalesce(st.weekly_summary, true) AS weekly, st.daily_log_to
      FROM sites s
      LEFT JOIN public.staff_email_settings st ON st.org_id = s.org_id
     WHERE s.tz IS NOT NULL
  ), weeks AS (
    SELECT l.org_id, l.tz, l.created_at, l.weekly, l.daily_log_to, l.at,
           date_trunc('week', l.at) AS monday, date_trunc('day', l.at) AS today
      FROM local l
  )
  SELECT w.org_id, 'weekly'::text, to_char(w.monday, 'YYYY-MM-DD'), w.tz
    FROM weeks w
   WHERE w.weekly
     AND w.at >= w.monday + interval '7 hours'
     AND w.created_at < (w.monday AT TIME ZONE w.tz)
     AND NOT EXISTS (
       SELECT 1 FROM public.staff_email_runs r
        WHERE r.org_id = w.org_id AND r.kind = 'weekly'
          AND r.key = to_char(w.monday, 'YYYY-MM-DD'))
  UNION ALL
  SELECT w.org_id, 'daily'::text, to_char(w.today, 'YYYY-MM-DD'), w.tz
    FROM weeks w
   WHERE w.daily_log_to IS NOT NULL
     AND w.at >= w.today + interval '6 hours'
     AND NOT EXISTS (
       SELECT 1 FROM public.staff_email_runs r
        WHERE r.org_id = w.org_id AND r.kind = 'daily'
          AND r.key = to_char(w.today, 'YYYY-MM-DD'))
  UNION ALL
  SELECT e.org_id, 'alert_failed'::text, e.id::text, s.tz
    FROM public.outbound_emails e
    JOIN sites s ON s.org_id = e.org_id
   WHERE e.template IN ('visitor_arrived', 'visitor_stopped')
     AND e.failed_at IS NOT NULL
     AND e.failed_at > p_now - interval '7 days'
     AND s.tz IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.staff_email_runs r
        WHERE r.org_id = e.org_id AND r.kind = 'alert_failed' AND r.key = e.id::text);
END
$$;
REVOKE EXECUTE ON FUNCTION app.staff_emails_due(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.staff_emails_due(timestamptz) TO app_runtime;
RESET ROLE;
