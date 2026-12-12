// Recording "See how it works" (decision 0050): the browser tests' own servers
// and seeded database (scripts/e2e-seed.ts), one Chromium, run by record.sh
// (`pnpm video:record`) once per cut:
//   VIDEO_CUT=full  scheduling on: all five scenes.
//   VIDEO_CUT=core  scheduling off, as for customers today: the first four, so
//                   the staff app shows no Schedule tab and Setup no Scheduling.
// record.sh also puts the database, this API and the browser on one fixed clock
// (VIDEO_FAKETIME_LIB, VIDEO_FAKETIME_OFFSET) and its own database
// (E2E_DATABASE_ADMIN_URL).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import e2e from '../playwright.config.ts';

const cut = process.env.VIDEO_CUT === 'core' ? 'core' : 'full';
const lib = process.env.VIDEO_FAKETIME_LIB;
const offset = process.env.VIDEO_FAKETIME_OFFSET;
const clock: Record<string, string> =
  lib && offset ? { LD_PRELOAD: lib, FAKETIME: offset, FAKETIME_DONT_FAKE_MONOTONIC: '1' } : {};

// The e2e servers' working folders are relative to apps/web, where their config
// lives, not to this folder. The API (the one with a cwd) gets the cut's
// scheduling switch and the clock.
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const servers = [e2e.webServer ?? []].flat().map((s) => ({
  ...s,
  cwd: path.resolve(web, s.cwd ?? '.'),
  ...(s.cwd
    ? { env: { ...s.env, SCHEDULING_ENABLED: cut === 'full' ? 'true' : 'false', ...clock } }
    : {}),
}));

export default defineConfig({
  ...e2e,
  webServer: servers,
  testDir: '.',
  testMatch: 'record.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 5 * 60_000,
  reporter: 'list',
  projects: [
    { name: 'record', use: { ...devices['Desktop Chrome'], timezoneId: 'America/Denver' } },
  ],
});
