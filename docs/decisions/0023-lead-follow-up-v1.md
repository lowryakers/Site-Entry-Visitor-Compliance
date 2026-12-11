# 0023 Lead follow-up, version 1: email first, and lean

**Decided:**

- **What.** After someone signs up, Lowry follows up personally, by email:
  one note within a minute of sign-up, and at most four short follow-ups,
  each tied to the step the person is stuck on (confirm the email, start the
  trial, get the first visitor through, before the trial ends). One optional
  text, off by default. Each email is skipped once its step is done; all of
  them stop on unsubscribe, on paying, and on a reply where a reply can be
  detected. No calls, no text sequence, no bot answering replies, no contact
  form.
- **Why lean.** A $39 a month product with no leads yet does not need a
  speed-to-lead machine. What it needs is that nobody who signs up is left
  stuck without a person to ask. The fuller plan (AI-drafted replies, a text
  sequence, a contact form and its own track) waits until sign-ups are steady
  enough to learn from.
- **Lead data lives in its own schema, `growth`, not `public`.** Every table
  in `public` is a customer's (rule 1). Leads are Clinker's own prospects:
  they are not one customer's data, so they cannot carry a tenant key and
  row-level security, and they must not be reachable the way tenant data is.
  So:
  - the API's role has `USAGE` on `growth` and row privileges on its tables,
    and no more (no `TRUNCATE`, `REFERENCES`, `TRIGGER`; on the events
    record, no `UPDATE` or `DELETE` either);
  - only code in `apps/api/src/leads/` (and the two lead scripts) may touch
    `growth`. A request handler elsewhere cannot read another customer's
    owner's email through it. This is an invariant over the source, so code
    added later is covered;
  - `growth.leads.org_id` has no foreign key: retention deletes a site
    without touching the lead, and a lead never holds a site's data;
  - the events record (`growth.lead_events`) is append-only, like evidence:
    it is how we know what was sent;
  - the invariants that check `public` (tables, privileges, append-only)
    now name every table in `growth` too, rather than exempting it.
- **One cross-tenant read**, `app.growth_lead_signals(uuid[])`: for the
  sites asked about, only when the owner first used a sign-in link, when the
  trial started and ends, the subscription status, whether it is set to
  cancel, and when the first visitor signed in. Nothing else crosses tenants.
- **Nothing sends until keys and flags are set.** `LEADS_ENABLED=false` and
  `LEADS_EMAIL_MODE=dry-run` by default: emails are rendered, logged and
  recorded as events with `dry_run`, and nothing leaves the server. The text
  is behind `LEADS_SMS_ENABLED=false` as well.
- **Not switched on before the Privacy Policy covers it.** Follow-up email
  and a phone number kept for a text are new uses of personal data that the
  Privacy Policy in force (2026-12-2) does not describe. Turning on
  `LEADS_EMAIL_MODE=live`, `LEADS_PHONE_CAPTURE` or `LEADS_SMS_ENABLED` waits
  for a new Privacy version the owner approves. `docs/leads-setup.md` says so first.
- **Retention.** A lead's personal data (the lead and its scheduled touches)
  is deleted 365 days after sign-up (`LEADS_RETENTION_DAYS`). What stays is a
  hash of an unsubscribed address or a stopped phone number, so they are
  never contacted again, and the events record, which holds no address,
  name or phone number. The owner confirms it.

**Drafts for the owner to approve:** the SMS consent sentence, the unsubscribe
footer with the postal address, the retention period, and the Privacy
Policy's new section. Each draft is one constant, so the approved wording
drops in with a one-line change.

**Rejected:** putting leads in `public` with a dummy tenant (it would break
the meaning of rule 1 for every table check); a hosted marketing tool (a
second place for customer data, and a subprocessor to disclose); polling a
mailbox for replies (credentials to a mailbox on the server, for a signal an
inbound webhook gives safely).
