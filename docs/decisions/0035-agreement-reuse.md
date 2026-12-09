# 0035 Returning visitors don't re-sign an agreement they already signed

**Decided:** each agreement has a setting in Setup, "Ask visitors to sign":

- **Every visit** (the default): as before. Nothing changes for existing
  agreements or packs.
- **Once, until the wording changes**, and never longer than 24 months.
- **Every N months**, N from 1 to 24 (12 offered first).

At sign-in, a returning visitor skips an agreement when they already signed its
**current revision on this phone**, inside the period. New wording is a new
revision, so reuse ends by itself when the words change.

## 1. Identity: a phone vouches only for what it signed itself

Anyone can type an email, so an email alone never allows reuse. Reuse needs all
four of:

1. **A QR poster, never a kiosk.** The server reads the entry point's kind
   itself and never trusts the phone's word. A kiosk is never given a token, and
   a token sent to a kiosk's address never reuses anything.
2. **A returning token** the server gave this phone at an earlier sign-in. It is
   random (`newToken`); only its hash is stored, as for documents and passes.
3. **An email** that belongs to the token's own person.
4. **A signature made in a visit signed in with that same token.** So someone
   typing a victim's email on their own phone can never use the victim's
   signatures.

Anything else covers nothing: the visitor signs as before. Every failure gives
the same empty answer, so nothing reveals whether an email or a token exists.

- **The token.** `returning_tokens` is a tenant table holding a credential, not
  evidence: not append-only, and never updated. `visits.returning_token_id` is
  set when the visit is created and never changed.
- **Who gets a token.** Every sign-in from a poster with an email records one:
  the token the phone showed, if it holds for that person, or a new one,
  returned once in the sign-in response.
- **After release.** Visits made before this feature have no token, so every
  returning visitor signs once more.
- **Language.** A signature covers its revision in either language; the record
  keeps the language actually signed.

## 2. Evidence: append-only, nothing rewritten

`signature_reuses` (append-only) records, for each covered agreement on a visit,
the **original** signature, never another coverage row. So the exact wording,
language, name, mark, time and fingerprint stay provable from one row, and the
period always counts from a real signature, never extended by reuse. The rule in
force that day is kept with it. Visits without a coverage row are exactly as
before, so nothing needed backfilling.

- **Audit log.** `visit.signed_in` lists what was covered. `agreement.settings_changed`
  keeps the old and new rule.
- **Staff screens and exports.** The visit page, the CSV (one new column, last)
  and the PDF packet each show "Covered by signature on <date>", with the
  revision and fingerprint; the visit page also links to the original visit.
  The packet prints the wording a visit was covered by even when it was signed
  before the packet's range, and still checks its hash.

## 3. The period and new wording

- **Where the rule lives.** On the agreement: `reuse` and `reuse_months`, which
  the database checks for consistency and keeps to 1–24.
- **The ceiling.** "Until the wording changes" also stops at 24 months
  (`REUSE_MAX_MONTHS`). Reuse keeps the signing visit alive under retention
  (section 6); without a ceiling, a chain of reuse would keep it forever.
- **How the period is counted.** Coverage is worked out live from the latest real
  signature of that revision on that phone. Tightening the rule ends reuse at
  once; loosening it lets earlier signatures count.
- **Only signed agreements.** A non-default rule needs "require signature"; the
  API refuses it otherwise.
- **A setting, not wording.** Changing the rule never creates a revision, so
  nobody is asked to sign again because of a settings change.

## 4. Per agreement, not per visitor type

The rule is on the agreement, so it applies wherever the agreement is used. A
signature of a revision covers it for every visitor type that uses it.

## 5. The visitor's phone (decision 0012: fewest clicks)

- **What the phone keeps.** The token, per QR code, beside the other remembered
  things. Never on a kiosk; cleared by "Not you?".
- **"Someone else" keeps the token**, unlike the brief. That button is mostly
  tapped by the same person, back after leaving without signing out. Clearing
  the token there would quietly end reuse for them, and the token covers nothing
  without their own email.
- **The lookup.** When the visitor continues from their details, the phone asks
  `POST /api/entry/:token/returning` (the token in the body, never in a URL)
  which agreements are covered. It asks only if it holds a token, an email was
  given, and an agreement can be reused.
- **On screen.** Covered agreements are not steps at all, so the step count
  shrinks. The first agreement left shows "You've already signed … (on …)" with
  a View to read the wording. With none left, the visitor goes straight to the
  pass, and the pass says it. A returning visitor never does more than before.
- **The server decides.** Sign-in works coverage out again itself from the
  token. A reusable agreement that is neither signed nor covered gets the usual
  `409 agreement_changed`, and the phone asks again. An agreement set to "every
  visit" left unsigned is still `400`, as before. The phone never sends what it
  believes is covered.
- **Known limit.** A site with several QR posters means one signing per poster
  on a phone, because the phone keeps its token per poster. The server accepts
  the token at any poster of the same site.

## 6. Retention (decision 0021)

- **A relied-on visit is kept.** A visit past the site's period is not purged
  while a kept visit relies on one of its signatures, directly or through other
  kept visits. For example, B (inside the period) relies on A, and A relies on Z,
  so A and Z are both kept. `app.expired_visits()` follows the chain with a
  recursive query. Coverage rows of purged visits go before the signatures they
  point at, so one run removes a whole chain once its last visit is past the
  period.
- **Tokens.** A returning token no visit uses, older than the period, is deleted
  before people are.
- **Bound.** How long a chain keeps evidence is bounded by the person's own
  continued visits. Each link is a real signature made within its agreement's
  period (at most 24 months) of the visit relying on it, so a chain lasts only
  while the same person keeps coming back on the same phone. Once they stop,
  everything goes one site period after their last visit.

## Rejected

- **Matching on email alone:** anyone can type anyone's email.
- **Looking up a signed-in person without a device token:** the same problem.
- **A setting per visitor type:** the agreement is what is signed, and the rule
  belongs with it.
- **Extending the period on each reuse:** reuse would then never end, and
  neither would retention.
- **Email-verified identity**, such as a one-time code: stronger, but slower at
  the door. Possible later work.

## Not decided here

- **Legal wording.** The Privacy Policy and Terms may need a sentence about the
  token kept on the phone and the longer retention of relied-on signatures.
- **Pack defaults.** Packs stay "every visit". A longer default for the food
  plant's NDA needs the pack review.
- **A staff action** to forget a visitor's devices.
