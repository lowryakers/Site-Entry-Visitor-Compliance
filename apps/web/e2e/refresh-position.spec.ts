// A reload keeps the person where they were. Each of these screens grows once
// its data loads, so the browser's own restore (made against the shorter page)
// would put them back near the top. useScrollRestore waits for all the data.
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
const TARGET = 500;

/**
 * Scrolls to 500px, reloads with the screen's data slowed down (as on a phone
 * signal, so the page is short at first paint), and expects to land within
 * 10px of 500 once everything is in, looking at the same thing: `anchor`, a
 * part of the page, is where it was on the screen. (500px alone could hold
 * other content if something above loaded late.)
 */
async function reloadKeepsPlace(
  page: Page,
  /** URLs to slow down: 600 ms each, or as long as given. */
  slow: (string | [string, number])[],
  loaded: () => Promise<void>,
  anchor: Locator,
) {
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
  const anchorTop = async () => (await anchor.boundingBox())?.y ?? Number.NaN;
  const before = await anchorTop();

  for (const entry of slow) {
    const [url, ms] = typeof entry === 'string' ? [entry, 600] : entry;
    await page.route(url, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      await route.continue();
    });
  }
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
      { timeout: 15_000, intervals: [100] },
    )
    .toBe(true);
  expect(
    Math.abs((await anchorTop()) - before),
    'the same part of the page is in view',
  ).toBeLessThanOrEqual(10);
}

test('sign-up: a reload lands where the person was', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 400 });
  await useLanguage(page, 'en');
  await page.goto('/signup');
  await reloadKeepsPlace(
    page,
    ['**/api/packs'],
    async () => {
      await expect(
        page.getByRole('group', { name: m['signup.industry'] }).getByRole('radio').first(),
      ).toBeVisible();
    },
    page.getByLabel(m['signup.name']),
  );
});

test('Setup: a reload lands where the person was, once every card is in', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-setup');
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto('/app/setup');
  const team = page.getByRole('heading', { name: m['team.title'] });
  await reloadKeepsPlace(
    page,
    ['**/api/staff/content'],
    async () => {
      await expect(team).toBeVisible();
    },
    team,
  );
});

// The content is quick; the look and team cards are the slow ones. The page
// must still wait for them before putting the person back.
test('Setup: a reload waits for the look and team cards, not only the content', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-setup-cards');
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto('/app/setup');
  const team = page.getByRole('heading', { name: m['team.title'] });
  await reloadKeepsPlace(
    page,
    ['**/api/staff/team', '**/api/staff/branding'],
    async () => {
      await expect(team).toBeVisible();
    },
    team,
  );
});

test('On site: a reload lands where the person was', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-onsite');
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto('/app');
  // The list, and the getting-started panel's own loads, all slow.
  // The panel's parts arrive well after the list, so a page that restored on
  // the list alone would always be caught, on every engine.
  const slow: [string, number][] = [
    ['**/api/staff/on-site', 600],
    ['**/api/staff/entry-points', 1500],
    ['**/api/staff/branding', 1500],
    ['**/api/billing', 1500],
  ];
  const title = page.getByRole('heading', { name: m['onSite.title'] });
  await reloadKeepsPlace(
    page,
    slow,
    async () => {
      await expect(title).toBeVisible();
      await expect(page.getByRole('status').first()).toBeVisible();
    },
    title,
  );
});

test('On site: a reload still lands in place when billing cannot load', async ({ page }) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-nobilling');
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto('/app');
  const title = page.getByRole('heading', { name: m['onSite.title'] });
  await page.route('**/api/billing', (route) => route.abort());
  // Several reloads in a row: a part of the panel laid out just after the
  // restore showed up only some of the time.
  for (let i = 0; i < 4; i++)
    await reloadKeepsPlace(
      page,
      ['**/api/staff/on-site'],
      async () => {
        await expect(title).toBeVisible();
        await expect(page.getByRole('status').first()).toBeVisible();
      },
      title,
    );
});

test('a page whose data arrives after the give-up is still put back where it was', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-late');
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto('/app/setup');
  const team = page.getByRole('heading', { name: m['team.title'] });
  // The team card answers only after the 8-second give-up.
  await reloadKeepsPlace(
    page,
    [['**/api/staff/team', 9500]],
    async () => {
      await expect(team).toBeVisible();
    },
    team,
  );
});

test('a page whose data never loads gives the browser its scroll anchoring back', async ({
  page,
}) => {
  await useLanguage(page, 'en');
  await signUpSite(page, 'refresh-never');
  await page.goto('/app/setup');
  await expect(page.getByRole('heading', { name: m['team.title'] })).toBeVisible();
  await page.route('**/api/staff/team', () => undefined); // never answers
  await page.reload();
  const anchoring = () => page.evaluate(() => document.documentElement.style.overflowAnchor);
  await expect.poll(anchoring).toBe('none');
  await expect.poll(anchoring, { timeout: 12_000 }).toBe('');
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
