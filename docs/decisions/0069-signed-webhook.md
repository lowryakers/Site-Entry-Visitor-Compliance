# 0069 A signed webhook for sign-ins and sign-outs

**Status: Accepted (owner, December 14, 2026)** (PR-I of the December 14 build plan).

**Problem:** a site wants each sign-in and sign-out in another system it runs
(a headcount screen, a gate, a spreadsheet tool) as it happens, without
polling us and without our ever sending what a visitor answered at screening.

**Decided:**

- **Where:** Setup, Integrations, for owners and admins. One address per site
  at a time. Shown where the server has `WEBHOOK_SECRET_KEY`; without it
  every route answers 404 and Setup shows nothing. Off until that variable is
  set on the host (it is not set in production by this change).
- **The address:** `https://`, no user name or password in it, and every
  address its name resolves to must be on the public internet. Refused:
  private, loopback, link-local (169.254.169.254 and fd00:ec2::254 among
  them), shared (100.64/10), documentation, benchmarking, multicast and
  reserved ranges, names like `localhost` or `*.internal`, and every IPv6 form
  that wraps an IPv4 address (mapped, compatible, NAT64, 6to4, Teredo),
  whatever it wraps. Checked when saved, and again at every delivery against
  a fresh DNS answer; the socket connects to exactly the addresses checked
  (no second lookup), so a name that later points inside (DNS rebinding) is
  refused at the moment it would be used. Redirects are never followed (a
  3xx counts as a failure). 10 seconds per delivery; the receiver's reply
  body is never read or kept, just its status.
- **The secret:** `whsec_` plus 32 random bytes, shown once, in the answer to
  saving. Signing needs it back, so it cannot be a hash: it is stored
  encrypted with AES-256-GCM under `WEBHOOK_SECRET_KEY` (32 bytes, base64,
  kept in the server's environment and nowhere else), with the site and endpoint ids as
  additional data, so a database copy alone never yields a secret and a
  ciphertext moved to another row does not open. It is never logged.
  Rotation: saving again makes a new endpoint with a new secret; the old one
  stops at once and anything still waiting for it is not sent ("Not sent").
  Changing `WEBHOOK_SECRET_KEY` makes every saved secret unreadable: sites
  then save their address again.
- **Events:** `visit.signed_in` and `visit.signed_out`, always both. Queued by
  a trigger on `visits` in the same transaction as the change, so every way a
  visit opens or closes is covered (the QR page, staff, the automatic
  sign-out, a repeat sign-in), including ways added later. A visitor stopped
  by screening is not a visit and sends nothing.
- **The signature:** header `Entrisa-Signature: t=<unix seconds>,v1=<hex>`,
  where `<hex>` is HMAC-SHA256, keyed with the whole secret as shown (its
  UTF-8 bytes, `whsec_` included), of `<t>.<raw body>`. Also sent:
  `Entrisa-Event` and `Entrisa-Delivery` (the same on every retry).
  **A receiver verifies it by:** splitting the header on commas into `t` and
  `v1`; working out the HMAC above over the body exactly as received (before
  any JSON parsing); comparing it with `v1` in constant time; and refusing it
  if `t` is more than 5 minutes from its own clock (a replay). It may skip a
  delivery id it already has. The same steps are in Setup's help, and
  `verifySignature` in `apps/api/src/webhooks/signing.ts` is the reference.
- **The payload:** built at send time by an allowlist (`PAYLOAD_KEYS` in
  `apps/api/src/webhooks/payload.ts`), from named columns: `event`,
  `visit_id`, `site`, `time`, `visitor_name`, `company`, `visitor_type`,
  `host`, `certificate_status` (`not_required`, `current`, `expired`,
  `missing` or `waiting`), and on sign-outs `sign_out_method` (`self`, `host`,
  `replaced`, `auto`). Never screening answers (decision 0021), signatures or
  their images, phone, email or document files. The outbox stores no
  personal data: just which event happened to which visit.
- **`sign_out_method` is one field more than the plan listed.** Without it an
  automatic sign-out would arrive as a person leaving at that time, which the
  architecture forbids (an automatic sign-out is recorded as such and never
  presented as a person leaving then).
- **Delivery:** an outbox table, `webhook_deliveries`, with RLS like every
  table. A job every 10 seconds claims due rows across sites through one
  `SECURITY DEFINER` function (`app.claim_webhook_deliveries`, which returns ids),
  then reads, signs and finishes each as its own site through `withTenant`;
  no transaction is open while a request is out. Each claim is an attempt and
  pushes the next back 1, 2, 4 ... minutes, at most 2 hours apart; after 10
  attempts (about 6 hours) it is given up on ("Failed"). Any non-2xx answer,
  timeout or refused address is retried. Several instances share the work
  through row locks.
- **What staff see:** the last 20 deliveries: event, time, status, the
  receiver's answer code or what went wrong in our words, and the number of
  tries. Never the receiver's reply.
- **Audit:** `webhook.created`, `webhook.replaced` and `webhook.removed`, with
  the address's host and never its path: a path can itself be a secret (many services put
  a token there).
- **Retention:** a delivery row goes with its visit (`ON DELETE CASCADE` on the
  visit key, which the purge and the demo wipe already delete). Endpoints go
  with their site. Neither is evidence: a delivery's status changes as it is
  tried, so neither gets `app.make_append_only`; changes to the address are in the audit
  log.
- **The demo site never sends:** the trigger queues nothing for it, the claim
  skips it, and the sender refuses it.
- **Tests never leave the machine:** a receiver on 127.0.0.1 over real TLS,
  with a certificate made for the run by openssl, reached through a stubbed
  resolver. The sender's test door (`unsafeForTests`) is checked by an
  invariant: no file under `src/` sets it.

**Rejected:**

- **Storing the secret as a hash:** signing needs the secret itself.
- **Storing it in plain text:** a database copy or backup would carry every
  site's secret.
- **Deriving the encryption key from another secret already set:** none exists
  that is meant for this, and coupling would make rotating one break the
  other.
- **Building the payload when the event happens and storing it:** the outbox
  would hold names for days; built at send time, it holds none.
- **Queuing from each sign-in and sign-out path in code:** four paths today
  (one of them a database function), and a fifth added later would be missed.
- **Choosing events, several addresses per site:** more fields and clicks for
  a need no site has asked for (decision 0012). Easy to add later.
- **Following redirects:** each hop would need the same checks, and a redirect
  is the classic way around them.
