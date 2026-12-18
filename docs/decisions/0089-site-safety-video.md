# 0089 Site safety video

**Status: Accepted (owner, December 14, 2026)**, as PR-Q2 of the December 14
build plan (the owner's option (a)). Migration `0049_safety_video.sql`.

**Problem:** many sites show visitors a safety video before they go on site.
Today that happens on a TV in the lobby, with nothing on record. The owner
wants it on the visitor's phone, before arriving where possible, and on record:
who watched which version, and when.

## Decided

### The owner's video

- **One MP4 per site, up to 200 MB**, added in Setup ("Safety video"), by owners
  and admins. Kept in the private bucket like every other file (decision 0058):
  a ticket, the browser's own PUT, then the API checks the object outside any
  transaction: the declared size, the type, and its own first 4 KB, which must
  be an MP4's `ftyp` box naming an MP4 brand (QuickTime is refused). It copies
  it to a key no signed PUT names, works out the SHA-256 over the copy on the
  server (the browser declares no hash for a video), and only then records it.
  Only the copy is kept. A file that fails the check is refused and deleted.
- **Copying and hashing take time in proportion to size.** For this upload
  only, never a visitor's path, the bucket's copy and hash each get 5 seconds
  plus one second per 4 MB (200 MB: 55 s), and the check as a whole gets
  3 s plus twice that. The owner sees "Uploading… n%" and then "Saving…" (the
  save is tracked, decision 0086). If the bucket is slower than that, the owner
  is told to try again in a minute; nothing is recorded.
- **Without a bucket** (development, tests and CI: `S3_*` unset), the video is
  the request's raw body, **at most 20 MB**, kept in Postgres, and served by the
  API itself with byte ranges, reading only the asked-for range in SQL. A larger
  file is refused with "The video is larger than 20 MB" (one byte over the
  limit), or the framework's 413 beyond that. It is never streamed whole
  through memory. Production has the bucket.
- **Versions.** Each upload is the site's next version (1, 2, …). The earlier
  version's row stays, with its number, size and SHA-256, so a watch of version
  N still says what N was; its file is listed for deletion in the same
  transaction, and its captions go. "Remove" does the same without a new
  version: visitors are no longer asked.
- **Captions (optional):** a WebVTT file each for English and Spanish, at most
  256 KB, checked to start with `WEBVTT`. Served from this origin as
  `text/vtt` with the same sandboxed headers as a document, so the tracks are
  same-origin. The visitor's language's track is on by default.
- **The demo site never has a video** (refused), so its nightly wipe never meets
  a watch.

### Playing it

- **Short-lived signed links.** The page asks for the video
  (`GET /api/entry/:token/safety-video`, `GET /api/invites/:token/safety-video`,
  or Setup's preview) and gets the bucket's signed GET for **20 minutes**, with
  `video/mp4`, inline, `private, no-store` fixed in the signature. Phones seek
  with byte ranges; the bucket answers them. When the link runs out mid-video
  (a long pause), the player asks for a new one and goes on from where it was.
  No YouTube, no Vimeo, nothing public.
- **The site's security rules change in one place only:** with the bucket on,
  `media-src 'self' <bucket origins>` is added to the CSP, the same origins
  `connect-src` already has for uploads. Nothing else changes; without a bucket
  there is no `media-src` at all (`default-src 'self'` covers the API's own path).
- **The player** is the browser's own, inline (`playsinline`), with no download,
  speed or picture-in-picture menu. It loads only when the step opens: its code
  and its words are their own file (`SafetyVideo`), and the visitor's first
  download only knows the file exists.

### When a watch counts

- **Played to the end without skipping ahead.** The player keeps the furthest
  point reached by playing. A seek past it goes back to it ("Skipping ahead is
  off"); seeking back is fine. Faster than normal speed is set back to normal.
  At "ended", the watch counts only if everything up to the end was played; then
  Continue opens. This is the player's own measurement, on the visitor's phone,
  like a signature drawn there: a determined person could fake it, and the
  record says only what the phone's player reported.
- **Only the current version counts.** A replaced video needs a fresh watch: the
  invite page, the gate and an earlier visit's watch all count for nothing once
  the owner replaces it.
- **Where:** on the invite page (offered after the details and signatures are
  saved; "Watch it at the gate instead" where the site allows it), or at the
  gate as a step before the agreements. A returning phone (decision 0035's
  returning token, never a kiosk) that watched this version on an earlier visit
  is not asked again.
- **At sign-in the site decides, never the phone.** The phone sends only "I
  played video X just now". The site checks, in order: watched now at the gate
  (and the site allows that), the invite's watch, an earlier visit's watch with
  this phone's token. Otherwise the sign-in is refused (409 `video_needed`, and
  the phone shows the video), or, with the switch off, 409
  `video_before_arrival`.
- **At a site with a video, every visitor has a counting watch.** The owner chose
  a site-wide video; a per-type choice is not decided here.

### "Visitors can also watch it at the gate" (default on)

On: an unwatched visitor watches it at the gate (their phone, or the kiosk).

Off (the owner's ruling, December 15, 2026: no dead end for walk-ins): the gate
shows no player. It shows a code and a short link (`/w/<token>`) that open the
video on the visitor's own phone, and says so in English and Spanish. The gate
asks every 3 seconds (and whenever its tab is looked at again) whether it was
watched; when it was, Continue goes on to sign in. A full watch there counts
the same as an invite's: the current version only, recorded as watched on
their phone (`place = 'phone'`). Without it the sign-in is still refused
(409 `video_before_arrival`), and playing it at the gate's own step does not
count while the switch is off.

**Addendum (owner, December 15, 2026): on the visitor's own phone, a button.**
At the poster's code the visitor is already holding the phone that should play
the video, so telling them to scan a code with it makes no sense. There the
gate shows no code: it says "This site asks visitors to watch its safety video
before signing in. Watch it to the end, then come back here to sign in." and a
"Watch the safety video" button that opens `/w/<token>` in a new tab
(`noopener`), so the sign-in tab stays where it was. The site's kiosk (its
shared tablet) still shows the code and the link. The choice is made by the
entry point (`kiosk`, from the server), never by screen width or the browser's
name: a kiosk must always show the code, and a visitor at the poster must
always get the button, whatever size their screen is. The sign-in tab asks
every 3 seconds as before, and also at once when it is shown or focused again,
since a browser may slow a hidden tab's timers.

The link is a **watch ticket** (`video_watch_tickets`): 192 random bits, only
its SHA-256 kept, made for this entry point and the video's current version.
It works an hour to watch and two hours from when it was made to sign in with,
is taken by one sign-in only (locked, then marked used), and never counts at
another site or after the video is replaced. Opened before the site is known,
it is resolved by one narrow `SECURITY DEFINER` function
(`app.resolve_video_ticket`), like an invite link. The request log shows
`/w/[redacted]` and `/api/video-tickets/[redacted]`. Tickets are not evidence
(the visit's watch is): the purge deletes them two days after they were made.

### What is stored

- `safety_videos` (setup, not evidence): the version, size, SHA-256, the file's
  key (or bytes without a bucket), captions, who added it, when it was replaced.
- `invite_video_watches` (append-only): the invite, the video and version, when.
  Outside the records seal, as `invite_signatures`: an unused invite's rows go
  after 90 days, inside the record period.
- `visit_video_watches` (append-only, **sealed**): one per visit, written with
  the visit at sign-in: the video and version, when it was watched (the
  invite's or the earlier visit's own time when it came from there), where
  (`invite`, `gate` or `phone`), and whether from an earlier visit. It joins the nightly
  seal (decision 0082) as the digest's seventh part, **on the day the server
  wrote the row** (`recorded_at`, stamped by `app.stamp_recorded_at` as on every
  sealed table since 0046), never the earlier watch time, so a sealed day never
  changes. As every sealed table (0048), the app's role can read and add its
  rows but not update or delete them. Days before this migration have no such rows; their digests are
  unchanged.
- The visit record and the audit packet show **"Safety video watched, version
  N, date and time"**, and where. The sign-in's audit entry carries the same.

### Retention

A visit's watch goes with its visit, an unused invite's with its invite
(`purge_expired_records`: the body from 0043 plus those two steps, and watch
tickets two days after they were made). A replaced or
removed video's file is deleted when it stops being current. Deleting a site
removes its videos and lists their files (the generic step, decision 0058); the
orphan sweep and deletion guard know `safety_videos` (`RECORD_KEY_TABLES`).
Never a screening answer anywhere (decision 0021): the video step neither asks
nor stores one.

### Budgets

- **Fewest clicks (decision 0012):** a site has no video until its owner adds
  one, so the ten-minute eval and every budget are unchanged. Where there is a
  video, the visitor's added action is Continue after it ends.
- **Visitor JavaScript:** initial 88.4 KB gzipped of 90 (88.0 before). The
  step, the player and its English and Spanish words are their own file;
  `check-initial-chunks` now proves none of the video's words are in the first
  download and that `SafetyVideo` is fetched on demand.

## Rejected

- **YouTube or Vimeo links.** Public, trackable, and a third-party frame on a
  page that allows none.
- **Streaming the video through the API.** The bucket answers byte ranges
  itself; only development without a bucket goes through the API.
- **A longer-lived link instead of refreshing it.** A paused video would keep a
  working link to the file for hours.
- **Counting a watch from the gate's step alone at sign-in, without the site
  checking it is the current version.** A replaced video must need a new watch.
- **Taking the browser's hash of a 200 MB file.** It would have to read the
  whole file into a phone's or laptop's memory, and the server's own hash is the
  one recorded anyway.

## Not decided here

- A video per visitor type, or one only some types must watch.
- Showing how far into the video the visitor got when they stopped.
