# 0049 A live "try a check-in" demo

**Status: Proposed.** For the owner to accept. It ships switched off
(`DEMO_ENABLED`), and stays off in production until the owner publishes the
privacy policy's line about it (Privacy Policy 2026-12-6, section 1).

**Problem:** the front page tells a plant manager what a visitor's check-in is
like. Letting them do one, on their own phone, in half a minute, shows it.

**Decided:**

- **One switch, off.** `DEMO_ENABLED`, read like `SCHEDULING_ENABLED`. Off:
  `/try` is the ordinary 404 page, the front page has no demo band, and the
  demo's entry token answers 404 as an unknown one does.
- **A real site, fenced off.** "Sample Foods Plant" (America/Denver), made from
  the food pack at start-up by an idempotent ensure step under an advisory
  lock, with one sample host at an `@example.invalid` address and a fixed
  public entry token, `demo_sample_foods_entry`. It is marked
  `organizations.is_demo` (migration 0022) by a definer function; a trigger
  refuses any other way of setting or clearing it, and a partial unique index
  allows one. An existing demo is left as it is: the ensure step does not
  re-apply a changed pack (delete the site to rebuild it).
- **Nobody signs in to it.** It has no users, and a trigger refuses any user row
  for it. The marking function marks only a site with no users.
- **It never sends an email.** A trigger drops any `outbound_emails` row for it
  before it is stored (no caller inserts with `RETURNING`, so dropping, not
  raising, keeps a demo check-in with a host chosen working); the email claim
  never hands one out, and the sender refuses one if it ever does. There is no visitor SMS today (SMS is leads only).
- **Outside billing and the sweeps.** With billing on, the demo answers without
  a subscription; it never gets one, and checkout refuses it. Deleting
  never-started sites, document reminders, leads (only sign-up creates a lead)
  and counts pass it over.
- **Demo mode on the phone.** A banner on every demo screen ("Demo — use
  made-up details. Everything here is erased every night."), announced once; a
  made-up visitor filled in (Sam Rivera, (555) 010-0123) and nothing remembered
  from or kept on the phone (the server ignores a returning token there, so no
  signature is ever reused). Every demo check-in is a new person, with no
  email kept: everyone starts as the same made-up visitor, and matching them
  would sign one prospect's visit out (as "replaced") when the next one signs
  in. The insurance step is a word about what happens
  there, with no upload, and the server refuses document data for the demo;
  "Try again" after a screening stop; the pass ends with "That's what your
  visitors see." and the free trial. Demo pages are `noindex`.
- **Abuse caps.** 20 demo check-ins per address a day (in memory, keyed as the
  rate limits are, addresses never stored) and 500 demo visits a day in all
  (counted in the database); over either, "The demo is busy right now."
- **Erased every night.** `app.wipe_demo_data()` deletes the demo's visit-side
  rows made before the most recent 03:00 in Denver, under the purge's lock. A
  reuse row pointing at a signature it removes goes too; the newer visit stays. It
  runs hourly, so a restart never skips a night and a second run finds nothing.
  The site's set-up stays.
- **Where it sits on the front page.** A compact band right under the hero,
  before "A clipboard…": it is the highest-intent spot, it is in the first
  scroll on a phone (where the hero stacks), and it leaves the hero's
  illustration alone. Phones get one full-width button; a desktop with a fine
  pointer also gets a QR code (`entrisa.com/try`, so it never changes) and the
  same link reads "or try it on this screen". CSS only, no script.

**Not included: "book a sample delivery".** It would need more than letting the
demo's booking page through the scheduling switch: a fake bill-of-lading step,
the per-address cap on booking routes, and seeding the demo's booking settings.
Left for later.

**Rollback:** migration 0022 is forward only, like every migration here. To undo
it, a later migration would drop the column, the triggers and the demo
functions, and restore the three functions it redefines (from 0003, 0007 and
0012); no code before this one reads them. Turning `DEMO_ENABLED` off hides it.
