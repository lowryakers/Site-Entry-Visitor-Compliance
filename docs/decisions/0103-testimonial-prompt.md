# 0103 Ask happy owners for a quote we can publish by hand

**Status: Proposed.** For the owner to accept.

**Changes decision 0100:** "Tell another plant manager" also waits while this
prompt shows.

**Problem:** entrisa.com has no customer quotes. The owners best placed to give
one are the same owners the G2 banner (decision 0064) waits for: a site that
has run for weeks with real visitors. The G2 banner ships off until the listing
exists, so it cannot be the way we ask.

**Decided:**

- **Who and when: the G2 banner's rules, reused whole.** `ownerAskEligibility`
  in `apps/api/src/domain/review-ask.ts` is now the one rule set both asks
  read: the owner only (never an admin, staff or the demo), a paid plan in good
  standing (`active`; never `trialing`, `past_due`, `unpaid` or a stopped
  plan), live 21+ days, 25+ completed check-ins. Billing off counts from the
  account's creation, as before. The unit tests check every rule against both
  asks, so the two cannot drift apart.
- **On without the G2 settings.** It does not read `REVIEW_ASK_ENABLED` or
  `REVIEW_ASK_URL` to decide whether it shows, and has no switch of its own: an
  eligible owner sees it with the G2 banner off, which is production today.
- **One prompt at a time on On site: the G2 banner, then this, then "Tell
  another plant manager" (decision 0100).** When the G2 banner would show, it
  goes first and this prompt waits; it also waits 30 days after the owner last
  answered the G2 banner, so no owner is asked twice in a row. The G2 banner is
  unchanged and reads nothing from this prompt. With the G2 banner off, neither
  applies. The share card, already held back while the G2 banner shows, is now
  also held back while this prompt shows (`sharePromptDecision`). Each screen
  shows one: an admin is never asked for a testimonial, so an admin's card
  never waits. An API test walks a site through every state with the G2 banner
  on and off and checks that one prompt shows at a time, and which.
- **The G2 link: left to the G2 banner, never in this prompt.** Decision 0064
  asks every eligible owner the same way, because G2 forbids review gating
  (asking only happy customers). Offering the G2 link after a positive rating
  would be exactly that. Offering it at every rating would put a G2 ask inside
  a happiness question, and duplicate a banner that already asks everyone. So
  this prompt never shows a G2 link at any step, and the G2 banner, when on,
  still asks every eligible owner whatever they answered here (an API test
  answers with every rating and checks the G2 banner shows to all alike).
- **Two steps, on On site.** One card at the top of On site, like the G2
  banner. Step 1: "How's Entrisa working for your plant?" with three plain
  choices, each a full-width 48px button on a phone: "Working well", "It's OK",
  "Not well", and "Not now". Three words beat a 1 to 5 scale on a phone and map
  cleanly: "Working well" is positive, the other two are not.
  - **Positive:** an optional one-sentence quote, then name, job title and
    company, all optional; name and company are pre-filled from the owner's
    account and the site's name. A checkbox, "OK to publish on entrisa.com",
    unticked by default. Send.
  - **Not positive:** "What could we do better?", one box, said to go to the
    Entrisa team and never be published. No publish checkbox: the request
    schema refuses one with these ratings.
  - **After either send:** "Thank you. Your note went to the Entrisa team." with
    Close.
    Strings are in `staff-en.ts` and `staff-es.ts`.
- **Accessibility.** The card announces its question once, politely (the G2
  banner's live-region pattern); each later step's title takes focus; when the
  card goes, focus moves to the screen's title. Escape anywhere in it is "Not
  now" (on the thank-you, it closes). Every visible label is real; every target
  is 48px; axe passes on every step and nothing scrolls sideways at 390px, in
  both languages.
- **Sending.** A send queues one email to `hello@entrisa.com` (`COMPANY.email`)
  through `outbound_emails`, as cancel feedback does (template `testimonial`):
  the site, the owner and their email, the rating, the quote or the feedback,
  the name, title and company given, and in plain words whether they ticked "OK
  to publish". A quote without the box is marked "NOT OK to publish ... Keep it
  private." The outbox is kicked at once.
- **Publishing is by hand.** Nothing is ever published to entrisa.com or
  anywhere else by the product. The email says so.
- **Dismiss and cooldown.** "Not now" or Escape hides it for 60 days; a second
  ends it for good. A send ends it for good. An answer counts only while the
  prompt is showing, with the row locked first, so a double tap or a second tab
  counts once and sends one email (as `answerReviewAsk` does).
- **What is stored.** Three columns on `review_asks` (migration 0058):
  `testimonial_dismissals`, `testimonial_hidden_until`, `testimonial_sent_at`.
  The audit log gets `testimonial_ask.dismissed` (with the count) and
  `testimonial_ask.sent` (empty). The rating, the quote, the feedback and the
  attribution are stored nowhere but the queued email's row in
  `outbound_emails`, which is how every email is sent, and which goes with the
  organization. No new table.
- **Not after the first audit packet download.** The brief offered it as
  optional. It would need a record of a first download and a second place to
  render the prompt, and eligible owners already meet the prompt on On site,
  the screen staff open first. Left out.

**Rejected:**

- A 1 to 5 star rating: more taps to read on a phone, and the 4 vs 5 split
  tells us nothing the quote does not.
- The G2 link after a positive rating: review gating, against G2's rules.
- The G2 link at every rating, in this prompt: a second G2 ask beside the
  banner, inside a happiness question.
- Storing quotes in a table for a future testimonials page: nothing reads it
  today, and publishing stays a person's choice.
- A switch of its own: the brief approved it to show; it shows only to owners
  who qualify, and the ten-minute setup never meets it.

**Open:** The Spanish copy needs a native speaker's read.
