# 0095 Adding a location after sign-up

**Status: Proposed (December 17, 2026).** Amends decision 0022 for one action
(adding a location), decision 0067's "no code touches subscription items"
rule for one write (the quantity of the existing item), and decision 0089 so
the site's safety video applies at every location. Everything else in those
stands.

## What was missing

Sign-up made one location and its "Main entrance" QR code, and nothing could
add another. The plan is charged per location (decisions 0010, 0067) and
Checkout counts the locations once, when it starts (decision 0011), so a site
with a second building had no way in short of a second account.

## Decided

- **Who can add.** Owners and admins, from Setup → Locations. Staff see the
  locations (`GET /api/locations`) but not what adding costs and cannot add
  (403). Lowry decided on December 16, 2026 that admins may add a location,
  and so raise the bill. This amends decision 0022 for this one action: every
  other billing change (starting the trial, card, plan, cancellation, the
  60-day refund) stays the owner's alone. The audit log records who added it
  (`location.added`, the user, the location, their role and the new count;
  never the name, as no free text goes in the audit log), and when an admin
  adds one, every owner gets an email saying who added what.
- **What a location gets.** Its name, its time zone (the first location's by
  default) and a "Main entrance" QR code made exactly as sign-up makes one
  (`insertLocation`, shared by both). Visitor types, agreements, rules and
  hosts belong to the site, so the new location uses what is already set up;
  the screen says so.
- **Two steps, nothing before the second.** Name and time zone, then a plain
  confirmation with Stripe's own figures: "Add Dock B? Your plan goes from 1
  location to 2 locations: $98.00 per month. Stripe adds $24.17 for the rest
  of this billing period on your next invoice." (per year on the yearly plan;
  while trialing, the new total starts with the first charge after the trial
  and nothing is charged now; a plan set to end says when, and adding does not
  change that). Buttons "Add location" and "Cancel".
- **The quantity is the number of locations.** After the location is saved,
  in the same transaction, the subscription's one item is set to that count
  with `proration_behavior: 'create_prorations'` (Stripe's default), so Stripe
  prorates; the app never works out a proration. The preview's amount is the
  sum of the proration lines of Stripe's invoice preview
  (`invoices.createPreview`); the new total is the unit price on the
  subscription times the new count, so a site on $39 or $390 keeps its price
  (decision 0067). The stored `subscriptions.quantity` is not written by hand:
  Stripe's `customer.subscription.updated` webhook writes it, as it always
  has.
- **The one item write.** `quantityParams` builds `{ items: [{ id, quantity }],
proration_behavior }` for the subscription's existing item and nothing else;
  `setQuantityWith` refuses an ended subscription and any subscription that
  does not have exactly one item, and writes nothing when Stripe already has
  that quantity. The invariant in `no-price-changes.test.ts` now allows this
  second `subscriptions.update` call and checks that it can write only those
  keys, never a price.
- **No live subscription, no Stripe call.** A site that never started its
  plan, whose plan has ended, or where billing is off
  (`BILLING_PROVIDER=none`) adds the location without asking Stripe; Checkout
  later counts every location. A plan set to end (cancel_at or
  cancel_at_period_end) can still add; the cancellation is left exactly as it
  is. In a trial Stripe prorates at $0 and the trial end does not move
  (checked in test mode).

## One add, however often it is sent

The browser makes a key (a UUID) for each confirmation. The location row keeps
it (`locations.add_key`, unique per site, migration 0053), and adding takes a
per-site advisory lock, so a double tap, a retry, or two tabs with the same
key find the first location and change nothing. Stripe's call carries the
idempotency key `location-add:<org>:<key>`. Two people adding different
locations at once take turns, and each sets the quantity to the count it sees,
so the last one leaves the right number.

## When Stripe fails: roll back

Chosen: **roll back**. Stripe is called inside the transaction that adds the
location; if it refuses, the transaction rolls back (no location, no QR code,
no audit entry, no owner email) and the screen says it could not be added. In
case Stripe made the change and then failed to answer, the app then sets the
quantity back to the count the rollback leaves (best effort, logged if that
fails too). The screen keeps the same key after a request that got no answer
(so a retry finds a location that was made) and takes a new one after an
answer.

Rejected: **keep the location and retry the quantity later.** It needs a
retry queue and a "not yet billed" state, and in the meantime the site has a
location nobody pays for, or an owner sees a total that is not yet true. A
failed add is rare, visible and safe to repeat; a silently unbilled location
is none of those.

Left open: Stripe answers yes and the database commit then fails. The plan is
then one higher than the locations until the next add sets it to the count
again. This needs the database to fail between two statements a few
milliseconds apart; it is logged nowhere today and would be found by
comparing `subscriptions.quantity` with the location count.

## The portal

The Stripe portal could let a customer change the quantity by hand, which
would undo this. In test mode the active configurations (the default, and the
"manage" one of decision 0041) allow plan changes, not quantity. The live
configuration could not be read from here and was not touched; if it ever
allows quantity, Billing and the location count disagree until the next add.

## The safety video at every location

Lowry decided on December 17, 2026 that the site's safety video applies at
every location, not just the first. A site has one video (decision 0089). It
is kept with the first location, which Setup manages, and every location reads
it from there (`videoHome` in `domain/safety-video.ts`). So the following
apply the same way at a location added later:

- The video itself and its version.
- The "Visitors can also watch it at the gate" switch.
- The playback links and captions.
- The walk-in's code: a ticket is made at the gate where it was asked for,
  and counts only there.
- The invite's pre-watch.
- The rules for which version counts (decisions 0089 and 0092).

What a watch is does not change: a full watch of the current version, never
skipped ahead. A watch counts wherever it was made: a phone that watched at
one location is covered at another, until the video is replaced.

## What still assumes one location

Checked with two locations in a local site (December 17, 2026):

| Screen                                      | With a second location                                                                        |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| QR page and poster                          | Per location: each location's "Main entrance" code and poster; the site's first first.        |
| On-site list and visit log                  | Every location's visitors; the row does not say which location (the visit page does).         |
| Roll call                                   | Site-wide: everyone on site at any location, one list.                                        |
| Audit packet                                | Every location; each visit's day at its own location; the packet's times in the first's zone. |
| Kiosk ("Tablet at the door")                | First location only.                                                                          |
| Scheduling (booking page, hours, doors)     | First location only.                                                                          |
| Pre-registration invites                    | First location only.                                                                          |
| Safety video                                | **Every location** (above): the same video, switch, walk-in code and version rules.           |
| Paper sheets, previous records, setup forms | Filed under the first location.                                                               |
| Procedure document                          | First location's name and time zone.                                                          |
| Auditor link, refund dates                  | First location's time zone.                                                                   |

Follow-ups, not in this change: a kiosk per location, booking and invites per location, the
location on on-site and log rows, roll call per location, removing a location.
