-- Give a month, get a month (decision 0098): referral codes, who referred
-- whom, and the free-month credits made in Stripe.
--
-- Four tenant tables. A referral joins two customers, and each keeps its own
-- side of it, so neither ever reads the other's rows:
--
--   referral_codes   one per organization, made the first time an owner or
--                    admin opens Setup, Refer a plant. Unique across every
--                    customer: sign-up finds the referrer by it.
--   referrals        in the REFERRED organization: which organization referred
--                    it, by which code, and how it ended. One per organization,
--                    set at sign-up and never changed (its referrer and code
--                    cannot be updated: the API's role holds UPDATE only on the
--                    columns below that move).
--   referred_sites   in the REFERRING organization: a line per site it referred,
--                    with that site's progress and no name, email or id of it
--                    beyond the referral's id. What Setup shows the referrer,
--                    and what the yearly cap counts.
--   referral_credits in the CREDITED organization: each credit, failure and
--                    reversal in Stripe, as evidence (rows added, never edited,
--                    CLAUDE.md rule 2). One credit per referral and side, ever:
--                    a unique index, across every customer.
--
-- The referrer's id in referrals, and the referral's id in referred_sites and
-- referral_credits, point at another customer's rows, so they carry no foreign
-- key (a key between customers would ignore row-level security; the tenancy
-- invariant allows a key only inside one customer).
--
-- Forward only. To undo it, a later migration would drop the two functions and
-- the four tables.

CREATE TABLE referral_codes (
  org_id uuid PRIMARY KEY REFERENCES organizations (id),
  -- Eight characters, without look-alikes: no 0, O, 1, I or L.
  code text NOT NULL UNIQUE CHECK (code ~ '^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{8}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_rls('referral_codes');

CREATE TABLE referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The referred organization. One referrer per organization, ever.
  org_id uuid NOT NULL UNIQUE REFERENCES organizations (id),
  referrer_org_id uuid NOT NULL CHECK (referrer_org_id <> org_id),
  code text NOT NULL CHECK (code ~ '^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{8}$'),
  --   signed_up     attributed at sign-up; nothing decided yet.
  --   crediting     eligible, decided; a credit in Stripe is still to land.
  --   rewarded      every credit decided on has landed.
  --   not_eligible  refused (reason); no credit for either side.
  --   reversing     the referred site took the 60-day refund: unused credit
  --                 is being taken back.
  --   reversed      that is done.
  status text NOT NULL DEFAULT 'signed_up'
    CHECK (status IN ('signed_up', 'crediting', 'rewarded', 'not_eligible', 'reversing', 'reversed')),
  reason text CHECK (reason IN (
    'same_organization', 'demo', 'same_email', 'same_customer',
    'same_card', 'same_domain', 'refunded_before_reward')),
  -- What the referrer gets, decided once with the referred site's credit.
  referrer_outcome text CHECK (referrer_outcome IN ('credit', 'cap_reached', 'referrer_ended')),
  -- The first paid invoice that earned it (or the one the safety net found).
  invoice_id text CHECK (invoice_id ~ '^in_[A-Za-z0-9]+$'),
  -- The referred site's card, as Stripe fingerprints it (not a card number),
  -- for later comparisons. NULL when it could not be read.
  card_fingerprint text CHECK (length(card_fingerprint) <= 64),
  -- Whether the card check ran: 'compared', or why it was skipped (a
  -- fingerprint that could not be read: no card, another kind of method).
  card_check text CHECK (length(card_check) <= 100),
  -- Work still due on it, from the jobs loop, with backoff: a paid invoice not
  -- yet settled (signed_up), or a credit or reversal Stripe refused.
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'not_eligible') = (reason IS NOT NULL)),
  CHECK (status IN ('signed_up', 'not_eligible') OR referrer_outcome IS NOT NULL)
);
SELECT app.enable_tenant_rls('referrals');
CREATE INDEX referrals_due ON referrals (next_attempt_at) WHERE next_attempt_at IS NOT NULL;
-- The referrer and the code are set once, at sign-up.
REVOKE UPDATE, DELETE ON referrals FROM app_runtime;
GRANT UPDATE (status, reason, referrer_outcome, invoice_id, card_fingerprint, card_check, attempts,
              next_attempt_at, decided_at, updated_at)
  ON referrals TO app_runtime;

CREATE TABLE referred_sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The referring organization.
  org_id uuid NOT NULL REFERENCES organizations (id),
  -- The referral's id in the referred organization (another customer's row).
  referral_id uuid NOT NULL UNIQUE,
  signed_up_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'signed_up'
    CHECK (status IN ('signed_up', 'in_trial', 'credit_added', 'paying_no_credit',
                      'not_eligible', 'refunded')),
  -- When this referral earned the referrer a free month: the yearly cap
  -- (12 a calendar year, UTC) counts these.
  rewarded_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_tenant_rls('referred_sites');
CREATE INDEX referred_sites_rewarded ON referred_sites (org_id, rewarded_at)
  WHERE rewarded_at IS NOT NULL;
REVOKE DELETE ON referred_sites FROM app_runtime;

CREATE TABLE referral_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The organization whose Stripe customer was credited.
  org_id uuid NOT NULL REFERENCES organizations (id),
  referral_id uuid NOT NULL,
  side text NOT NULL CHECK (side IN ('referrer', 'referred')),
  --   credited  a free month added to the customer's balance in Stripe.
  --   failed    Stripe refused (error_code, never its message); retried.
  --   reversed  after the referred site's 60-day refund: what was taken back
  --             (0 when the credit had already been used).
  kind text NOT NULL CHECK (kind IN ('credited', 'failed', 'reversed')),
  amount_cents int CHECK (amount_cents >= 0),
  currency text CHECK (currency ~ '^[a-z]{3}$'),
  stripe_customer_id text CHECK (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  stripe_balance_transaction_id text CHECK (stripe_balance_transaction_id ~ '^cbtxn_[A-Za-z0-9]+$'),
  error_code text CHECK (length(error_code) <= 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    kind <> 'credited'
    OR (amount_cents > 0 AND currency IS NOT NULL AND stripe_balance_transaction_id IS NOT NULL)
  ),
  CHECK (kind <> 'failed' OR error_code IS NOT NULL),
  CHECK (kind <> 'reversed' OR amount_cents IS NOT NULL)
);
-- One reward per referred site and side, ever, and one reversal of it.
CREATE UNIQUE INDEX referral_credits_once
  ON referral_credits (referral_id, side) WHERE kind = 'credited';
CREATE UNIQUE INDEX referral_credits_reversed_once
  ON referral_credits (referral_id, side) WHERE kind = 'reversed';
CREATE INDEX referral_credits_org ON referral_credits (org_id, referral_id);
SELECT app.enable_tenant_rls('referral_credits');
SELECT app.make_append_only('referral_credits');
-- Billing evidence, guarded twice like the sealed tables (0048).
REVOKE UPDATE, DELETE ON referral_credits FROM app_runtime;

-- ── Cross-tenant functions (CLAUDE.md rule 7) ─────────────────────────────
--
-- Sign-up looks up a code that belongs to another customer: the referrer's
-- organization id, and nothing else. Never the demo site (decision 0049).
CREATE FUNCTION app.referrer_for_code(p_code text)
  RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT c.org_id
      FROM public.referral_codes c
      JOIN public.organizations o ON o.id = c.org_id
     WHERE c.code = upper(p_code) AND NOT o.is_demo
  $$;
REVOKE EXECUTE ON FUNCTION app.referrer_for_code(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.referrer_for_code(text) TO app_runtime;
ALTER FUNCTION app.referrer_for_code(text) OWNER TO app_resolver;

-- The jobs loop: referrals with work due again (a paid invoice whose handling
-- did not finish, or a credit or reversal Stripe refused). Each is leased for 10 minutes so two instances do not both take
-- it (the work itself also takes a lock and is idempotent). Ids only.
GRANT UPDATE (next_attempt_at) ON referrals TO app_resolver;
CREATE FUNCTION app.claim_referral_retries(p_limit integer)
  RETURNS TABLE (org_id uuid, referral_id uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    WITH due AS (
      SELECT r.id FROM public.referrals r
       WHERE r.next_attempt_at IS NOT NULL AND r.next_attempt_at <= now()
         AND r.status IN ('signed_up', 'crediting', 'reversing')
       ORDER BY r.next_attempt_at
       LIMIT p_limit
       FOR UPDATE SKIP LOCKED)
    UPDATE public.referrals r
       SET next_attempt_at = now() + interval '10 minutes'
      FROM due
     WHERE r.id = due.id
    RETURNING r.org_id, r.id
  $$;
REVOKE EXECUTE ON FUNCTION app.claim_referral_retries(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.claim_referral_retries(integer) TO app_runtime;
ALTER FUNCTION app.claim_referral_retries(integer) OWNER TO app_resolver;
