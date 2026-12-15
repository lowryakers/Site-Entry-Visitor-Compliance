# 0081 "Welcome back" for a returning visitor, and the pass as a badge

**Status: Accepted (owner, December 14, 2026)**, as PR-M of the December 14
build plan. No migration: everything here is on the visitor's own phone and in
the web app.

Wording clarified (owner, December 15, 2026): all of a type's questions are on
one screen; each is answered on its own.

**Problem:** a returning visitor on their own phone did nearly the first visit
again: choose the type, scroll past their own details, answer the questions,
Continue. And if they left without signing out, they first met "You're signed
in here" for a visit staff had already closed. At the door, the pass looked
the same every day, so a guard could not tell today's from last week's at a
glance.

## Decided

### "Welcome back"

- **When.** On the visitor's own phone, at a QR poster where this phone signed
  in before, when the phone remembers who they are (decision 0035's details,
  kept after a sign-in) and those details still pass today's rules. Never on a
  kiosk, the live demo, a staff preview or a booking's check-in link.
- **What it shows.** "Welcome back, Jane." "Same company and host as last
  time?", then the company, the host, and the visitor type where the site has
  more than one. Under that, only what is new this time: each agreement to
  sign (new wording, an expired period, or one the site asks for every visit)
  and each document to give again (expired, or no longer on file). Then the
  site's questions, empty. One primary button, **Sign in**. "Something
  changed? Edit" opens the full form (the type choice where there is one),
  everything filled in; "Not Jane? Start over" forgets the phone's details, as
  on the details screen.
- **What the phone keeps for it.** Per QR code, the visitor type and host
  chosen last time (`last-visit:<entry token>`), beside the details and the
  returning token it already kept. A host no longer on the site's list is left
  out. "Not you?" clears it with the rest.
- **The questions are asked fresh, every visit (decision 0021).** No answer is
  kept, filled in or remembered; the phone stores exactly the three fields
  above. The browser suite checks every stored value on the phone for the
  questions' keys.
- **Checks as it opens.** It asks the site which agreements are covered (only
  with a token, an email and a reusable agreement, as in decision 0035) and
  whether each document this phone gave before is on file and current. Each
  answer is used once: at Sign in, or at the details' Continue after Edit when
  the type and email are unchanged, so a crew on one Wi-Fi is not counted
  twice (decision 0065). A check that fails, or says "too many requests",
  covers nothing; Sign in then asks as the details screen does, with the same
  waiting and Try again. The site decides again at sign-in, as before.
- **After Sign in.** Only the documents to give again, then only the
  agreements to sign, then the pass. Back from those leads to "Welcome back".
- **A pass left open.** When the phone holds a pass, it asks the site whether
  that visit is still open (alongside the form's own load). Closed, signed out
  or gone, the pass is forgotten and the visitor goes straight to "Welcome
  back". No answer within the usual 8 seconds: the pass is offered, as before.
- **A first visit pays almost nothing for it.** Everything only a returning
  visitor needs is in its own file, fetched as soon as the page sees a
  remembered visitor or a kept pass, in parallel with the form: whether
  "Welcome back" applies, what the phone keeps of the last visit, the checks
  with the site and their one-time reuse, and the open-pass check. A first
  visit writes the last visit after its sign-in, from that same file. The
  initial JavaScript grows by 0.8 KB (87.2 to 88.0 of 90 KB): the English
  text (rule 5 keeps it in `en.ts`), the step routing the sign-in flow itself
  owns (the "Welcome back" step, where Back leads, which documents to ask
  for, the step count) and the state that waits on the open-pass check.

### A site with one visitor type

Already skips the type choice (since the first visitor path). Nothing changed.

### The pass as a badge

- Name (largest) and company large, then the host and the time in.
- **A color of the day, and its name written on it** ("BLUE", "AZUL"), so
  color is never the only cue (WCAG 1.4.1). Seven colors in turn, so two days
  in a row never share one; each takes white text at 4.5:1 or more.
- **The day it was signed in**, in the phone's time zone (the phone is at the
  site), never today's: a pass left open overnight keeps yesterday's color and
  stands out the next morning. The live clock stays.
- Signed out, the pass is gray and names no color.
- Lives in the pass's own on-demand file: nothing added to the first download.

### Budgets (decision 0012)

- `RETURNING_BUDGET` was 5 actions / 3 screens. It is now **4 actions / 2
  screens**, and **at most 1 action beyond the questions**. The eval's food
  plant visitor has three questions, so 3 answers + Sign in. A type with one
  question takes 2 actions, the plan's target. The eval also no longer has an
  uncounted tap past "You're signed in here": its first visit is closed for
  the visitor, as staff or the end of day would, and the return starts at
  "Welcome back".
- `BUDGET.visitor` (a first visitor) is unchanged at 9 / 4: nothing here
  touches a first visit.

## Rejected

- **One tap for "none of these apply".** It would reach 2 actions for every
  type, but it changes how screening is asked. The owner decided (December
  14, 2026): screening stays as it is, each question answered on its own,
  with no pre-filled answers and no single tap for all of them, asked fresh
  each visit, answers never stored.
- **Remembering the answers** from last time, even as a suggestion: decision 0021.
- **Today's color on every open pass.** An old pass left open would then look
  current.
- **A word list separate from the color.** Two things for a guard to learn;
  the color's name is enough to meet WCAG 1.4.1.

## Not decided here

- **Staff seeing today's color** (On site, the poster). Useful to a guard; a
  follow-up.
- **A booking code** on "Welcome back": a driver with a code taps Edit.
