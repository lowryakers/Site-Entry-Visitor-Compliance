# 0125 A send with a body is given up only when it stops moving

**Status: Proposed (December 28, 2026)**, a fix from the bug review of main
6e34f5a (M4, L8), with Lowry's changes of December 28. It adds one rule to
decision 0120's stall wait, in `apps/web/src/bounded.ts` (decision 0122), and
uses it for every send with a body: a visitor's document to the bucket
(decision 0058), Setup's safety video (decision 0089), records from a previous
system (decision 0060), and the kiosk's and phone's kept sign-ins (decisions
0090, 0094). Decisions 0058, 0060, 0089, 0120, 0122 and 0124 stand.

## What was wrong

- **A slow document never arrived** (`apps/web/src/ui/upload-engine.ts`). The
  bucket PUT had `xhr.timeout = 60 s` for the whole upload, and each of its
  three tries started again from zero. An 8 MB PDF needs more than 1.1 Mbps up
  to fit. A 6 MB scan at 50 KB/s needs about 2 minutes, so it was cut off on
  every try, and Retry failed the same way.
- **Setup's uploads could spin forever.** The safety video's PUT
  (`staff/safety-video-api.ts`) and the previous-records POST
  (`staff/setup-help-api.ts`) had no timeout, no `onabort` and no stall check.
  On a request that hung, "Uploading…" stayed until the page was reloaded.
- **A previous-records resend made a second record.** The route stored every
  POST it got, so sending again after a lost answer kept the file twice.
- **Decision 0120's 8 seconds cannot hold for a large body.** A browser
  counts bytes as sent once the device's network buffer has taken them. The
  buffer can take megabytes at once, then report nothing while they leave.
  When it reports all of them sent, the last are still leaving. On the test
  machine Chromium reported about 4 MB sent in the first 0.1 second, then
  went up to 20 seconds without a report at 84 KB/s. The answer came about
  47 seconds after the last report. A kept sign-in's body can be 11 MB
  (decision 0120), so the queue's own sends were cut off the same way.

## Decided

- **One rule, in `bounded.ts`, for every watched send.** A send may stay
  silent until the bytes it reported would have arrived at the floor speed,
  **16 KB/s**, plus its usual wait. With no body it is the usual wait alone.
  `Watch.moving` now carries the bytes reported (`xhr.upload` progress). The
  timer is `stallBounded`'s, the one stall timer in the app (decision 0124
  made it the core of `bounded`). `sendWatched` is the one watched request:
  it also takes a file body, with a signed link's headers and progress.
- **The queue keeps everything else of decisions 0120, 0122 and 0124**: its
  usual wait is still 8 seconds, doubling after stalls in a row up to 60
  seconds (`capped`). "Signal back" still gives up a send that left before it
  (`signalBack`, `afterSignal`). A visitor's request is still a flat 8
  seconds, and a request that ignores its signal is given up all the same.
  A send with a body is never silent more than **120 seconds** at a time
  (`BODY_CAP_MS`).
- **A file upload is a send of its own.** It runs through `stallBounded`
  alone, with its own controller (which Cancel aborts). Its usual wait is
  always 8 seconds. Its stalls never lengthen the queue's next wait, and
  "signal back" leaves it be. There is no second timer and no second request
  helper.
- **A bucket upload is not cut off at its signed link's end** (Lowry's
  decision). The bucket checks the link's `X-Amz-Expires` (600 seconds,
  `PUT_TTL_SECONDS`) only when the PUT starts, so a PUT still moving after
  that is still taken. A dead upload is given up by the rule above, never
  silent more than 120 seconds at a time, like every other send with a body.
  A retry on a link that has ended is refused (403, not retried), and Retry
  asks for a new one (decision 0058).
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

On every device: Android, the tablet and the iPhone. The line is made in a
server, not with Chrome's DevTools, so the tests run in WebKit too. The test
bucket (`scripts/e2e-s3.ts`) reads one file's PUT slowly, kills it partway or
never answers it, chosen by its exact size. The preview server
(`scripts/e2e-slow-line.ts`) reads one tablet's sends to the API slowly. The
tests print each send's timing (`e2e/slow-uploads.spec.ts`).

- A 6 MB scan at 50 KB/s, and a 2 MB scan at 20 KB/s, is saved on the first
  try, with one PUT. At 20 KB/s, 2 MB is enough: the device's buffer takes
  more than that at once, so the send is silent far past 8 seconds. A 6 MB
  file at that speed (about 5 minutes) passed too, and was made smaller to
  keep the suite's time down.
- A kept sign-in with a 6 MB scan, sent from the tablet at 50 KB/s, arrives
  in its first send.
- A line that dies mid-upload is given up within the rule, and the second PUT
  saves the file.
- Setup's safety video sent to a bucket that never answers shows Try again,
  and Try again sends it again.
- API (`test/api/previous-records.test.ts`): the same file sent twice, one
  after the other and both at once, makes one record and one audit entry.
  Another file under a used id is refused, at the same site and at another.

The timings, and each test's failure on 6e34f5a and with its part of the fix
removed, are in the pull request.

## Rejected

- **A longer flat timeout.** It still cuts off a line slower than it
  allows, on every try (decision 0120, rejected there for the same reason).
- **8 seconds after the last byte, as for a small JSON body.** For a large
  body, the last byte reported is not the last byte sent.
- **A wait from the largest progress step** (this record's first version).
  Chromium passed, but on the iPhone (WebKit) it cut the scan off at 8 seconds
  on every try. WebKit reports in 8 KB steps (778 reports for a 6 MB file at
  84 KB/s, gaps up to 11.7 seconds), so the largest step never raised the wait.
  How a browser splits its reports is its own choice. How many bytes it
  reports is not.
- **Cutting a bucket upload off 15 seconds before its link ends** (this
  record's third version). The bucket takes a PUT that started in time, so
  that limit would only stop a slow upload that was still moving. A 200 MB
  safety video would have needed about 340 KB/s.
- **A second timer for uploads** (this record's second version). Lowry's
  review: one rule, one timer, shared.
- **Throttling with Chrome's DevTools in the test.** It runs only in Chromium,
  and an iPhone-only failure is the one a visitor hits first.
