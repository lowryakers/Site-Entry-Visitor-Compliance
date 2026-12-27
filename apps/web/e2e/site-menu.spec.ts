// The public site's phone menu (decisions 0029 and 0117): a <details> in the
// shared header. At 820px and under the header holds only the Entrisa logo
// (mark and wordmark) and the menu button; the menu holds Start free trial
// first, as the primary button, then Demo while the demo is on, then Pricing
// and Sign in. One small script (menu-v2.js) closes it on a link, a scroll,
// Escape or a tap outside, and keeps the button's aria-expanded in step
// (decision 0030); without JavaScript it still opens and closes with its button.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const menuButton = (page: Page) => page.locator('header.top summary.menu-btn');
const menu = (page: Page) => page.locator('header.top details.menu');
const panel = (page: Page) => page.locator('header.top .menu-panel');
const menuLinks = (page: Page) => panel(page).getByRole('link');
const desktopNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
/** The menu's links in order. This server runs with the demo on (DEMO_ENABLED). */
const MENU_ORDER = ['Start free trial', 'Demo', 'Pricing', 'Sign in'];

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

/** What a visitor can see or tap in the header bar, outside the menu's panel. */
const barItems = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'header.top a, header.top summary, header.top button, header.top img',
      ),
    ]
      .filter((e) => !e.closest('.menu-panel'))
      .map((e) => ({ e, b: e.getBoundingClientRect() }))
      .filter(({ b }) => b.width > 0 && b.height > 0)
      .map(({ e, b }) => ({
        what: `${e.tagName.toLowerCase()}${e.classList[0] ? `.${e.classList[0]}` : ''}`,
        w: b.width,
        h: b.height,
        middle: b.top + b.height / 2,
      })),
  );

/** The focus ring an element shows when reached from the keyboard. */
const ring = (page: Page) =>
  page.evaluate(() => {
    const s = getComputedStyle(document.activeElement as Element);
    return { outline: `${s.outlineStyle} ${s.outlineWidth}`, shadow: s.boxShadow };
  });

for (const [width, height] of [
  [390, 844],
  [768, 1024],
  [320, 700],
] as const) {
  test(`at ${String(width)}px: the header holds only the logo (mark and wordmark) and the menu button`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(menuButton(page)).toBeVisible();
    await expect(menuButton(page)).toHaveAccessibleName('Menu');
    await expect(desktopNav(page)).toBeHidden();
    const items = await barItems(page);
    expect(items.map((i) => i.what)).toEqual(['a.brand', 'img', 'summary.menu-btn']);
    const [brand, logo, button] = items as [
      (typeof items)[0],
      (typeof items)[0],
      (typeof items)[0],
    ];
    // The whole logo, the wordmark beside the mark: far wider than tall.
    expect(logo.w / logo.h, 'the logo shows its wordmark').toBeGreaterThan(3);
    await expect(page.locator('header.top a.brand img')).toHaveAccessibleName('Entrisa');
    // One row, every target at least 44x44 (the logo link at least 44 tall).
    expect(Math.abs(button.middle - brand.middle)).toBeLessThan(4);
    expect(brand.h).toBeGreaterThanOrEqual(44);
    expect(button.w).toBeGreaterThanOrEqual(44);
    expect(button.h).toBeGreaterThanOrEqual(44);
    // Closed: accessible, nothing sideways.
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  });
}

for (const [width, height] of [
  [390, 844],
  [768, 1024],
] as const) {
  test(`at ${String(width)}px: Enter and Space open and close the menu, aria-expanded follows, and Escape returns focus to the button`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    const button = menuButton(page);
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await button.focus();
    for (const key of ['Enter', ' ']) {
      await page.keyboard.press(key);
      await expect(menu(page), `${key} opens`).toHaveAttribute('open', '');
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press(key);
      await expect(menu(page), `${key} closes`).not.toHaveAttribute('open');
      await expect(button).toHaveAttribute('aria-expanded', 'false');
    }
    // Escape from inside the menu closes it and puts focus back on its button.
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(menuLinks(page).first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).not.toHaveAttribute('open');
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    await expect(button).toBeFocused();
    // The button shows a focus ring there.
    expect((await ring(page)).outline).toBe('solid 3px');
  });
}

test('at 390px: the open menu leads with Start free trial as the primary button, then Demo, Pricing and Sign in', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  // Opened from the keyboard, the first Tab lands on the trial button, with its ring.
  // (Opened by a tap first, WebKit does not move focus on into the menu.)
  await menuButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Tab');
  const links = menuLinks(page);
  const trial = links.first();
  await expect(trial).toBeFocused();
  expect(await ring(page)).toEqual({
    outline: 'solid 3px',
    shadow: 'rgb(255, 255, 255) 0px 0px 0px 3px',
  });
  await expect(links).toHaveText(MENU_ORDER);
  // The same sign-up address as the wide header's button, in the same accent fill.
  const wide = page.locator('header.top nav.top a.cta');
  await expect(trial).toHaveAttribute('href', (await wide.getAttribute('href')) ?? 'none');
  await expect(trial).toHaveClass(/\bcta\b/);
  const fill = (selector: string) =>
    page.locator(selector).evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await fill('header.top .menu-panel a.cta')).toBe(await fill('header.top nav.top a.cta'));
  await expect(links.nth(1)).toHaveAttribute('href', '/try');
  // Every link a full touch target.
  for (const link of await links.all()) {
    const box = await link.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // Open: accessible, nothing sideways.
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
});

test('at 390px on a subpage: the header and its menu pass axe, closed and open, with nothing sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/support');
  expect((await barItems(page)).map((i) => i.what)).toEqual(['a.brand', 'img', 'summary.menu-btn']);
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
  await openMenu(page);
  await expect(menuLinks(page)).toHaveText(MENU_ORDER);
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
});

for (const [width, height] of [
  [390, 844],
  [320, 700],
] as const) {
  test(`at ${String(width)}px: the menu opens from the keyboard, and Pricing closes it and lands under the header`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await menuButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page)).toBeVisible();
    for (let i = 0; i < MENU_ORDER.indexOf('Pricing') + 1; i++) await page.keyboard.press('Tab');
    const pricing = menuLinks(page).nth(MENU_ORDER.indexOf('Pricing'));
    await expect(pricing).toBeFocused();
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
    await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test(`at ${String(width)}px: a tap on the page below the panel closes the menu`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openMenu(page);
    // The first point on the page below the open panel that is not a link or
    // other control (the panel's height follows the menu's rows).
    const point = await page.evaluate(() => {
      const bottom = (document.querySelector('.menu-panel') as Element).getBoundingClientRect()
        .bottom;
      for (let y = Math.ceil(bottom) + 12; y < innerHeight - 12; y += 8) {
        const hit = document.elementFromPoint(24, y);
        if (hit && !hit.closest('a,button,summary,input,label,select,textarea,details'))
          return { x: 24, y };
      }
      return null;
    });
    if (!point) throw new Error('no plain page below the open panel');
    await page.mouse.click(point.x, point.y);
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
  // The scroll padding while open (decisions 0029, 0117) is the fallback.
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

for (const width of [821, 1440]) {
  test(`at ${String(width)}px: no menu, the header shows Pricing, the demo, Sign in and Start free trial`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(menuButton(page)).toBeHidden();
    const nav = desktopNav(page);
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('link')).toHaveText(
      ['Pricing', 'Try the demo', 'Sign in', 'Start free trial'],
      { useInnerText: true },
    );
    await expectNoHorizontalScroll(page);
  });
}

// The screenshots for review (uploaded with the CI run's other screenshots):
// one device takes them.
test('screenshots for review: the header at 390, 768 and 1440, the open menu, the hero line and the lifted header', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'phone-android', 'one device takes the screenshots');
  mkdirSync(SHOTS, { recursive: true });
  const at = async (width: number, height: number) => {
    const context = await browser.newContext({
      baseURL: info.project.use.baseURL ?? '',
      viewport: { width, height },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
    await page.evaluate(() => document.fonts.ready);
    return { context, page };
  };
  const save = (page: Page, name: string, clip?: { height: number }) =>
    page.screenshot({
      path: new URL(`header-${name}.png`, SHOTS).pathname,
      ...(clip ? { clip: { x: 0, y: 0, width: page.viewportSize()?.width ?? 0, ...clip } } : {}),
    });

  const phone = await at(390, 844);
  await save(phone.page, '390-closed', { height: 160 });
  await openMenu(phone.page);
  await save(phone.page, '390-menu-open');
  await phone.page.keyboard.press('Escape');
  await phone.page.locator('.hero .fine').scrollIntoViewIfNeeded();
  await save(phone.page, '390-hero-line');
  await phone.page.evaluate(() => {
    scrollTo({ top: 900, behavior: 'instant' });
  });
  await expect(phone.page.locator('header.top')).toHaveClass(/nav-scrolled/);
  await phone.page.waitForTimeout(400);
  await save(phone.page, '390-scrolled-lifted', { height: 240 });
  await phone.context.close();

  for (const [width, height] of [
    [768, 1024],
    [1440, 900],
  ] as const) {
    const wide = await at(width, height);
    await save(wide.page, String(width), { height: 160 });
    await wide.context.close();
  }
});
