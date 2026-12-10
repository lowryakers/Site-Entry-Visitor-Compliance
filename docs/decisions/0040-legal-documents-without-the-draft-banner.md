# 0040 The legal documents lose the "draft, pending attorney review" banner

**Decided (December 10, 2026, by the owner):**

- **No banner.** The Terms, Privacy Policy and DPA no longer say "draft, pending
  attorney review", and `legalPage()` no longer turns that sentence into a
  yellow box. The first line of each document is now the version and the
  effective date, which makes no claim about review either way. No attorney has
  reviewed these documents, and nothing on the site says one has.
- **New versions, old files kept** (decision 0020): Terms `2026-12-2`, Privacy
  `2026-12-4`, DPA `2026-12-2`, all effective December 10, 2026. Each new Terms
  and DPA file differs from its predecessor only in that first line.
- **Privacy 2026-12-4** also: lists Resend, not Postmark, as the service that
  sends email (production sends through Resend; the code still supports both,
  see `docs/deploy.md`); and says where data lives and how long backups are
  kept: the United States (Railway, US West), backups up to 27 days, so deleted
  data can remain in a backup that long.
- **Sign-up screen** says, under the Start button, that the card is charged
  automatically after the trial, with both prices (from `PRICES`) and how to
  cancel, in English and Spanish.

**Not changed, on purpose:** the front page, including the Pricing paragraph,
the Refund & Cancellation section and the footer (still compared byte for byte
with `stripe-reviewed.html`); DPA wording about subprocessor notice or the
liability limit; any Terms wording about discounts. Those items were not
approved in this change.

**Supersedes** the "Later" line in decision 0020 about marking the documents
final "once the attorney has reviewed them": the banner is gone without a
review. If an attorney reviews them later, that is a new version.

**Still true:** customers who accepted an earlier version keep that record; a
new sign-up accepts the versions the form shows (the server refuses a
mismatch). Privacy section 9 and Terms section 10 promise 30 days' notice of a
change that materially affects customers. Before any customer has signed up
that does not apply; once one has, decide whether a notice is due.
