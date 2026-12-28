# 0128 Kept sign-ins said once, captions that come back, a list that never goes back, and fewer skipped tests

**Status: Proposed (December 28, 2026)**, PR 9 of the nine fixes from the
read-only review of main at 6e34f5a. Four bugs (L2, L3, L4, L6) and the
skipped tests the flake audit counted. Builds on decisions 0090, 0094, 0120
(the queue), 0050, 0059, 0062, 0118 (the video), 0071 (On site now and the
offline roll call). Amends 0062's reload rule; adds a line to 0094.

## L2: one cleanup per wake-up

`keepSending` (`apps/web/src/entry/phone-offline.ts`) runs the 7-day cleanup
and sending on focus, pageshow and visibilitychange. A phone picked up again
fires all three together, so three runs went at once. Each reads the kept
sign-ins, says each expired one and deletes it, and waits for IndexedDB
between them, so with two expired sign-ins the first run said the second one
again: three "not sent" lines for two sign-ins.

**Decided:** `sendWaiting` runs one at a time (`oneAtATime`, the queue's own
rule). A call while it runs shares it and asks for one more run straight
after, which finds nothing left to say. This also keeps the phone's cleanup
from running beside its own send.

## L3: a sign-in the site says is too old is said

The server refuses a kept sign-in older than 7 days by its clock (410
`offline_expired`). The queue (`kiosk-queue.ts`) forgot it with no callback,
so a phone dropped it with nothing on screen, against 0094's "nothing is
dropped silently". Its kept sign-out was then sent for a visit the site never
had, and the phone said "Your sign-out … was not sent. The site could not
accept it.", a line about the wrong thing.

The server corrects the phone's clock (`recordedOnServerClock`), so this
happens when the 7 days end while the send is on its way: rare, never silent.

**Decided:** the queue gives such a sign-in to `onExpired` before it forgets
it (one branch, the file's only change), and the phone passes the same
callback as for its own 7 days: "Your sign-in from … was not sent. It waited
more than 7 days for signal. Please tell site staff." Its sign-out, its pass
and the phone's pointer to that pass go with it, unsaid: the sign-in's line
covers the visit. A kiosk passes no callback and only deletes it, as before.

## L4: "See how it works" version 11

Version 10 (`/site/video-v10.js`) took the captions off for good on the first
media error after they went on, and reloaded from 0. That rule was for iOS
18.7, where a `<track>` stops the video before it plays (0062). But any media
error did it, a weak signal mid-play included (network error 2): a Spanish
page lost its default Spanish captions, the visitor was sent back to the
start, and a press of play still pending showed "The video did not start
here" 8 seconds later, over a video that was fine.

**Decided** (`/site/video-v11.js`; v10 is deleted, the page names v11):

- A media error once the metadata had loaded reloads the same file. The
  tracks come off and go on again once the new metadata is in, still only
  added by the script after `loadedmetadata` (0062). They are as they were:
  the person's choice with the Captions button, or the page's default
  (Spanish on a Spanish page, none on an English one).
- The player is put back where it stopped, paused. No script calls `play()`
  (0050, 0059: versions 3 and 4 never started on an iPhone that way): the
  visitor's tap plays it on.
- A pending press of play is forgotten at the reload, so no "did not start"
  note follows it.
- It reloads again after each later error, as long as the video moved on
  since the last reload. A connection that drops now and then never loses the
  captions.
- **Only when a reload with the tracks fails again before the video moved at
  all** (iOS 18.7's case, decision 0062) is it tried once more without them:
  then `data-captions="off"`, the Captions button hidden, and "captions-off"
  in any note's code, as before. Captions that stop the video from playing are
  the one case where the video wins. An error after that with no progress, or
  an error before any metadata (a file that cannot load), shows the note at
  once, so it never reloads without end.

## L6: On site now never goes back to an older list

`OnSitePage.tsx` reloads the list every 30 seconds and after each sign-out by
staff, so two loads can be on their way at once. Whichever answered last was
applied, so an older answer could bring back a person signed out since, and
that list was saved for a roll call started with no signal. And a sign-out
that failed set the page's "failed" flag, which the reload right after it
cleared: the error was gone before anyone read it.

**Decided:**

- Each load takes a number; only the latest one asked is applied (and saved
  for the offline roll call). An older answer, or an older failure, is
  ignored.
- A failed sign-out is said by name, with **Try again** and **Dismiss**,
  until one is tapped: "Rosa Muster was not signed out: Entrisa could not be
  reached. Try again." / "No se registró la salida de Rosa Muster: no se pudo
  conectar con Entrisa. Inténtelo de nuevo." (`onSite.signOutFailed`,
  `onSite.signOutRetry`, `onSite.signOutDismiss`, in `staff-en.ts` and
  `staff-es.ts`). It is a warning notice (role alert), checked with axe.

## Skipped tests

The flake audit counted 102 skipped on the tablet, 49 on the iPhone and 23 on
Android on main.

- **Five dead `isMobile` skips removed** (certificate-emails, invites,
  returning-check, safety-video, visitor-badge). `test.skip(({ isMobile }) =>
!isMobile)` never fires: the Galaxy Tab project is `isMobile` too, so their
  36 tests already ran on the tablet (that is how #209 was found). Nothing
  changes in what runs; the lines that said otherwise go.
- **No-reload variants of the offline reload tests** (kiosk, phone, roll call
  ×2). Those skip WebKit: Playwright's WebKit cannot load a page with the
  network off, even from a worker's cache. The variants run on every device
  and check the same with no page load (`e2e/offline-worker.ts`): the worker
  controls the page, keeps the page and every built file it loaded, and serves
  those files with the network off (in Chromium a fetch from the page proves it; Playwright's WebKit failed most such fetches with the network off while the worker held every file, 3 runs of 4 on one commit, so there the worker's cache is read directly); what was kept survives the screens being
  opened again in the app; and it is sent once the signal is back. Broken on
  purpose: a worker that keeps no files fails them.
- **header-fit (×4)** runs on the iPhone too, once per engine; the tablet's is
  Chromium again and stays skipped.
- **feature-request keyboard (×2) and the keyboard booking** run on every
  device. WebKit's Tab reaches buttons and links only with its "tab to links"
  setting (Safari's "Press Tab to highlight each item"); otherwise Alt+Tab
  does. `e2e/keyboard.ts` finds which on two buttons of its own, per page,
  never assumes it. One difference stays: Playwright's WebKit leaves the page on a Tab from an element the page focused itself (Help's heading, tabindex -1; focus went to the body on every press in CI), so there the Tabs start at the Request button; the dialog is keyboard only on every engine. The phone's no-reload variant stops early in WebKit: the app fetches a screen's file before each import (`retryable-import.ts`), and Playwright's WebKit fails every page request with the network off even where the worker holds the file, so there it checks the worker and the second visit opening from the kept form ("Welcome back"), and the sign-in and sign-out with no network run in Chromium. Safari takes those files from the worker; Playwright's WebKit cannot show it.
- **The five SCREENSHOTS-only tests are deleted** (billing-discount,
  per-location-permissions, review-ask, share-prompt, visit-search). Each drew
  states its own file already asserts in English and Spanish on every device
  (axe, no sideways scroll); they checked nothing and showed as 15 skips. The
  pictures in `docs/screenshots/` stay; the suite saves pictures of each run's
  screens under `apps/web/.e2e/screenshots/` already.

## Checked

Each new test fails on 6e34f5a and passes with the fix:

- L2: two kept sign-ins past 7 days, then focus, pageshow and
  visibilitychange at once: three lines on main, two with the fix.
- L3: a kept sign-in and its sign-out, the site answering `offline_expired`:
  main said "signOut refused" and nothing of the sign-in; the fix says the
  sign-in, once, and nothing for its sign-out.
- L4: a network error mid-play on a Spanish page (captions back, Spanish
  showing, back where it stopped, twice); a media error as play is pressed (no
  "did not start" at 8 s); and the iOS case (once with the tracks, once
  without, then the note).
- L6: a held poll answered after a sign-out (main showed the person again);
  a failed sign-out still said after the reload (main: no alert), EN and ES.

Initial JavaScript: 88.4 KB gzipped of 90, unchanged.

## Rejected

- **A timeout or a retry for the overlapping runs.** The runs were not slow;
  they overlapped. One at a time is the queue's existing rule.
- **Calling `play()` after the reload.** It is what never started on an
  iPhone (0059); the position is kept, the tap is the visitor's.
- **Keeping the captions on through every error, iOS included.** On iOS 18.7
  the video would then never play; the drawn headlines and the transcript
  carry the words.
- **Taking the screenshots tests to every device.** They would repeat checks
  the same files make, at the cost of minutes per run.
