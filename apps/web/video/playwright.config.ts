// Recording "See how it works" (decision 0050): the browser tests' own servers
// and seeded database (scripts/e2e-seed.ts, SCHEDULING_ENABLED on, locally
// only), one Chromium, run by `pnpm video:record`.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';
import e2e from '../playwright.config.ts';

// The e2e servers' working folders are relative to apps/web, where their config
// lives, not to this folder.
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const servers = [e2e.webServer ?? []].flat().map((s) => ({
  ...s,
  cwd: path.resolve(web, s.cwd ?? '.'),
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
  projects: [{ name: 'record', use: { ...devices['Desktop Chrome'] } }],
});
