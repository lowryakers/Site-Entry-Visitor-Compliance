// Setup's section menu marks the section being read (aria-current="location"),
// follows a click at once, and opens on the section in the address.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';
import { expectAccessible } from './support.ts';

const m = CATALOG.en;
const DESKTOP = { width: 1280, height: 800 };

const menu = (page: Page) => page.getByRole('navigation', { name: m['setup.sections'] });
const item = (page: Page, label: string) =>
  menu(page).getByRole('link', { name: label, exact: true });
const marked = (page: Page) => menu(page).locator('[aria-current]');

/**
 * Scrolls toward a section's top sitting 20% down the screen, stopping 40px
 * short of the page's end: a short section near the bottom cannot climb that
 * far, and the very bottom belongs to the last section.
 */
async function readTo(page: Page, id: string) {
  await page.evaluate((target) => {
    const el = document.getElementById(target);
    if (!el) throw new Error(`no #${target}`);
    const wanted = el.getBoundingClientRect().top + window.scrollY - window.innerHeight * 0.2;
    const most = document.documentElement.scrollHeight - window.innerHeight - 40;
    window.scrollTo(0, Math.min(wanted, most));
  }, id);
}

async function openSetup(page: Page, path = '/app/setup') {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: m['setup.title'], level: 1 })).toBeVisible();
  await expect(menu(page)).toBeVisible();
  await whenLaidOut(page);
}

/**
 * Waits until every card the menu lists has loaded, so the page is its full
 * height before anything is scrolled. The cards load on their own after the
 * headings appear, and on a busy machine the page is still growing by
 * thousands of pixels then: a section scrolled to would be carried away.
 * Most cards say "Loading…" until their data is in; the look, team and emails
 * cards grow without one, so each is waited for by what it then shows.
 */
async function whenLaidOut(page: Page) {
  const ids = await menu(page)
    .getByRole('link')
    .evaluateAll((links) => links.map((a) => new URL((a as HTMLAnchorElement).href).hash.slice(1)));
  expect(ids.length).toBeGreaterThan(0);
  for (const id of ids) {
    const card = page.locator(`#${id}`);
    await expect(card.locator('h2').first()).toBeVisible();
    await expect(card.getByText(m['common.loading'])).toHaveCount(0);
  }
  await expect(
    page.locator('#look').getByRole('heading', { name: m['branding.color.title'], exact: true }),
  ).toBeVisible();
  await expect(page.locator('#team li').first()).toBeVisible();
  if (ids.includes('emails'))
    await expect(page.locator('#emails').getByText(m['emails.weekly'])).toBeVisible();
}

test.beforeEach(async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('tablet'), 'the menu shows on a desktop-wide screen');
  await page.setViewportSize(DESKTOP);
  await useLanguage(page, 'en');
  await signUpSite(page, `menu-${String(info.workerIndex)}`);
});

test('the section menu marks the section being read', async ({ page }) => {
  await openSetup(page);
  await expect(item(page, m['setup.nav.look'])).toHaveAttribute('aria-current', 'location');
  await expect(marked(page)).toHaveCount(1);

  await readTo(page, 'records');
  await expect(item(page, m['setup.nav.records'])).toHaveAttribute('aria-current', 'location');
  await expect(marked(page)).toHaveCount(1);

  // At the bottom the last section is current, though its top never reaches the line.
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await expect(item(page, m['setup.nav.procedure'])).toHaveAttribute('aria-current', 'location');
  await expect(marked(page)).toHaveCount(1);

  // A click marks it at once, scrolls there, focuses its heading and sets the address.
  await item(page, m['setup.nav.hosts']).click();
  await expect(item(page, m['setup.nav.hosts'])).toHaveAttribute('aria-current', 'location', {
    timeout: 200,
  });
  const heading = page.locator('#hosts h2');
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page).toHaveURL(/\/app\/setup#hosts$/);
  // Still Hosts once the scroll has settled: the sections passed on the way did not take over.
  await page.waitForTimeout(1500);
  await expect(item(page, m['setup.nav.hosts'])).toHaveAttribute('aria-current', 'location');
  await expect(marked(page)).toHaveCount(1);
  const top = await heading.evaluate((el) => el.getBoundingClientRect().top);
  expect(top).toBeGreaterThanOrEqual(0);
  await expectAccessible(page);
});

for (const [hash, key] of [
  ['agreements', 'setup.agreements'],
  ['records', 'setup.nav.records'],
] as const) {
  test(`opening /setup#${hash} marks it and goes there`, async ({ page }) => {
    await openSetup(page, `/app/setup#${hash}`);
    await expect(page.locator(`#${hash} h2`)).toBeInViewport();
    await page.waitForTimeout(800);
    await expect(item(page, m[key])).toHaveAttribute('aria-current', 'location');
    await expect(marked(page)).toHaveCount(1);
  });
}

test('with reduced motion a click still goes to the section', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSetup(page);
  await item(page, m['setup.nav.records']).click();
  await expect(item(page, m['setup.nav.records'])).toHaveAttribute('aria-current', 'location');
  await expect(page.locator('#records h2')).toBeInViewport();
  await expect(page).toHaveURL(/#records$/);
  // Records sits near the end and cannot reach the line: the click's choice holds.
  await page.waitForTimeout(800);
  await expect(item(page, m['setup.nav.records'])).toHaveAttribute('aria-current', 'location');
  await expect(marked(page)).toHaveCount(1);
});
