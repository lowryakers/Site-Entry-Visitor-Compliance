-- A signed webhook for sign-ins and sign-outs (decision 0069).
--
-- One address per site at a time. Its signing secret is stored encrypted
-- (AES-256-GCM, with a key that lives in the API's environment and nowhere else), because
-- signing needs it back. Each sign-in or sign-out queues one delivery, in the
-- same transaction as the visit change, through a trigger on visits, so every
-- way a visit opens or closes is covered (the QR page, staff, the automatic
-- sign-out, a repeat sign-in), including ones added later. A job sends and
-- retries. The queue holds no personal data: the payload is built when it is
-- sent, from an allowlist, and never stored.

CREATE TABLE webhook_endpoints (
  -- Made by the API, so the encrypted secret can be bound to this row.
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations (id),
  url text NOT NULL CHECK (url ~ '^https://' AND length(url) <= 2000),
  -- 'v1.<iv>.<tag>.<ciphertext>', base64url. Never the secret itself.
  secret_ciphertext text NOT NULL CHECK (secret_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  -- Removed, or replaced by a new one (a new secret means a new endpoint).
  disabled_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, created_by) REFERENCES users (org_id, id)
);
CREATE UNIQUE INDEX webhook_endpoints_one_active ON webhook_endpoints (org_id)
  WHERE disabled_at IS NULL;
SELECT app.enable_tenant_rls('webhook_endpoints');

-- The outbox. A row says which event happened to which visit; what is sent is
-- worked out when it is sent. Removed with its visit (retention), never kept
-- longer than the visit itself.
CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  endpoint_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('visit.signed_in', 'visit.signed_out')),
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  -- The receiver's HTTP status, when it answered. Never its body.
  response_code int CHECK (response_code IS NULL OR response_code BETWEEN 100 AND 599),
  -- Why the last attempt failed, as one of a few words of ours.
  last_error text CHECK (last_error IS NULL OR last_error IN (
    'status', 'timeout', 'connection', 'address_refused', 'removed')),
  UNIQUE (org_id, id),
  CHECK (delivered_at IS NULL OR failed_at IS NULL),
  FOREIGN KEY (org_id, endpoint_id) REFERENCES webhook_endpoints (org_id, id),
  FOREIGN KEY (org_id, visit_id) REFERENCES visits (org_id, id) ON DELETE CASCADE
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (next_attempt_at)
  WHERE delivered_at IS NULL AND failed_at IS NULL;
CREATE INDEX webhook_deliveries_recent ON webhook_deliveries (org_id, created_at DESC);
CREATE INDEX webhook_deliveries_visit ON webhook_deliveries (org_id, visit_id);
SELECT app.enable_tenant_rls('webhook_deliveries');

-- Queues a delivery when a visit opens or closes, at a site with an address.
-- Runs as whoever changed the visit: the API inside withTenant (row-level
-- security limits it to that site) or app.close_stale_visits() as
-- app_resolver. It filters on the visit's own org either way. The demo site
-- never queues one (decision 0049).
CREATE FUNCTION app.queue_visit_webhook() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  ev text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    ev := 'visit.signed_in';
  ELSIF OLD.signed_out_at IS NULL AND NEW.signed_out_at IS NOT NULL THEN
    ev := 'visit.signed_out';
  ELSE
    RETURN NULL;
  END IF;
  IF app.is_demo_organization(NEW.org_id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.webhook_deliveries (org_id, endpoint_id, visit_id, event)
  SELECT e.org_id, e.id, NEW.id, ev
    FROM public.webhook_endpoints e
   WHERE e.org_id = NEW.org_id AND e.disabled_at IS NULL;
  RETURN NULL;
END
$$;
REVOKE EXECUTE ON FUNCTION app.queue_visit_webhook() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.queue_visit_webhook() TO app_runtime, app_resolver;
CREATE TRIGGER visits_queue_webhook_in AFTER INSERT ON visits
  FOR EACH ROW EXECUTE FUNCTION app.queue_visit_webhook();
CREATE TRIGGER visits_queue_webhook_out AFTER UPDATE OF signed_out_at ON visits
  FOR EACH ROW EXECUTE FUNCTION app.queue_visit_webhook();

-- The automatic sign-out (app.close_stale_visits) closes visits as app_resolver.
GRANT SELECT (id, org_id, disabled_at) ON webhook_endpoints TO app_resolver;
GRANT SELECT, INSERT, UPDATE ON webhook_deliveries TO app_resolver;

-- Takes up to p_limit due deliveries, at every site, for sending. Each claim
-- counts as an attempt and pushes the next one back (1, 2, 4 ... minutes, at
-- most 2 hours apart), so a sender that dies mid-send loses nothing and two
-- senders never send the same delivery at once. A delivery whose last
-- attempt was its final one and never finished is given up on here. The demo
-- site is never claimed. Returns ids; the sender reads the rest as that
-- site, through withTenant.
CREATE FUNCTION app.claim_webhook_deliveries(p_limit int, p_max_attempts int)
  RETURNS TABLE (id uuid, org_id uuid, attempts int)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
#variable_conflict use_column
BEGIN
  UPDATE public.webhook_deliveries d
     SET failed_at = now()
   WHERE d.delivered_at IS NULL AND d.failed_at IS NULL
     AND d.attempts >= p_max_attempts AND d.next_attempt_at <= now();
  RETURN QUERY
  UPDATE public.webhook_deliveries d
     SET attempts = d.attempts + 1,
         last_attempt_at = now(),
         next_attempt_at = now() + LEAST(make_interval(mins => power(2, d.attempts)::int),
                                         interval '2 hours')
   WHERE d.id IN (
     SELECT w.id FROM public.webhook_deliveries w
      WHERE w.delivered_at IS NULL AND w.failed_at IS NULL AND w.next_attempt_at <= now()
        AND w.attempts < p_max_attempts
        AND NOT app.is_demo_organization(w.org_id)
      ORDER BY w.next_attempt_at
      LIMIT p_limit
      FOR UPDATE SKIP LOCKED)
  RETURNING d.id, d.org_id, d.attempts;
END
$$;

-- Grants first: once ownership moves, this role can no longer change them.
REVOKE EXECUTE ON FUNCTION app.claim_webhook_deliveries(int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_webhook_deliveries(int, int) TO app_runtime;
ALTER FUNCTION app.claim_webhook_deliveries(int, int) OWNER TO app_resolver;
