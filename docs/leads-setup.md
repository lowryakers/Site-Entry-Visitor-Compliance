# Lead follow-up: setup and runbook

Decision 0023. One personal email within a minute of sign-up, at most four
short follow-ups tied to where the person is stuck, and one optional text.
Everything is off and dry-run by default: **nothing sends until keys and
flags are set.**

> **Do not switch any of this on in production yet.** Follow-up email and a
> phone number kept for a text are new uses of personal data. The Privacy
> Policy in force does not describe them. **Don't set `LEADS_ENABLED` in
> production until Lowry approves a new Privacy Policy version** that covers
> lead data, its 12-month retention (`LEADS_RETENTION_DAYS=365`) and
> unsubscribe. That version lands as a new file in `legal/privacy/` plus a
> one-line change in `packages/shared/src/legal.ts`; then set the flags below.
> Until then, the most that should run in production is nothing; a dry run
> belongs in development or staging.

## What is sent, and when

| Touch                        | Channel | When (the lead's own time zone)                        | Skipped when                                                |
| ---------------------------- | ------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| V1-E1 Instant personal email | Email   | Within seconds of sign-up, any hour                    | The address is suppressed                                   |
| V1-E2 Confirm your email     | Email   | Sign-up + 1 day, 9:00                                  | Confirmed                                                   |
| V1-E3 Start the trial        | Email   | Confirmed + 1 day, 9:00                                | Trial started (or never confirmed)                          |
| V1-E4 First visitor through  | Email   | Trial start + 2 days, 9:00                             | A visitor signed in, or the trial is not running            |
| V1-E5 Before the trial ends  | Email   | Trial end − 3 days, 9:00                               | Paid, cancelled, set to cancel, or the trial is not running |
| V1-SMS1 One text             | SMS     | Within a minute of sign-up, held to the texting window | Flag off, no number, no consent, or the number said STOP    |

Follow-up emails go 8:00–18:00 any day; the text 9:00–19:30 Monday to
Saturday. A touch more than 36 hours late is skipped, never sent late.

Everything stops for a lead on **unsubscribe**, **paying** (subscription
active), or **a reply**, where replies are forwarded (see below). Every
send, skip and stop is written to the append-only `growth.lead_events`.

## Environment variables

All optional; with none set, nothing is captured or sent.

| Variable                                                                  | Default                                | What it does                                                                       |
| ------------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------- |
| `LEADS_ENABLED`                                                           | `false`                                | Master switch: capture at sign-up, scheduling, sending                             |
| `LEADS_EMAIL_MODE`                                                        | `dry-run`                              | `dry-run`: rendered, logged, recorded, nothing leaves. `live`: sent                |
| `LEADS_EMAIL_PROVIDER`                                                    | `log`                                  | `log`, `resend` or `postmark`: the follow-up path, separate from `EMAIL_TRANSPORT` |
| `LEADS_FROM_EMAIL`                                                        | `Lowry at Entrisa <hello@entrisa.com>` | The follow-up sender                                                               |
| `LEADS_REPLY_TO`                                                          | `EMAIL_FROM`'s address                 | Where replies go: an inbox Lowry reads                                             |
| `LEADS_EMAIL_STREAM`                                                      | `broadcast`                            | Postmark only: the Broadcast message stream                                        |
| `LEADS_SIGNING_SECRET`                                                    | random per process                     | Signs unsubscribe links. **Required for `live`** (32+ characters)                  |
| `LEADS_INBOUND_SECRET`                                                    | unset (route answers 404)              | Turns on the reply webhook (24+ characters)                                        |
| `LEADS_PHONE_CAPTURE`                                                     | `false`                                | Shows the optional mobile number and consent box at sign-up                        |
| `LEADS_SMS_ENABLED`                                                       | `false`                                | The one text. Needs `LEADS_ENABLED` and the Twilio values                          |
| `SMS_PROVIDER`                                                            | `log`                                  | `log` (dry run) or `twilio`                                                        |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID` | —                                      | Twilio, for the text                                                               |
| `SMS_PROVIDER_HANDLES_KEYWORDS`                                           | `false`                                | `true` if Twilio answers STOP and HELP itself, so we don't answer twice            |
| `LEADS_RETENTION_DAYS`                                                    | `365`                                  | A lead's personal data is deleted this many days after sign-up                     |
| `RESEND_API_KEY`, `POSTMARK_SERVER_TOKEN`                                 | —                                      | Already used by transactional email; reused here                                   |

A bad combination stops the server at start-up with a message naming the
variable (for example `LEADS_EMAIL_MODE=live` without `LEADS_SIGNING_SECRET`).

Generate secrets with `openssl rand -hex 32`. Never paste them into chat or
commit them; set them in Railway.

## Try it with a dry run (development or staging)

1. Set `LEADS_ENABLED=true` and leave everything else at its default.
2. Sign up a test site. Within seconds the server log shows
   `lead email (dry run: nothing sent)`; nothing leaves the server.
3. `pnpm --filter @app/api leads:report` lists what would have been sent
   (`dryRun: yes`), with addresses masked.
4. `pnpm --filter @app/api leads:preview` prints all five emails and the text,
   in English and Spanish, exactly as they would be sent.

## Turn on lead email (after the Privacy update)

In Railway, on the service:

- `LEADS_ENABLED=true`
- `LEADS_EMAIL_MODE=live`
- `LEADS_EMAIL_PROVIDER=resend`: the same Resend account as
  `EMAIL_TRANSPORT=resend`
- `LEADS_FROM_EMAIL="Lowry at Entrisa <hello@entrisa.com>"`. This sender is
  for lead email only; sign-in email keeps the sender "Entrisa"
- `LEADS_REPLY_TO=` an address Lowry reads (it defaults to `EMAIL_FROM`'s,
  hello@entrisa.com, which forwards to Gmail)
- `LEADS_SIGNING_SECRET=` 32+ random characters. Changing it later breaks
  unsubscribe links already sent; keep it.

In Resend: nothing new. The domain is already verified for hello@entrisa.com.
Follow-ups go through the same `/emails` API as sign-in links, told apart by
their sender, Reply-To, unsubscribe headers and footer, and our own record. Do
not add a marketing plan or Broadcasts.

If Postmark is used instead: create a **Broadcast** message stream (the
default name here is `broadcast`), set `LEADS_EMAIL_PROVIDER=postmark` and
`LEADS_EMAIL_STREAM` if it is named differently. Postmark requires an
unsubscribe link in every Broadcast message; ours always has one.

## Stop on reply (optional)

Replies go to `LEADS_REPLY_TO`, and Lowry answers them himself. To also stop
the follow-ups when someone replies, the mail host must forward a short JSON
description of each incoming message to:

```
POST https://app.entrisa.com/api/leads/email/inbound/<LEADS_INBOUND_SECRET>
Content-Type: application/json

{ "from": "Ana Ruiz <ana@example.com>", "subject": "Re: …", "headers": { "Auto-Submitted": "no" } }
```

Only the sender, subject and headers are needed; never send the body.
Out-of-office and other automatic replies are ignored.

With Cloudflare Email Routing (hello@entrisa.com today), this is an Email
Worker that posts the above and then forwards the message to Gmail as now.
**It is not built yet.** Until it is, stopping on reply is not available;
unsubscribe and paying still stop everything, and Lowry can stop a lead by
hand (below).

## Turn on the one text (after the Privacy update)

1. Twilio: an account, a Messaging Service with a US number, and **A2P 10DLC
   registration** (brand and campaign). US carriers require it for business
   texting, and approval can take days to weeks. The campaign's opt-in
   description should match the consent sentence on the sign-up form.
2. In the Messaging Service, set the incoming-message webhook to
   `POST https://app.entrisa.com/api/leads/sms/inbound`. Requests are checked
   against Twilio's signature, so the URL must be exactly this.
3. In Railway: `SMS_PROVIDER=twilio`, the three `TWILIO_*` values,
   `LEADS_PHONE_CAPTURE=true` (shows the field), then `LEADS_SMS_ENABLED=true`.
   If Twilio's Advanced Opt-Out answers STOP and HELP, also
   `SMS_PROVIDER_HANDLES_KEYWORDS=true`.

Before relying on it, send one real STOP from a test phone and check
`leads:report` shows it, which proves the signature check against Twilio's
real requests.

## Seeing what was sent

- `pnpm --filter @app/api leads:report` (last 30 days; `-- --days 7` for a
  week): lead (masked), touch, event, reason, whether it was a dry run.
- `pnpm --filter @app/api leads:preview`: the copy as sent.

## Stopping a lead by hand

For a bounce or spam complaint (not yet reported to us automatically: that
needs Resend's or Postmark's webhooks), or anyone who asks by other means, run
against the production database:

```sql
INSERT INTO growth.suppressions (kind, hash, reason)
VALUES ('email', encode(sha256(convert_to(lower('ana@example.com'), 'UTF8')), 'hex'), 'complaint')
ON CONFLICT DO NOTHING;
UPDATE growth.leads SET status = 'stopped', stop_reason = 'complaint'
 WHERE email = lower('ana@example.com') AND status = 'active';
UPDATE growth.touches SET status = 'canceled', skip_reason = 'complaint'
 WHERE lead_id IN (SELECT id FROM growth.leads WHERE email = lower('ana@example.com'))
   AND status IN ('pending', 'claimed');
```

Use `reason` `bounced`, `complaint` or `manual`. The address is never emailed
again, whatever signs up with it later.

## Retention

A lead's personal data (the lead and its scheduled touches) is deleted
`LEADS_RETENTION_DAYS` (365) after sign-up. What stays: the hash of an
unsubscribed address or a stopped number, and the events record, which holds
no address, name or number.

## Before switching on (Lowry approves)

`LEADS_ENABLED` stays off in production until Lowry has approved all of these:

- A new Privacy Policy version covering lead data (follow-up email and the
  optional text), its 12-month retention and unsubscribe.
- The SMS consent sentence (`SMS_CONSENT` in `packages/shared/src/leads.ts`,
  version `draft-0`).
- The email footer with the postal address and unsubscribe line
  (`UNSUBSCRIBE_FOOTER` in `apps/api/src/leads/copy.ts`).
- The lead-data retention period (365 days).
- The Spanish copy also needs a native speaker's review.
