import { defineConfig, devices } from '@playwright/test';

// Visitors sign in on their own phones, mostly iPhones and Android. Kiosks are
// tablets. Chromium runs everywhere; WebKit (Safari's engine) runs in CI, where
// it is installed, because an iPhone-only failure is exactly what a visitor at
// the gate would hit first.
const webkit = process.env.CI ? [{ name: 'phone-iphone', use: { ...devices['iPhone 14'] } }] : [];

// The browser tests run against their own API and database, rebuilt every run.
const admin =
  process.env.E2E_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const host = new URL(admin).host;
const API_PORT = 3100;
const WEB_PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'off',
    // At a chosen hour (scripts/e2e-at.sh) this runner, the API and the database
    // run on a moved clock; the browsers do not (it slows them to a crawl), and
    // each test's page moves its own clock instead (e2e/test.ts).
    ...(process.env.FAKETIME
      ? { launchOptions: { env: { ...process.env, LD_PRELOAD: '', FAKETIME: '' } } }
      : {}),
  },
  projects: [
    { name: 'phone-android', use: { ...devices['Pixel 7'] } },
    { name: 'tablet-kiosk', use: { ...devices['Galaxy Tab S4 landscape'] } },
    ...webkit,
  ],
  webServer: [
    {
      // Its log (including emails, EMAIL_TRANSPORT=log) is read by e2e/mailbox.ts.
      command: 'mkdir -p ../web/.e2e && pnpm e2e:serve > ../web/.e2e/api.log 2>&1',
      cwd: '../api',
      url: `http://localhost:${API_PORT}/api/health`,
      reuseExistingServer: false,
      env: {
        PORT: String(API_PORT),
        LOG_LEVEL: 'info',
        EMAIL_TRANSPORT: 'log',
        PUBLIC_URL: `http://localhost:${WEB_PORT}`,
        // As behind Railway's proxy: each test's own address arrives in X-Forwarded-For.
        TRUST_PROXY: 'true',
        ALLOW_DRAFT_PACKS: 'true',
        // The suites sign up hundreds of sites an hour; the cap itself is tested in the API suite.
        SIGNUP_MAX_PER_HOUR: '1000',
        // Scheduling ships off (decision 0047); the suites turn the global switch on, and each
        // site still starts with booking off.
        SCHEDULING_ENABLED: 'true',
        // The live demo (decision 0049) is off in production until its privacy line is
        // published; the suites turn it on to test it.
        DEMO_ENABLED: 'true',
        DATABASE_ADMIN_URL: admin,
        MIGRATION_DATABASE_URL: `postgres://se_e2e_owner:e2e_owner_password@${host}/site_entry_e2e`,
        DATABASE_URL: `postgres://se_e2e_api:e2e_api_password@${host}/site_entry_e2e`,
      },
    },
    {
      command: `pnpm build && pnpm preview --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      env: { API_ORIGIN: `http://localhost:${API_PORT}` },
    },
  ],
});
