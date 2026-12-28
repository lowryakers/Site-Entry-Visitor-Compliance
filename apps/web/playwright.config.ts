import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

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
// The file bucket (decision 0058): a test S3 server, so every file goes from
// the browser straight to it, as in production. Its origins join the preview
// server's connect-src exactly as the API adds them.
const S3_PORT = 4900;
const S3_BUCKET = 'entrisa-e2e';
const S3_ENDPOINT = `http://127.0.0.1:${S3_PORT}`;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: 'off',
    // The staff app registers a service worker (decision 0071). In WebKit a page
    // it controls sends its requests through it, where page.route() cannot see
    // them, so the suites that answer for the API would stop working. Blocked
    // everywhere except the test about it (e2e/roll-call-offline.spec.ts).
    serviceWorkers: 'block',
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
      command: 'node scripts/e2e-s3.ts',
      cwd: '../api',
      url: `${S3_ENDPOINT}/__health`,
      reuseExistingServer: false,
      env: { E2E_S3_PORT: String(S3_PORT), E2E_S3_BUCKET: S3_BUCKET },
    },
    {
      // Its emails go whole to .e2e/outbox.jsonl (EMAIL_TRANSPORT=file), read by
      // e2e/mailbox.ts; its log, which never holds an email's text, to api.log.
      command:
        'mkdir -p ../web/.e2e && rm -f ../web/.e2e/outbox.jsonl && pnpm e2e:serve > ../web/.e2e/api.log 2>&1',
      cwd: '../api',
      url: `http://localhost:${API_PORT}/api/health`,
      reuseExistingServer: false,
      env: {
        PORT: String(API_PORT),
        // debug adds each refused request's field paths (never values) to api.log.
        LOG_LEVEL: process.env.E2E_API_LOG_LEVEL ?? 'info',
        EMAIL_TRANSPORT: 'file',
        EMAIL_OUTBOX_FILE: fileURLToPath(new URL('.e2e/outbox.jsonl', import.meta.url)),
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
        // The owner's G2 review banner (decision 0064) ships off; on here only, with a
        // stand-in listing, so its suite runs against the real server.
        REVIEW_ASK_ENABLED: 'true',
        REVIEW_ASK_URL: 'https://g2.example/products/entrisa/reviews',
        // "Start from your current form" (decision 0083) is on wherever the key is set.
        // Here: a stand-in key with the fake reader, so no form leaves the machine.
        ANTHROPIC_API_KEY: 'fake-key-not-real',
        PAPER_FORM_PROVIDER: 'fake',
        // AI reading (decision 0108) is on with the same key: the fake reader here too.
        AI_PROVIDER: 'fake',
        // The sign-in webhook (decision 0077) is off without its key; a made-up one here
        // (the text "e2e-webhook-key-not-real-32-byte", base64).
        WEBHOOK_SECRET_KEY: 'ZTJlLXdlYmhvb2sta2V5LW5vdC1yZWFsLTMyLWJ5dGU=',
        // Chat host alerts (decision 0113): off without their key; a made-up one here
        // (the text "e2e-chat-alerts-key-not-real-32b", base64), and a made-up Slack app,
        // so "Connect Slack" shows. Its suite stops every request to slack.com in the
        // browser and never finishes a round trip, so nothing reaches Slack.
        CHAT_ALERTS_KEY: 'ZTJlLWNoYXQtYWxlcnRzLWtleS1ub3QtcmVhbC0zMmI=',
        SLACK_CLIENT_ID: 'e2e-slack-client-not-real',
        SLACK_CLIENT_SECRET: 'e2e-slack-secret-not-real',
        DATABASE_ADMIN_URL: admin,
        MIGRATION_DATABASE_URL: `postgres://se_e2e_owner:e2e_owner_password@${host}/site_entry_e2e`,
        DATABASE_URL: `postgres://se_e2e_api:e2e_api_password@${host}/site_entry_e2e`,
        S3_ENDPOINT,
        S3_BUCKET,
        S3_ACCESS_KEY_ID: 'E2EACCESSKEY',
        S3_SECRET_ACCESS_KEY: 'e2e-secret-not-real',
        S3_REGION: 'us-west-2',
        S3_FORCE_PATH_STYLE: 'true',
      },
    },
    {
      command: `pnpm build && pnpm preview --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      env: {
        API_ORIGIN: `http://localhost:${API_PORT}`,
        E2E_BUCKET_ENDPOINT: S3_ENDPOINT,
        E2E_BUCKET: S3_BUCKET,
      },
    },
  ],
});
