// A reload keeps the person where they were. Each of these screens grows once
// its data loads, so the browser's own restore (made against the shorter page)
// would put them back near the top. useScrollRestore waits for all the data.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
const TARGET = 500;

/**
 * Scrolls to 500px, reloads with the screen's data slowed down (as on a phone
 * signal, so the page is short at first paint), and expects to land within
 * 10px of 500 once everything is in.
 */
async function reloadKeepsPlace(page: Page, slow: string, loaded: () => Promise<void>) {
  await loaded();
  // The person scrolls a page that has finished loading: its height has settled.
  let height = -1;
  let same = 0;
  await expect
    .poll(
      async () => {
        const h = await page.evaluate(() => document.documentElement.scrollHeight);
        same = h === height ? same + 1 : 0;
        height = h;
        return same >= 3;
      },
      { timeout: 5000, intervals: [100] },
    )
    .toBe(true);
  // A short window, so 500px is a real position on every one of these screens.
  const room = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight,
  );
  expect(room, 'the page is tall enough to scroll to 500px').toBeGreaterThanOrEqual(TARGET);
  await page.evaluate((y) => {
    window.scrollTo(0, y);
  }, TARGET);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(TARGET);

  await page.route(slow, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await page.reload();
  await loaded();
  // Settled: the same position on three looks in a row, and the right one.
  let last = -1;
  let steady = 0;
  await expect
    .poll(
      async () => {
        const y = await page.evaluate(() => window.scrollY);
        steady = y === last ? steady + 1 : 0;
        last = y;
        return steady >= 2 && Math.abs(y - TARGET) <= 10;
      },
      { timeout: 5000, intervals: [100] },
    )
    .toBe(true);
}

test('sign-up: a reload lands where the person was', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 400 });
  await useLanguage(page, 'en');
  await page.goto('/signup');
  await reloadKeepsPlace(page, '**/api/packs', async () => {
    await expect(
      page.getByRole('group', { name: m['signup.industry'] }).getByRole('radio').first(),
    ).toBeVisible();
  });
});

test('Setup: a reload lands where the person was, once every card is in', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-setup');
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto('/app/setup');
  await reloadKeepsPlace(page, '**/api/staff/content', async () => {
    await expect(page.getByRole('heading', { name: m['team.title'] })).toBeVisible();
  });
});

test('On site: a reload lands where the person was', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-onsite');
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto('/app');
  await reloadKeepsPlace(page, '**/api/staff/on-site', async () => {
    await expect(page.getByRole('heading', { name: m['onSite.title'] })).toBeVisible();
    await expect(page.getByRole('status').first()).toBeVisible();
  });
});

test('sign-up: the industry question holds its place while it loads', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await useLanguage(page, 'en');
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/packs', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/signup');
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  const before = await page.evaluate(() => document.documentElement.scrollHeight);
  release();
  await expect(
    page.getByRole('group', { name: m['signup.industry'] }).getByRole('radio').first(),
  ).toBeVisible();
  const after = await page.evaluate(() => document.documentElement.scrollHeight);
  // The loaded question may wrap a longer name onto a second line; it never
  // adds the whole question's height under the person.
  expect(after - before).toBeLessThanOrEqual(40);
});
