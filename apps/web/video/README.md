# "See how it works" (decision 0050)

A muted walk-through on the front page, recorded from the real app with sample
data, framed (a plain phone, a browser window) and with its English lines on
screen. Two cuts, both recorded from the same `scenes.ts`, each in two shapes,
wide 1920×1080 for desktops and tall 1080×1350 for phones:

- `how-it-works-v3.mp4`, `how-it-works-tall-v3.mp4`: all five scenes, recorded with scheduling on (setup, a phone check-in with a
  health stop, On site, the auditor export, and booking a delivery, recorded
  as two clips: the phone booking, then the staff Schedule).
- `how-it-works-core-v3.mp4`, `how-it-works-core-tall-v3.mp4`: the first four, recorded separately with
  scheduling off, so the staff screens show no Schedule tab and Setup no
  Scheduling section. The front page shows this one while scheduling is off
  for customers (`SCHEDULING_ENABLED`), so it never advertises booking.

Both run at a fixed, made-up moment, Friday, December 11, 2026, 10:00 AM in
Denver, for the database, the API and the browser alike.

Files land in `apps/web/public/media/` and are served from our own origin.

## What is where

- `scenes.ts`: the single source of truth. Each scene's steps, its length, its
  English and Spanish captions, and which cuts it is in.
- `record.sh` (`pnpm video:record`): starts a Postgres of its own on the fixed
  clock, records the full cut (scheduling on), then the core cut (scheduling
  off), then runs `assemble.sh`, and stops the Postgres.
- `record.ts`: the Playwright run for one cut (`VIDEO_CUT=full|core`,
  `playwright.config.ts` here), against the browser tests' own servers and
  seeded database (`scripts/e2e-seed.ts`). Each scene is recorded on its own,
  phone scenes at 390×844 and staff scenes at 1280×800, into `.out/<cut>/`.
- `generate.ts`: writes the four caption tracks and the front page's
  transcript (`apps/api/src/site/how-it-works.gen.ts`) from `scenes.ts`.
  `record.ts` runs it; run it alone when only a caption changed.
- `assemble.sh` → `assemble.ts`: draws the background, the frames and a caption
  card per English line in Chromium (the site's own font), then builds both cuts
  in both shapes with the system's ffmpeg, and a poster per shape.

## Re-recording when screens change

About 5 minutes in all: 2 to record, 2 to encode, 1 to check.

1. Edit `scenes.ts` if a step or caption changed, and bump `VERSION`. Every
   file name carries `-vN`, and browsers keep them for a year, so a new
   recording needs new names.
2. `pnpm video:record`. Linux, with the PostgreSQL server binaries, ffmpeg
   and libfaketime installed (`apt-get install ffmpeg faketime`). It records
   both cuts, regenerates the captions and transcript, and assembles.
3. After a new recording, `assemble.ts` stops until each clip's blank start
   and any loading screen are measured again (its `CLEAN` table holds each
   clip's length, where its first painted screen is, and any "Loading..."
   stretch over 0.2 s). Print each frame's time and detail with
   `ffmpeg -v error -i .out/full/setup.webm -vf "entropy,metadata=print:file=-" -f null -`,
   look at the frames around any low value, and update `CLEAN`.
4. Check the sizes. Each cut should be under 8 MB
   (`ffprobe -v error -show_entries format=duration,size -of default=nw=1 file.mp4`).
   Watch both cuts once, with captions on.
5. Delete the previous version's files from `public/media/`.
6. Commit the new files and `how-it-works.gen.ts`. The front page reads its
   file names from it, so the home page references follow on their own. The
   site test fails if the transcript no longer matches `scenes.ts`.
