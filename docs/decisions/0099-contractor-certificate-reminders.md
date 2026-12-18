# 0099 Contractor certificate reminders

**Status: Proposed**, as PR 6 of the December 17 brief. Migration 0056. The
number is the next free one at the time of writing; it moves if another
decision takes it first.

**Problem:** when a contractor's certificate of insurance is about to expire,
decision 0016 emails the site's owners and admins one list. The contractor is
never told. The owner has to chase each one, or the contractor finds out at the
gate, where the sign-in asks for a certificate they don't have with them.

**Decided:**

- **Who gets it.** The contractor is emailed about the same certificates as the
  owners' list. That means one that expires within `DOCUMENT_REMINDER_DAYS` (14),
  is the person's latest of its kind, belongs to someone who visited in the past
  365 days, and is not at the demo site. On top of that:
  - the person has an email address;
  - the location of their **most recent visit** has the setting on;
  - they have not opted out at that location.

  The email names that location as the site.

- **Once per certificate, apart from the owners'.** `document_notices.notice`
  now also takes `'expiring_contractor'`. The owners' function
  (`app.queue_document_reminders`) is unchanged and reads only `'expiring'`.
  The contractor's email is a separate step in the same hourly job, and each
  step has its own `try`, so neither email can stop the other.
- **How it is sent.** A cross-tenant function, `app.contractor_certificates_due(days)`,
  returns ids only (organization and document). Each email is then written
  inside its own site's tenant transaction. That transaction holds the notice
  row (`ON CONFLICT DO NOTHING`, so a second instance listing the same
  certificate writes nothing), the link, and the outbox row. This is the same
  pattern as the staff emails (0085). A person with no address gets no notice
  row, so they are emailed if they give an address at a later sign-in while the
  certificate is still due.
- **The upload link** (`certificate_links`, one row per emailed certificate).
  It has two random 192-bit tokens, and only their SHA-256 hashes are stored:
  - **Upload** (`/c/<token>`). It can be used **once**, until 30 days after the
    old certificate's last day. It takes a file of the same kind and the new
    expiry date. The file goes through the same checks as sign-in: 8 MB at
    most, a photo or a PDF judged by its own bytes, and the site's daily upload
    cap. The date must not have passed by the site's calendar, and must be after
    the old certificate's, so the new one is the person's latest of its kind.
  - **What the page shows.** Only the person's first name, the site's name, the
    kind and the link's state (open, used, expired). It never signs anyone in,
    sets no cookie and takes no screening answers. Its API is public and
    rate-limited (60 views and 10 uploads a minute per address), and the token
    is removed from the page's address bar and from the logs.
  - **Offered at the next sign-in.** The certificate gets no phone token of its
    own. A phone that offers the old certificate's token is now given the
    replacement instead, along the chain of used links (`currentDocumentByToken`).
    So a contractor who signs in on the same phone as before is offered the new
    certificate, as the brief asks. A different phone is asked for it, as today.
  - **Evidence.** The new file is an ordinary `documents` row: append-only,
    sealed, kept and purged like any other. The audit log gets
    `document.added_by_link` (ids and a hash, no name).
  - **No existing page fit.** There was no contractor upload page. The invite
    page (0088) is for one visit, signs agreements, and has a different expiry.
    Stored tokens are hashes, so an existing token could not be put in an email.
- **The opt-out** (`/certificates/stop/<token>`). A page with one button and no
  script, in the email's language. Opening it changes nothing; its POST records
  the opt-out. The email also carries `List-Unsubscribe` and
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). The app's
  Postmark and Resend senders now pass these headers for any template that sets
  `listUnsubscribe`. The POST is exempt from the same-origin rule, like the lead
  unsubscribe, because mail providers post from elsewhere.
  - **"Signed" means a random token stored as a hash.** It is not an HMAC. That
    needs no new secret (no new Railway variable) and is at least as hard to
    forge.
  - **Where it is kept.** Opt-outs are stored per person and location in
    `certificate_email_opt_outs`, a tenant table. The page is `noindex`.
- **The setting.** `locations.contractor_certificate_emails` is on by default.
  Owners and admins see it in Setup, Emails, which is now shown to admins too.
  Admins see only these switches: the weekly line and the daily log stay
  owner-only. A site with one location gets one switch. A site with several
  (decision 0095) gets one switch per location, named by it. Turning one off
  changes nothing about the owners' list. Every change goes in the audit log.
- **The email** (`certificate_expiring`, English or Spanish by the language of
  the person's last visit) reads: "<Site>: your certificate of insurance expires
  on <date>. You can upload the new one here: <link>". It ends with a postal
  footer in the lead emails' style: `COMPANY.legalName`, `COMPANY.mailingAddress`
  (Clinker Software LLC, 30 E Broadway, Suite 203, Salt Lake City, UT 84111),
  then the unsubscribe line. The link is cleared from the outbox row once the
  email is sent.
- **Retention.** A link goes with the certificate it was sent about (`ON DELETE
CASCADE`). Its `new_document_id` is set to null if the replacement is purged
  first. An opt-out goes with the person. The purge, the organization delete
  and the demo wipe are unchanged.
- **Two cross-tenant functions** are added to the reviewed list:
  `app.contractor_certificates_due(days)` and `app.resolve_certificate_link(hash)`.
  The resolver answers which link a token belongs to and whether the token is
  the upload one or the stop one, nothing more.

**Not done:**

- The upload page sends the file inline, not straight to the bucket (0058).
  Inline is accepted in both storage modes, and the backfill moves it later.

**Follow-ups** (Lowry, December 18: held for a later polish pass):

- **A bare layout for the opt-out page.** It uses the public site's layout
  today, as the lead unsubscribe page does, so a contractor sees the header's
  "Start free trial" link.
- **Telling staff when a contractor uploads through the link.** Today the new
  certificate is on file, and the owners' list simply stops naming the old one.

**Privacy Policy:** Privacy 2026-12-14 (effective December 18, 2026) is
2026-12-13 with one line in section 3, approved by Lowry on December 18: "If a
contractor's certificate of insurance on file with a site is about to expire, we
may email the contractor, on the site's behalf, a reminder with a single-use
link to upload the new certificate; the email has a link to stop these reminders
from that site." No published version is edited, and no notice email goes out.
`test/api/contractor-legal.test.ts` checks the new file is the old one plus that
line and nothing else.
