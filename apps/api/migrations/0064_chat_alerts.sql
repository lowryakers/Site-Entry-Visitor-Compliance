-- Forward only, like every migration here. To undo it, a later migration
-- drops the three tables and restores 0003's app.finish_outbound_email.
--
-- Chat host alerts (decision 0113). A site connects a Slack channel (one
-- click), a Microsoft Teams channel or a Google Chat space (a pasted webhook
-- address), and each host alert email is repeated there. Email stays the
-- baseline: nothing here delays, blocks or changes an email.
--
-- - One connection per service per site. Its address is a secret (whoever
--   holds it can post to the channel), so it is stored encrypted
--   (AES-256-GCM under CHAT_ALERTS_KEY, bound to the site and connection), and
--   only its host is kept in the clear, for Setup and the audit log.
-- - queueHostAlert (apps/api/src/domain/hosts.ts) queues one delivery per
--   working connection in the same transaction as the host alert email, and
--   points it at that email's row. The queue holds no personal data of its
--   own: the message is built when it is sent, from that email's data and an
--   allowlist. A stopped visitor has no visit, so the email row, not the
--   visit, is what a delivery hangs off.
-- - An email's data is cleared once it is sent (0003). It is now kept until
--   the chat deliveries that repeat it are finished; the claim below clears it
--   as soon as they are. A delivery goes with its email (ON DELETE CASCADE),
--   so retention and site deletion need nothing new.
-- - The demo site never queues one (its emails are dropped before they are
--   stored, decision 0049), is never claimed, and is never sent to.

-- ── Connections ─────────────────────────────────────────────────────────────
CREATE TABLE chat_connections (
  -- Made by the API, so the encrypted address can be bound to this row.
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations (id),
  service text NOT NULL CHECK (service IN ('slack', 'teams', 'google_chat')),
  -- 'v1.<iv>.<tag>.<ciphertext>', base64url. Never the address itself.
  url_ciphertext text NOT NULL
    CHECK (url_ciphertext ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  -- The address's host, never its path or query (where the token is).
  url_host text NOT NULL CHECK (url_host ~ '^[a-z0-9.-]{1,253}(:[0-9]{1,5})?$'),
  -- Slack only: the channel and workspace it posts to, as Slack named them.
  channel text CHECK (length(channel) BETWEEN 1 AND 200 AND channel !~ '[\x00-\x1f\x7f]'),
  workspace text CHECK (length(workspace) BETWEEN 1 AND 200 AND workspace !~ '[\x00-\x1f\x7f]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  -- Disconnected, or replaced by a new one.
  disabled_at timestamptz,
  -- The service said the address is gone for good (404 or 410): nothing more
  -- is queued for it until the site connects again.
  needs_reconnect_at timestamptz,
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, created_by) REFERENCES users (org_id, id)
);
CREATE UNIQUE INDEX chat_connections_one_per_service ON chat_connections (org_id, service)
  WHERE disabled_at IS NULL;
SELECT app.enable_tenant_rls('chat_connections');

-- ── The Slack round trip ────────────────────────────────────────────────────
-- "Connect Slack" leaves for Slack with a random state; only its hash is
-- kept. It belongs to the person who started it, is used once, and lasts ten
-- minutes.
CREATE TABLE chat_oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  user_id uuid NOT NULL,
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  UNIQUE (org_id, id),
  CHECK (expires_at > created_at),
  FOREIGN KEY (org_id, user_id) REFERENCES users (org_id, id)
);
SELECT app.enable_tenant_rls('chat_oauth_states');

-- ── The outbox ──────────────────────────────────────────────────────────────
-- A row says which connection gets which host alert (or a test message).
-- What is sent is worked out when it is sent, and never stored.
CREATE TABLE chat_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations (id),
  connection_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('alert', 'test')),
  -- The host alert email this repeats. Null for a test message.
  email_id uuid,
  -- A test message's language (an alert's is its email's).
  language text CHECK (language IN ('en', 'es')),
  created_at timestamptz NOT NULL DEFAULT now(),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  -- The service's HTTP status, when it answered. Never its body.
  response_code int CHECK (response_code IS NULL OR response_code BETWEEN 100 AND 599),
  -- Why the last attempt failed, as one of a few words of ours.
  last_error text CHECK (last_error IS NULL OR last_error IN (
    'status', 'timeout', 'connection', 'address_refused', 'removed', 'gone')),
  UNIQUE (org_id, id),
  CHECK (delivered_at IS NULL OR failed_at IS NULL),
  CHECK ((kind = 'alert' AND email_id IS NOT NULL AND language IS NULL)
      OR (kind = 'test' AND email_id IS NULL AND language IS NOT NULL)),
  FOREIGN KEY (org_id, connection_id) REFERENCES chat_connections (org_id, id),
  FOREIGN KEY (org_id, email_id) REFERENCES outbound_emails (org_id, id) ON DELETE CASCADE
);
CREATE INDEX chat_deliveries_due ON chat_deliveries (next_attempt_at)
  WHERE delivered_at IS NULL AND failed_at IS NULL;
CREATE INDEX chat_deliveries_recent ON chat_deliveries (org_id, created_at DESC);
CREATE INDEX chat_deliveries_email ON chat_deliveries (email_id) WHERE email_id IS NOT NULL;
CREATE INDEX chat_deliveries_connection ON chat_deliveries (org_id, connection_id);
SELECT app.enable_tenant_rls('chat_deliveries');

-- Sent emails whose data is still kept for a chat delivery: a short list,
-- read by the claim below.
CREATE INDEX outbound_emails_kept_for_chat ON outbound_emails (id)
  WHERE sent_at IS NOT NULL AND data <> '{}'::jsonb;

GRANT UPDATE ON chat_deliveries TO app_resolver;

SET ROLE app_resolver;

-- 0003's finish, with one change: a sent email keeps its data while a chat
-- delivery that repeats it still waits. The claim below clears it after.
CREATE OR REPLACE FUNCTION app.finish_outbound_email(p_id uuid, p_error text)
  RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    UPDATE public.outbound_emails e
       SET sent_at = CASE WHEN p_error IS NULL THEN now() END,
           data = CASE WHEN p_error IS NULL AND NOT EXISTS (
                         SELECT 1 FROM public.chat_deliveries d
                          WHERE d.email_id = e.id
                            AND d.delivered_at IS NULL AND d.failed_at IS NULL)
                       THEN '{}'::jsonb ELSE e.data END,
           last_error = left(p_error, 1000),
           failed_at = CASE WHEN p_error IS NOT NULL AND e.attempts >= 5 THEN now() END
     WHERE e.id = p_id AND e.sent_at IS NULL AND e.failed_at IS NULL
  $$;

-- Takes up to p_limit due chat deliveries, at every site, for sending, as
-- app.claim_webhook_deliveries does (0036): each claim is an attempt and
-- pushes the next back (1, 2, 4 ... minutes, at most 2 hours apart); one
-- whose final attempt never finished is given up on; the demo site is never
-- claimed. First it clears the data of sent emails no chat delivery waits for
-- any more. Returns ids; the sender reads the rest as that site.
CREATE FUNCTION app.claim_chat_deliveries(p_limit int, p_max_attempts int)
  RETURNS TABLE (id uuid, org_id uuid, attempts int)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
#variable_conflict use_column
BEGIN
  UPDATE public.chat_deliveries d
     SET failed_at = now()
   WHERE d.delivered_at IS NULL AND d.failed_at IS NULL
     AND d.attempts >= p_max_attempts AND d.next_attempt_at <= now();
  UPDATE public.outbound_emails e
     SET data = '{}'::jsonb
   WHERE e.sent_at IS NOT NULL AND e.data <> '{}'::jsonb
     AND EXISTS (SELECT 1 FROM public.chat_deliveries d WHERE d.email_id = e.id)
     AND NOT EXISTS (
       SELECT 1 FROM public.chat_deliveries d
        WHERE d.email_id = e.id AND d.delivered_at IS NULL AND d.failed_at IS NULL);
  RETURN QUERY
  UPDATE public.chat_deliveries d
     SET attempts = d.attempts + 1,
         last_attempt_at = now(),
         next_attempt_at = now() + LEAST(make_interval(mins => power(2, d.attempts)::int),
                                         interval '2 hours')
   WHERE d.id IN (
     SELECT w.id FROM public.chat_deliveries w
      WHERE w.delivered_at IS NULL AND w.failed_at IS NULL AND w.next_attempt_at <= now()
        AND w.attempts < p_max_attempts
        AND NOT app.is_demo_organization(w.org_id)
      ORDER BY w.next_attempt_at
      LIMIT p_limit
      FOR UPDATE SKIP LOCKED)
  RETURNING d.id, d.org_id, d.attempts;
END
$$;

-- Granted by their owner (CREATE OR REPLACE keeps the finish's grants; restated).
REVOKE EXECUTE ON FUNCTION app.finish_outbound_email(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.finish_outbound_email(uuid, text) TO app_runtime;
REVOKE EXECUTE ON FUNCTION app.claim_chat_deliveries(int, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_chat_deliveries(int, int) TO app_runtime;
RESET ROLE;
