# "See how it works" (decision 0050)

A muted, captioned walk-through on the front page, recorded from the real app
with sample data. Two cuts from the same clips:

- `how-it-works-v1.mp4`: all five scenes (setup, a phone check-in with a
  health stop, On site, the auditor export, and booking a delivery, recorded
  as two clips: the phone booking, then the staff Schedule).
- `how-it-works-core-v1.mp4`: the first four, without booking or the Schedule. The front page shows this one
  while scheduling is off for customers (`SCHEDULING_ENABLED`), so it never
  advertises booking.

Files land in `apps/web/public/media/` and are served from our own origin.

## What is where

- `scenes.ts`: the single source of truth. Each scene's steps, its length, its
  English and Spanish captions, and which cuts it is in.
- `record.ts`: a Playwright run (`playwright.config.ts` here) against the
  browser tests' own servers and seeded database (`scripts/e2e-seed.ts`, with
  `SCHEDULING_ENABLED` on, locally only). Each scene is recorded on its own,
  phone scenes at 390×844 and staff scenes at 1280×800, into `.out/`.
- `generate.ts`: writes the four caption tracks and the front page's
  transcript (`apps/api/src/site/how-it-works.gen.ts`) from `scenes.ts`.
  `record.ts` runs it; run it alone when only a caption changed.
- `assemble.sh`: builds both cuts and the poster with the system's ffmpeg.

## Re-recording when screens change

About 5 minutes in all: 2 to record, 2 to encode, 1 to check.

1. Edit `scenes.ts` if a step or caption changed, and bump `VERSION`. Every
   file name carries `-vN`, and browsers keep them for a year, so a new
   recording needs new names.
2. `pnpm video:record`. It needs Postgres running and ffmpeg installed
   (`apt-get install ffmpeg`). It records, regenerates the captions and
   transcript, and assembles the cuts.
3. Check the sizes. Each cut should be under 8 MB
   (`ffprobe -v error -show_entries format=duration,size -of default=nw=1 file.mp4`).
   Watch both cuts once, with captions on.
4. Delete the previous version's files from `public/media/`.
5. Commit the new files and `how-it-works.gen.ts`. The front page reads its
   file names from it, so the home page references follow on their own. The
   site test fails if the transcript no longer matches `scenes.ts`.
