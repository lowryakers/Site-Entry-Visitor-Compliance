# 0127 A typed field's state follows what is in it

**Status: Proposed (December 28, 2026)**, a fix to how the staff screens'
typed fields keep their state (`useFollowsTyping` in `apps/web/src/ui/ui.tsx`).
It applies the rule sign-up got in #100 to every Setup form, in a way that
also keeps each form's main button right.

## What happened

On iPhone (WebKit) the Setup forms lost typed text three times before this
work: hosts.spec (December 19), team.spec (December 18) and staff-look.spec
(December 13). Each time the name and email were filled in, "Add person" or
"Send invitation" stayed off, and the test ran out its 30 seconds. All passed
on re-run. Two of the three were on branches that already had #89 (a load
repeating on every render) and #163 (Setup waiting for every card).

This work caught it once more on main's code (team.spec, 1 of 90 iPhone runs;
hosts.spec and staff-look.spec 0 of 90 each). The failure dump showed:

- the focused element was the Team form's email field (`#_r_7_`), and it was
  **empty**;
- it had the id it gets on Setup's first draw, so **the form was not mounted
  again**; the field never lost focus;
- "Send invitation" was off, so the form's **state was empty** too.

A field controlled by React shows its state, and React writes that state back
into the field on every redraw. React updates the state only for a change it
counts. A value that reaches the field through the value setter React watches
(autofill can do this) passes unseen, and the next redraw erases it. Setup
redraws many times as its fourteen late loads land, which is exactly when a
test, or a person who opens Setup and starts typing, fills it in. #100 found
the same thing on sign-up, where its recorded input events showed the text
arriving and then being emptied. Nothing in Setup resets a form's state on a
load, and no form is mounted again (the new test checks both for every form).

The natural failure is rare (about 1 in 90 runs of the one test), so the new
test does not wait for it. It fills each field the way React does not count,
then lets the page's loads land. On main every Setup form that a later load
redraws loses its text and leaves its button off: Hosts, Team, the site look
(brand color, welcome line, the fallback sentence and phone), visitor types
(a new type, field labels), Locations, Emails, Scheduling, Integrations
(webhook, Teams, Google Chat), paper sheets, both people lists, and "Start
from your current form".

## Decided

- **A typed field listens for its own input events**, and every change
  reaches its state whether React counted it or not
  (`useFollowsTyping`). The next redraw then writes back what is already
  there. React's own `onChange` stays. When both run they carry the same
  value, so a handler sees the same value twice, never a different one.
- `TextField` and `LocalizedFields` use it. The raw fields in Setup (the brand
  color's hex code, the people-list box, the paper sheet's names and search,
  the pasted form, a scanned sheet's rows, an agreement's months) use it
  through `TypedInput` and `TypedTextarea`, which are plain `<input>` and
  `<textarea>` elements with the same props.
- Fields stay controlled. Unlike #100's uncontrolled sign-up fields, a form
  can still clear itself after a send ("Add person" empties the name and
  email), and its button can still depend on what is typed.

## Rejected

- **Uncontrolled fields, as in #100.** They keep the text on screen, but the
  state stays empty, so a button that waits for the text stays off. That is
  the failure seen here. Forms that clear after a send would also need a
  reset of their own.
- **Reaching into React's private value tracker** to make it count the
  change. It would work for every field at once, but it relies on React
  internals that can change in any release.
- **Holding back the late loads, or retrying in the tests.** The loads are
  not wrong, and a retry hides the loss instead of keeping the text.

## Checked by

`apps/web/e2e/form-mounts-once.spec.ts` finds every Setup form on the page:
each section in Setup's own section list (from its menu), each form behind
an opening button or a closed `<details>`, and each Setup page a section
links to. For each page it holds every GET to `/api` and releases them one
at a time, typing into each field as it appears. It does this twice, once as
Playwright types and once the way React does not count. After all the loads
have landed, each field must still be the element that was typed into, must
still hold what was typed, and its main button must be on. A form added
later is covered without anyone listing it. A form behind a new kind of
opening button needs its label added to `OPENERS`.
