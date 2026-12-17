// Opened at /setup#<section> on a slow connection, Setup goes to the section
// only once every card has loaded: a card still loading above it would push it
// down, and one still loading below it would leave the page too short to reach.
// The slowest cards here are the safety video, the paper sheets and the
// previous records; their answers are held until everything else is in.
//
// Chromium's scroll anchoring would hide the fault: it keeps the section in
// place as a card above it grows. Safari has no scroll anchoring (an iPad at
// the gate, a Mac in the office), so it is turned off here, as there.
import type { Page, Route } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
// A desktop monitor: tall enough that the last cards decide whether a section near the end can reach the top.
const DESKTOP = { width: 1280, height: 1200 };
/** The slow cards, by section, and the answer each waits for. */
const SLOW = {
  video: '/api/staff/safety-video',
  paper: '/api/staff/paper-sheets',
  previous: '/api/staff/previous-records',
} as const;
type Slow = keyof typeof SLOW;
const SLOW_IDS = Object.keys(SLOW) as Slow[];

const menu = (page: Page) => page.getByRole('navigation', { name: m['setup.sections'] });
const item = (page: Page, label: string) =>
  menu(page).getByRole('link', { name: label, exact: true });

/** Holds each slow card's answer until it is released. */
async function holdSlowCards(page: Page) {
  const releases = {} as Record<Slow, () => void>;
  for (const id of SLOW_IDS) {
    const released = new Promise<void>((resolve) => {
      releases[id] = resolve;
    });
    await page.route(
      (url) => url.pathname === SLOW[id],
      async (route: Route) => {
        if (route.request().method() === 'GET') await released;
        await route.fallback();
      },
    );
  }
  return releases;
}

/** Two frames: React's effects for what has arrived have run and painted. */
const nextFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

/** How far the page is from where a jump to the section puts it (its top, or the page's end). */
const offFromSection = (page: Page, id: string) =>
  page.evaluate((target) => {
    const el = document.getElementById(target);
    if (!el) throw new Error(`no #${target}`);
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const root = document.documentElement;
    const want = Math.min(
      el.getBoundingClientRect().top + window.scrollY - margin,
      root.scrollHeight - window.innerHeight,
    );
    return Math.abs(window.scrollY - want);
  }, id);

test.beforeEach(async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('tablet'), 'the menu shows on a desktop-wide screen');
  await page.setViewportSize(DESKTOP);
  await useLanguage(page, 'en');
  await signUpSite(page, `slow-${String(info.workerIndex)}`);
});

// Each slow card moves one of these when it comes in last: the team (just
// below the video), the records (above the paper sheets, whose height decides
// how far the page can scroll) and the previous records (near the end).
for (const [hash, key] of [
  ['team', 'team.title'],
  ['records', 'setup.nav.records'],
  ['previous', 'setup.nav.previous'],
] as const) {
  for (const last of SLOW_IDS) {
    test(`opening /setup#${hash} waits for the ${last} card, in last`, async ({ page }) => {
      // As in Safari: no scroll anchoring.
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => {
          document.documentElement.style.overflowAnchor = 'none';
        });
      });
      const release = await holdSlowCards(page);
      const packChecked = page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/api/staff/pack-update',
      );
      await page.goto(`/app/setup#${hash}`);
      await expect(menu(page)).toBeVisible();
      // Everything but the held cards is in: the look, the team, the owner's
      // emails and the pack check.
      await expect(
        page
          .locator('#look')
          .getByRole('heading', { name: m['branding.color.title'], exact: true }),
      ).toBeVisible();
      await expect(page.locator('#team li').first()).toBeVisible();
      await expect(page.locator('#emails').getByText(m['emails.weekly'])).toBeVisible();
      await packChecked;

      // The other slow cards come in; this one is still loading.
      for (const id of SLOW_IDS.filter((x) => x !== last)) {
        release[id]();
        await expect(page.locator(`#${id}`).getByText(m['common.loading'])).toHaveCount(0);
      }
      await nextFrames(page);
      await expect(
        page.locator(`#${last}`).getByText(m['common.loading'], { exact: true }),
      ).toBeVisible();

      release[last]();
      await expect(page.locator(`#${last}`).getByText(m['common.loading'])).toHaveCount(0);

      // The section's top sits at the screen's top (or the page is at its end).
      await expect.poll(() => offFromSection(page, hash)).toBeLessThanOrEqual(2);
      await expect(page.locator(`#${hash} h2`).first()).toBeInViewport();
      await expect(item(page, m[key])).toHaveAttribute('aria-current', 'location');
    });
  }
}
