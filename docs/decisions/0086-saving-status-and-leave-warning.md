# 0086 Setup says "Saving…", and leaving mid-save asks first

**Status: Accepted (owner, December 14, 2026).**

**Problem:** every "Saved" in Setup appeared only after the awaited request
came back, and nothing showed in between. A staff member who tapped Save and
then a tab, Back or reload while the request was still in flight lost the edit,
and the screen said nothing about it.

**Decided:**

- **"Saving…" from the moment a save is sent** until the server answers, then
  "Saved" (or the failure, as before). It is the same polite status line the
  "Saved" was in, so a screen reader hears both. Every Setup line that said
  "Saved" does this: the save rows (site color, welcome line, fallback,
  agreements, visitor types), the Entrisa-line switch, scheduling, field labels,
  and the expired-document and retention settings.
- **One pending-saves tracker** (`apps/web/src/staff/pending-saves.ts`) counts
  every save in flight across the staff app, several at once included.
  `useSave` runs a save through it and is the only way to make the state the
  status components (`SaveRow`, `SaveStatus` in `staff/parts.tsx`) read. Saves
  with no status line of their own (making or copying a visitor type, retiring
  an agreement, the webhook) are counted with `trackSave`.
- **Leaving while anything is in flight asks first.** A reload, closing the tab
  or going to another site get the browser's own `beforeunload` prompt. The
  app's own links, its `navigate()` calls, and Back and Forward get a small
  modal dialog in the staff member's language, with "Stay on this page" first
  and focused, and Escape meaning stay. Staying keeps the page, the edit and
  the save, which then lands. With nothing in flight, nothing is asked.
  An unsaved edit that was never sent is not covered: this is about saves
  already on their way.
- **Back is caught before the router sees it.** wouter's own `popstate`
  listener is registered when the app starts, before the staff code loads, and
  on `window` listeners run in the order they were added, even a capturing
  one. So the staff router reads the address from its own location hook,
  which hears a Back only once leaving is allowed and puts a refused one back
  before anything renders.
- **Enforced** by `apps/api/test/invariants/save-status.test.ts`. A staff
  string whose English starts with "Saved" or "Saving…" (found by its text, so
  new ones are covered) may be named only in `staff/parts.tsx`. No screen
  writes "Saved" itself, and only `useSave` makes a save state. The one
  exception, listed in the test, is a late document's upload status, which the
  upload engine sets only after the server confirms the file.

**Rejected:**

- **`window.confirm` for in-app moves.** It is accessible, but it can't be
  styled or screenshotted, and on a phone it reads as a browser error rather
  than the app.
- **Counting every staff POST in `api.ts`.** That file is in the visitor's
  initial JavaScript. Signing out and starting Checkout would then also trip
  the warning.
