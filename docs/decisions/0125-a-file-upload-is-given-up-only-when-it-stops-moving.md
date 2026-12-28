# 0125 A file upload is given up only when it stops moving

**Status: Proposed (December 28, 2026)**, a fix from the bug review of main
6e34f5a (M4, L8). It extends decision 0120's stall rule to the uploads that
send a file from the browser: a visitor's document to the bucket (decision
0058), Setup's safety video (decision 0089) and records from a previous system
(decision 0060). Decisions 0058, 0060, 0089 and 0120 stand.

## What was wrong

- **A slow document never arrived** (`apps/web/src/ui/upload-engine.ts`). The
  bucket PUT had `xhr.timeout = 60 s` for the whole upload, and each of its
  three tries started again from zero. An 8 MB PDF needs more than 1.1 Mbps up
  to fit. A 6 MB scan at Chrome's "Slow 4G" upload (750 kbps at 90%, about 84
  KB/s) needs about 75 seconds, so it was cut off on every try, and Retry
  failed the same way.
- **Setup's uploads could spin forever.** The safety video's PUT
  (`staff/safety-video-api.ts`) and the previous-records POST
  (`staff/setup-help-api.ts`) had no timeout, no `onabort` and no stall check.
  On a request that hung, "Uploading…" stayed until the page was reloaded.
- **A previous-records resend made a second record.** The route stored every
  POST it got, so sending again after a lost answer kept the file twice.

## Decided

- **Decision 0120's rule, for files.** The uploads send through
  `apps/web/src/ui/watched-send.ts`, which only the uploaders load. It counts
  the same XMLHttpRequest events as moving as the queue's `postWatched` does
  (bytes going out, all of them out, headers, the answer), and it uses the
  queue's 8 and 60 seconds (`SEND_TIMEOUT_MS`, `STALL_CAP_MS`). It keeps its
  own timer, not the queue's `bounded`. Its wait changes as bytes are
  reported, and a file upload's stalls must not count toward the queue's, which make
  the queue's next send wait longer. The queue's code is untouched. The roll
  call's change (decision 0122) moves `bounded` into its own module, and this
  change does not conflict with it.
- **A file upload is given up only when nothing has moved for the stall wait,
  never for taking long.** The 60-second limit is gone. A 6 MB scan at Slow 4G
  takes as long as it takes, on its first try.
- **The stall wait allows for the device's network buffer.** A browser counts
  bytes as sent once the network buffer has taken them. The buffer can take
  megabytes at once, then report nothing while it empties, and after the last
  byte is reported, what it holds has yet to leave. So the wait allows for
  the line. On the slowest uplink served, 32 KB/s (256 kbps, a weak 3G line),
  everything reported so far has left by the send's start plus that many
  bytes at that speed. Until then the send may be silent; after it, decision
  0120's 8 seconds of nothing is a stall. Never more than 60 seconds at a
  time (`stallWaitMs`). A hang, where nothing is reported, is given up at 8
  seconds. A line that dies mid-upload is given up within 60.
- **The signed link's 10 minutes.** The API signs a PUT for 600 seconds
  (`PUT_TTL_SECONDS`), and the bucket checks that time when the PUT starts.
  Each stall wait is at most 60 seconds, so no wait runs past the link. A
  slow PUT that keeps moving past 10 minutes is not cut off, because the
  bucket accepted it when it started. A retry on a link that has run out is
  refused by the bucket (403, not retried), and the visitor's Retry asks for
  a new link, as before (decision 0058).
- **No resuming.** The link is one signed PUT, and the bucket and the signing
  have no multipart or resumable upload. A retry sends the file from its
  start. Resuming would need multipart uploads (one signed link per part, a
  completing call, and ETags exposed to the browser). That is a change to
  decision 0058, not a fix.
- **Setup says so and offers Try again.** A safety video whose upload stopped
  says "The upload stopped and did not finish. Nothing was changed." with Try
  again, which sends the same file again. Previous-system files that got no
  answer say so for each file, with Try again for those files. English and
  Spanish.
- **A previous-records resend never makes two.** The browser makes an id for
  each file (`clientId`) and sends it again with Try again. The server keeps
  it as the record's own id: a resend inserts nothing, and the same file
  again from the same site is answered with the record already stored. A
  resend racing the first waits for it, then finds it. Another file under
  that id, or an id this site cannot see, is refused. No migration: the id
  was already the record's key. The audit log has one upload entry.

## Checked

Each test below fails on 6e34f5a and passes with this change.

- Browser (`e2e/slow-uploads.spec.ts`), on Android, the tablet and the
  iPhone. The test bucket reads one file's PUT slowly, or never answers it,
  chosen by its exact size, so it runs in WebKit and slows no other test.
  - A visitor's 6 MB PDF at 84 KB/s is saved on the first try, with one PUT,
    in about 77 seconds. On 6e34f5a it is still "uploading" after 180
    seconds, on its third try.
  - Setup's safety video sent to a bucket that never answers shows Try again,
    and Try again sends it again. On 6e34f5a, no Try again after 45 seconds.
- API (`test/api/previous-records.test.ts`): the same file sent twice, one
  after the other and both at once, makes one record and one audit entry.
  Another file under a used id is refused, at the same site and at another.
  On 6e34f5a the route refuses the id (400).

Broken on purpose:

- With a flat 8-second stall wait, the 6 MB scan fails after 29 seconds, with
  three PUTs. On the test machine's loopback, Chromium reports about 4 MB
  sent in the first 0.1 second, and then 2 more events, up to 20 seconds
  apart, at 84 KB/s. The test prints each PUT's progress events.
- This record's first version allowed for the largest single progress step.
  Chromium passed, but WebKit cut the scan off at 8 seconds on every try,
  because it reports the buffer filling in many small steps.
- Without `ON CONFLICT DO NOTHING`, both API tests fail: the racing resend
  gets 500.

## Rejected

- **A longer flat timeout.** It still cuts off a line slower than it
  allows, on every try (decision 0120, rejected there for the same reason).
- **8 seconds after the last byte, as for the queue's small JSON body.** For
  a file, the last byte reported is not the last byte sent. The queue's own
  sends are unchanged.
- **A wait from the largest progress step** (this record's first version).
  How a browser splits what the buffer took into events is its own choice.
  The bytes it reports are not.
- **Throttling with Chrome's DevTools in the test.** It runs only in Chromium,
  and an iPhone-only failure is the one a visitor hits first.
