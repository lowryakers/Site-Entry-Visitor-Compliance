import { defineConfig, devices } from '@playwright/test';

// Visitors sign in on their own phones, mostly iPhones and Android. Kiosks are
// tablets. Chromium runs everywhere; WebKit (Safari's engine) runs in CI, where
// it is installed, because an iPhone-only failure is exactly what a visitor at
// the gate would hit first.
const webkit = process.env.CI ? [{ name: 'phone-iphone', use: { ...devices['iPhone 14'] } }] : [];

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
  },
  projects: [
    { name: 'phone-android', use: { ...devices['Pixel 7'] } },
    { name: 'tablet-kiosk', use: { ...devices['Galaxy Tab S4 landscape'] } },
    ...webkit,
  ],
  webServer: {
    command: 'pnpm build && pnpm preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
});
