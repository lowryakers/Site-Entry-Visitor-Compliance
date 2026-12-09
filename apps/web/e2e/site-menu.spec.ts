// The public site's phone menu (decision 0029): a <details> in the shared
// header. At 480px and under it holds Pricing and Sign in; the header keeps
// the logo, Start free trial (above 360px) and the menu button. One small
// script closes it on a link, a scroll, Escape or a tap outside (decision
// 0030); without JavaScript it still opens and closes with its button.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const menuButton = (page: Page) => page.locator('header.top summary.menu-btn');
const menu = (page: Page) => page.locator('header.top details.menu');
const panel = (page: Page) => page.locator('header.top .menu-panel');
const desktopNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const headerCta = (page: Page) => page.locator('header.top a.cta-m');
const logo = (page: Page) => page.locator('header.top a.brand');

/** Vertical centre of an element, to tell whether things share a row. */
const middle = async (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top + r.height / 2;
  });

/**
 * After a jump to #pricing: wait until the heading is on screen and has not
 * moved for three samples in a row, then return where it is. (Smooth
 * scrolling can pause mid-way in a headless browser, so "the page stopped"
 * alone is too early.)
 */
async function settledPricingHeading(page: Page) {
  const viewport = page.viewportSize()?.height ?? 0;
  let last = Number.NaN;
  let still = 0;
  for (let i = 0; i < 40 && still < 3; i++) {
    await page.waitForTimeout(150);
    const y = (await page.locator('h2#pricing').boundingBox())?.y ?? Number.NaN;
    still = y === last && y >= 0 && y < viewport ? still + 1 : 0;
    last = y;
  }
  expect(still, 'the jump to Pricing settled on screen').toBe(3);
  const heading = await page.locator('h2#pricing').boundingBox();
  if (!heading) throw new Error('no pricing heading');
  return heading;
}

async function openMenu(page: Page) {
  await menuButton(page).click();
  await expect(menu(page)).toHaveAttribute('open', '');
  await expect(panel(page)).toBeVisible();
}

for (const [width, height] of [
  [390, 844],
  [320, 700],
] as const) {
  test(`at ${String(width)}px: logo, menu button${width > 360 ? ' and Start free trial on one row' : ', no header CTA'}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(menuButton(page)).toBeVisible();
    await expect(menuButton(page)).toHaveAccessibleName('Menu');
    await expect(desktopNav(page)).toBeHidden();
    if (width > 360) {
      await expect(headerCta(page)).toBeVisible();
      const row = await middle(page, 'header.top a.brand');
      for (const selector of ['header.top a.cta-m', 'header.top summary.menu-btn'])
        expect(Math.abs((await middle(page, selector)) - row), selector).toBeLessThan(4);
    } else {
      await expect(headerCta(page)).toBeHidden();
      await expect(logo(page)).toBeVisible();
    }
    // Closed: accessible, nothing sideways.
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  });

  test(`at ${String(width)}px: the menu opens from the keyboard, and Pricing closes it and lands under the header`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await menuButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page)).toBeVisible();
    await expect(menu(page)).toHaveAttribute('open', '');
    // Open: accessible, nothing sideways.
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);

    await page.keyboard.press('Tab');
    await expect(page.locator('a.menu-row').first()).toBeFocused();
    await expect(page.locator('a.menu-row').first()).toHaveText('Pricing');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#pricing$/);
    const heading = await settledPricingHeading(page);
    // The menu closed as the link was chosen, so the heading sits just under
    // the header (about 84px), not under an open panel.
    await expect(menu(page)).not.toHaveAttribute('open');
    const header = await page.locator('header.top').boundingBox();
    if (!header) throw new Error('no header');
    const headerBottom = header.y + header.height;
    expect(heading.y).toBeGreaterThanOrEqual(headerBottom);
    expect(heading.y).toBeLessThanOrEqual(headerBottom + 40);
  });

  test(`at ${String(width)}px: scrolling with the menu open closes it`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openMenu(page);
    await page.mouse.move(width / 2, height - 100);
    // A wheel where the browser has one; mobile WebKit has none in Playwright,
    // so there the page is scrolled directly (the same scroll event).
    await page.mouse.wheel(0, 300).catch(() =>
      page.evaluate(() => {
        window.scrollBy(0, 300);
      }),
    );
    await expect(menu(page)).not.toHaveAttribute('open');
  });

  test(`at ${String(width)}px: Escape closes the menu and returns focus to its button`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openMenu(page);
    await page.keyboard.press('Escape');
    await expect(menu(page)).not.toHaveAttribute('open');
    await expect(menuButton(page)).toBeFocused();
  });

  test(`at ${String(width)}px: a tap on the page below the panel closes the menu`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openMenu(page);
    // The hero's sentence: below the open panel, and not a link.
    await page.locator('.hero .lead').click();
    await expect(menu(page)).not.toHaveAttribute('open');
    await expect(page).toHaveURL(/\/$/);
  });
}

test('without JavaScript the menu works as before: it stays open and Pricing lands below it', async ({
  browser,
}, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL ?? '',
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto('/');
  await openMenu(page);
  await page.locator('a.menu-row', { hasText: 'Pricing' }).click();
  await expect(page).toHaveURL(/#pricing$/);
  const heading = await settledPricingHeading(page);
  await expect(menu(page)).toHaveAttribute('open', '');
  const open = await panel(page).boundingBox();
  if (!open) throw new Error('no open panel');
  // The 244px scroll padding while open (decision 0029) is the fallback.
  expect(heading.y).toBeGreaterThanOrEqual(open.y + open.height);
  await context.close();
});

test('from a legal page, the menu’s Pricing leads to the front page’s pricing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/terms');
  await openMenu(page);
  await page.locator('a.menu-row', { hasText: 'Pricing' }).click();
  await expect(page).toHaveURL(/\/#pricing$/);
  await expect(page.locator('h2#pricing')).toBeVisible();
});

for (const width of [481, 1440]) {
  test(`at ${String(width)}px: no menu, the header shows Pricing, Sign in and Start free trial`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(menuButton(page)).toBeHidden();
    const nav = desktopNav(page);
    await expect(nav).toBeVisible();
    for (const name of ['Pricing', 'Sign in', 'Start free trial'])
      await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(headerCta(page)).toBeHidden();
    await expectNoHorizontalScroll(page);
  });
}
