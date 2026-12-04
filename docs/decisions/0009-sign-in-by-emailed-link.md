# 0009 Staff sign in by emailed link; email goes through an outbox

**Decided:**

- Staff sign in with a single-use link emailed to them (15 minutes), not a
  password. Using it opens a 30-day session: a random token in an HttpOnly,
  SameSite=Lax cookie (Secure on https), stored only as a hash.
- The link opens a page that uses the token by POST from its script, so mail
  scanners that open links to inspect them cannot use it up.
- Asking for a link answers the same whether or not the address has an account.
- Every request that changes something must carry our own site's Origin; with
  SameSite cookies this is the protection against cross-site request forgery.
  It is an invariant over every route.
- Email is written to an outbox in the same transaction as its cause, then sent
  by a dispatcher with retries and backoff. Sent messages have their data
  cleared (they can hold a sign-in link).
- `EMAIL_TRANSPORT=log` writes messages to the server log: development and
  staging only, until a provider (Postmark) and a sending domain exist.

**Why:** For small sites, passwords are the largest support burden and the
weakest credential. Links remove both, at the cost of depending on email,
which the product needs anyway. The outbox means an email is never lost to a
crash, and never sent for a change that rolled back.

**Rejected:** pg-boss or another job queue for now. The outbox plus two
row-locked functions covers email and automatic sign-out with no new moving
part. Revisit when there is a third kind of background job.
