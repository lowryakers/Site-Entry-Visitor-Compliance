# 0069 Cancel with no trap

**Status: Accepted (owner, December 14, 2026)**

Amends decision 0038 (the reason step before cancelling). It does not replace
it: the reasons, the coupons, the 12-month rule and the fallback all stand.

**Decided:** the cancel screen asks for a reason but no longer needs one, says
first what cancelling means, and offers every record to download before the
owner goes to Stripe.

## The screen, top to bottom

1. **What happens.** "Nothing more is charged after {date}, the end of your
   current period." and "Your records stay downloadable until {date}, 30 days
   after your plan ends." The first date is the trial's end for a trial and the
   current period's end otherwise (decision 0037); the second is that date
   plus the 30-day export window (decision 0021, `EXPORT_WINDOW_DAYS`, now in
   `@app/shared/retention` so the API and the screen read one number). Without
   a date from Stripe, the same two lines without dates.
2. **Download everything now.** An audit packet (PDF) and a spreadsheet (CSV)
   of the whole history. See below.
3. **The reasons**, with "(optional)" in the question. Nothing is preselected.
4. **"Skip and cancel"**, directly under the reasons: straight to Stripe's
   cancel page with no reason sent, whatever is picked, so no offer.
5. The note for three reasons, then "Continue" and "Keep my plan", the same
   size and weight as before. "Continue" is never disabled: with nothing
   picked it sends no reason, like "Skip and cancel".

## A reason picked still reaches its offer

Nothing about the offer changes. A reason picked goes to the server, which
chooses the coupon exactly as decision 0038 says (the percentage coupons,
checked at start-up, an offer hidden when its coupon cannot be read).

With no reason:

- the portal is opened on cancelling with no coupon, and Stripe is not asked
  about discounts;
- no `retention_events` row is saved (there is no reason to keep, and the
  12-month offer limit counts offers shown, of which there was none). So
  skipping never uses up an offer: an owner who skips, comes back and picks a
  reason still gets the one that fits;
- a note sent without a reason is dropped, never kept or emailed;
- the audit log still records `billing.cancel_started`, with
  `{ reason: null, couponOffered: false }`.

No migration: `retention_events.reason` stays `NOT NULL`.

## Download everything now: the whole history within the one-year limit

Exports accept a year at a time (`ExportQuery`, 366 days) and at most 5000
visits per file (`EXPORT_MAX_VISITS`). Neither limit changes, and the two
export routes are not touched. Instead:

- `GET /api/staff/exports/history` answers the site's whole history as the
  fewest ranges the export routes accept, newest first: from the first day the
  site has a record of (its first visit, or the earliest day a previous-system
  file covers, decision 0060) to today at the site, 365 days a range, end to
  end with no gap or overlap. Records past the site's retention period are
  already deleted (decision 0021), so this is everything there is.
- The screen links each range to the existing `visits.pdf` and `visits.csv`.
  With one range (every site today, and any site younger than a year) that is
  one packet and one spreadsheet. With more, one pair per range, each named by
  its dates.
- **Roles:** the history route is for owners and admins, like the exports
  themselves. Each file is made by the export routes as they are, so who may
  download, the audit log entry (`visits.exported`, with its dates) and the
  file are the same as from the visit log. The cancel screen itself is the
  owner's.

**Rejected:** one file for the whole history. It would need the year limit
lifted for one path and still meet the 5000-visit limit on a busy site,
failing at the moment an owner is leaving. One tap starting two downloads was
also rejected: phone browsers block or ask about a second automatic download,
so the packet and the spreadsheet are two links under one heading.

**Known limit:** a single range with more than 5000 visits answers "choose a
shorter range", as on the visit log. No site is near it today.

## Fewest clicks (decision 0012)

From Billing to Stripe's confirm is three taps: "Cancel plan", "Skip and
cancel", and Stripe's "Cancel plan". Before, it was four (a reason had to be
picked before "Continue"). `apps/web/e2e/cancel-no-trap.spec.ts` counts them
against the billing double. The ten-minute budgets do not change.
