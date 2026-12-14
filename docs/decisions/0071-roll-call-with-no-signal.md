# 0071 Start a roll call with no signal

**Status: Accepted (owner, December 14, 2026).** Amends decision 0018 (evacuation
roll call). It does not replace it.

**Problem:** 0018 built the roll call for one bar of signal: taps are kept on the
phone and resent. But **Start** needed the server, because the server took the
snapshot of who was signed in. A warden standing in a parking lot with no signal
at all could not start one, and a phone that had dropped the page could not even
open the app.

**What existed before this:** a tap showed at once, was kept on the phone
(`rollcall:<id>` in localStorage, visit ids and true/false) and resent every few
seconds and when the connection came back; marks were idempotent on the server.
Start, the snapshot and the app itself needed signal.

**Decided:**

- **The phone keeps the last "On site now" list.** Each time On site now loads,
  the staff app keeps the list on the phone: each person's name, type, company
  and visit id, and the time it loaded. No host, documents or times of arrival.
  With no signal, On site now shows that list, labelled "No signal. This is the
  list saved on this phone at 9:42 AM."
- **With no signal, Start roll call works from that list.** The phone makes the
  roll call's id (a random UUID) and takes its start time from its own clock.
  Taps are kept on the phone as before. When signal returns, the phone sends the
  start (id and time), then its taps.
- **The screen says so, plainly:** it is working from the list saved at 9:42 AM,
  people who signed in on other phones since then may be missing, and taps are
  sent when the signal is back. With no saved list, it says to start the roll
  call when the signal is back.
- **The server builds the list from the start time,** not from when the start
  arrived: everyone signed in at that moment (in by then, not yet out). So the
  record says who was on site when the alarm went, whatever the phone had saved.
  Someone who signed in on another phone after the start is not on it (0018);
  someone who signed out after the start is.
- **A start sent twice is one roll call.** The id is the phone's, and a start
  with an id the server already has answers with that roll call. An id another
  site already used is refused (409); with random ids that does not happen by
  chance.
- **Start times are checked.** More than 2 minutes ahead of the server's clock
  is refused, as is more than 12 hours ago (one shift: a phone that comes back
  the next day cannot add a roll call to yesterday). A start up to 2 minutes
  ahead is taken as now, so a roll call never finishes before it started. The
  phone shows "could not be saved" and its taps are dropped.
- **One roll call at a time per site (0018) still holds.** When a start arrives
  and another roll call is running, the two join into whichever started earlier:
  - The later one's row stays, with `merged_into` pointing at the earlier one:
    the record that this warden started one too, and when. It has no people and
    is not listed as a roll call of its own (history, the audit log's
    `roll_call.joined`).
  - If the arriving start is the earlier one, it becomes the roll call. The
    running one's people and marks move to it (the first mark stands).
  - If the arriving start is the later one and came from a phone with no
    signal, the people signed in at its start time are added to the running
    list. That warden already had those names in hand and may be looking for
    one of them; a join never takes a name off a warden's screen. A phone that
    joins with signal adds nobody: it had no list of its own.
  - A phone still holding the id it started with reaches the joined roll call:
    reading, marking and finishing by that id go to the one it joined. The
    phone switches over, keeps its unsent taps, and says "Another staff member
    started this roll call first."
  - A start that arrives after the other roll call was finished does not join
    it: it becomes a roll call of its own, so its marks are kept.
- **The app opens with no signal.** A small service worker (`/app-sw.js`,
  registered by the staff app, for `/app` pages) keeps the app's page and its
  built files. The page is always fetched first and the kept copy used when that
  fails, so a deploy still reaches every phone with signal. It never keeps an
  API answer. The staff app also keeps who is signed in (the same fields
  `/api/me` returns), so it can open with no signal.
- **Device-kept data is the signed-in staff member's.** Everything the app keeps
  for this is in the phone's localStorage under keys that name the staff member
  (`entrisa:session:<user>`, `entrisa:on-site:<user>`, `entrisa:roll-call:<user>`).
  Signing out removes all of it, before the sign-out request is sent, signal or
  not; so does the server saying the session has ended. When another staff
  member signs in on the same phone, anything left by someone else is removed.
  The privacy notice should say that the staff app keeps the On site list and
  an unsent roll call on staff phones until sign-out.

**Changed in the schema (migration 0032):** `roll_calls.merged_into` (nullable,
`(org_id, merged_into) REFERENCES roll_calls (org_id, id) ON DELETE CASCADE`),
and the one-open-roll-call index now counts rows with `merged_into IS NULL`.
`RollCall` and `RollCallSummary` are unchanged. A reader of `roll_calls` skips
rows with `merged_into` set; their people are on the roll call they point at.
The audit packet (decision 0070) does: its cover count, its roll-call section
and the roll-calls spreadsheet list the joined roll call once. The cascade lets the retention purge delete a roll call
and the starts that joined it in one statement. `POST /api/staff/roll-calls`
takes an optional `{ id, startedAt }`; `/api/me` returns the user's id.

**Rejected:**

- **Building the list on the server from the phone's saved list.** The saved
  list can be minutes old; the record has to say who was signed in at the
  alarm. The phone's list is what the warden works from until the server's
  arrives.
- **Keeping the second roll call as its own record.** Two lists for one alarm,
  each half marked, is the confusion 0018's one-at-a-time rule prevents.
- **Joining into whichever reached the server first.** The record would start
  at the later time and leave out people who were there at the alarm.
- **Caching API answers in the service worker.** Personal data would then sit
  in a second place, outside what sign-out clears.
- **No limit on how old a start may be.** A phone found in a drawer a week
  later would add a roll call to a day that is already closed.

**Later:** the tap's own time sent with each mark (today the server records when
it received the mark, as 0018 did); staff and employees on the list (0018).
