# Check-in load test (decision 0058)

`apps/api/scripts/loadtest-checkin.ts`, run on December 12–13, 2026 in a cloud
development container: 4 vCPUs, Postgres 16, MinIO (built from source,
`RELEASE.2025-04-22T22-12-26Z`) and the load generator all on the same machine.

Each run:

- the API server comes from the tree under test (a worktree of `main` for A
  and B, this branch for C, D and E), `NODE_ENV=production`, pool size 10;
- the database is rebuilt from migration 0001 with the same seed: one site on
  the starter pack, `warn` policy;
- 50 connections send real contractor check-ins to `POST
/api/entry/:token/visits` for 60 s, each one a new person.

Percentiles are exact, computed from every response time. The event-loop delay,
pool and memory figures are measured inside the API process.

## Scenarios

|     | Tree   | Besides the 50 check-in connections                                                                                                                      |
| --- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | main   | nothing                                                                                                                                                  |
| B   | main   | 10 connections signing in with an inline 8 MB document (today's path)                                                                                    |
| C   | branch | nothing                                                                                                                                                  |
| D   | branch | 10 workers: ticket from the API, then an 8 MB PUT to MinIO, continuously                                                                                 |
| D2  | branch | as D, but each PUT goes to a server that only discards it, so MinIO's disk and CPU use are out of the picture                                            |
| E   | branch | 400 uploads issued and sent beforehand, then MinIO frozen (`SIGSTOP`) for the whole run while 10 connections sign in naming those uploads, at 5 a second |

## First full run (one after another, machine otherwise idle)

|     | check-in rps | p50 ms  | p95 ms  | p99 ms  | errors | event loop p99 ms | pool peak out / waiting | peak RSS MB | side traffic                                                      |
| --- | ------------ | ------- | ------- | ------- | ------ | ----------------- | ----------------------- | ----------- | ----------------------------------------------------------------- |
| A   | 479.2        | 101     | 139     | 177     | 0      | 12.2              | 10 / 40                 | 290         | —                                                                 |
| B   | **72.1**     | **692** | **857** | **920** | 0      | **75.8**          | 10 / 50                 | **534**     | 8 MB inline sign-ins: 11.4/s, p95 1035 ms                         |
| C   | 513.0        | 95      | 126     | 152     | 0      | 11.8              | 10 / 40                 | 294         | —                                                                 |
| D   | 194.8        | 233     | 379     | 986     | 0      | 16.6              | 10 / 50                 | 297         | 1785 PUTs of 8 MB, 0 failed, p95 694 ms                           |
| E   | 325.5        | 152     | 207     | 227     | 0      | 13.4              | 10 / 45                 | 294         | 282 sign-ins naming a file, 0 errors; p99 3286 ms (the 3 s check) |

## Interleaved run (each variant between plain C runs)

| Order |     | rps   | p50 | p95     | p99 | errors |
| ----- | --- | ----- | --- | ------- | --- | ------ |
| 1     | C   | 498.1 | 98  | 129     | 161 | 0      |
| 2     | E   | 311.0 | 161 | 215     | 238 | 0      |
| 3     | C   | 501.0 | 98  | 127     | 153 | 0      |
| 4     | D2  | 299.8 | 172 | 242     | 288 | 0      |
| 5     | C   | 272.6 | 181 | **239** | 259 | 0      |

## Controls (30 s each)

|                                                                                              | rps                   | p95 ms                |
| -------------------------------------------------------------------------------------------- | --------------------- | --------------------- |
| C, then E frozen, then C                                                                     | 427 / 320 / 417       | 143 / **190** / 151   |
| C with MinIO frozen but no bucket configured in the API                                      | 416                   | 151                   |
| E frozen, with no sign-in naming a file (`--side-rate 0`), so no bucket calls during the run | 331                   | 190                   |
| Later: C, E unfrozen with no side traffic, E frozen with no side traffic, C                  | 317 / 328 / 320 / 346 | 193 / 194 / 195 / 180 |

## What this shows, and what it does not

- **C against A (the branch with no uploads, against main): passes.** p95 is 126
  ms against 139 ms; the margin is 10% or 20 ms, whichever is larger.
- **B against D: the improvement is large.** Today's inline 8 MB sign-ins drag
  check-in to p95 857 ms, event-loop p99 75.8 ms and 534 MB RSS. With files sent
  to the bucket instead, the API's event loop stays at 12–17 ms and its memory
  near 295 MB under the same file traffic.
- **D, D2 and E against C: not shown to pass on this machine.** The bar is
  "within 10% or 20 ms of C". The runs do not settle it either way.
  - The same scenario C, unchanged, measured p95 between 123 and 239 ms
    depending on when it ran; the C run right after D2 was as slow as D2 itself.
  - In D, MinIO on the same 4 vCPUs absorbed about 240 MB/s of PUTs; in
    production the bucket is not on the API's machine.
  - E was slower than the C runs on either side of it twice (207 and 215 ms
    against about 128 ms). Later, E matched C to within a few milliseconds in
    the same period (190 against 193 and 180), including with no bucket calls
    at all during the run.
  - I could not find a cause in the API: its event-loop delay is the same, it
    makes no bucket calls in the `--side-rate 0` control, and freezing MinIO
    without a bucket configured changes nothing.
  - **This needs a quieter machine (a dedicated runner or the production-size
    instance) before anyone claims it passes.**
- **"Pool waiting 0" fails in every scenario, main's baseline A included.** 50
  concurrent check-ins against a pool of 10 queue for connections whatever the
  code (A: 40 waiting). The pool claim this change can make is narrower, and the
  failure-injection suite checks it (`test/api/storage-failures.test.ts`):
  - while one sign-in waits on a hanging, failing or refusing bucket, it holds
    on average 0.01–0.24 connections (one, for the whole wait, if a transaction
    were held across the bucket call);
  - with ten such sign-ins at once, nobody waits for a connection.
- **Errors: zero in every run.** Under the frozen bucket, the sign-ins naming a
  file all completed. Most were fast once the breaker opened; the first few took
  the 3-second check (p99 3.3 s).

## Reproduce

```bash
# MinIO on 127.0.0.1:9000 (minioadmin / see LOADTEST_S3_SECRET), Postgres on 5432
git worktree add ../main-wt origin/main && (cd ../main-wt && pnpm install)
cd apps/api
NODE_ENV=production node scripts/loadtest-checkin.ts --scenario A --tree ../../../main-wt
NODE_ENV=production node scripts/loadtest-checkin.ts --scenario C
NODE_ENV=production node scripts/loadtest-checkin.ts --scenario D [--put-sink]
NODE_ENV=production node scripts/loadtest-checkin.ts --scenario E --minio-pid "$(pgrep -f 'minio server')"
```
