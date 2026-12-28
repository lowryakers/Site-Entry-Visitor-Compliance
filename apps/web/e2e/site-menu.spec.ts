// The public site's phone menu (decisions 0029 and 0117): a <details> in the
// shared header. At 820px and under the header holds only the Entrisa logo
// (mark and wordmark) and the menu button; the menu holds Start free trial
// first, as the primary button, then Demo while the demo is on, then How it
// works, Pricing and Sign in. One small script (menu-v3.js) closes it on a
// link (at once), a scroll (riding up with the page as it fades, closed at 80px), Escape or a tap
// outside (a 220ms fade), and keeps the button's aria-expanded in step
// (decision 0030); with reduced motion it closes at once. Without JavaScript it
// still opens and closes with its button.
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
const MENU_ORDER = ['Start free trial', 'Demo', 'How it works', 'Pricing', 'Sign in'];
/** The same on a Spanish page (decision 0063); the demo's link is "Demo" in both. */
const MENU_ORDER_ES = [
  'Comenzar prueba gratis',
  'Demo',
  'Cómo funciona',
  'Precios',
  'Iniciar sesión',
];
const SPANISH_PAGE = '/es/compare';

/**
 * After a jump to an anchor: wait until the heading is on screen and has not
 * moved for three samples in a row, then return where it is. (Smooth
 * scrolling can pause mid-way in a headless browser, so "the page stopped"
 * alone is too early.)
 */
async function settledHeading(page: Page, selector: string) {
  const viewport = page.viewportSize()?.height ?? 0;
  let last = Number.NaN;
  let still = 0;
  for (let i = 0; i < 40 && still < 3; i++) {
    await page.waitForTimeout(150);
    const y = (await page.locator(selector).boundingBox())?.y ?? Number.NaN;
    still = y === last && y >= 0 && y < viewport ? still + 1 : 0;
    last = y;
  }
  expect(still, `the jump to ${selector} settled on screen`).toBe(3);
  const heading = await page.locator(selector).boundingBox();
  if (!heading) throw new Error(`no ${selector}`);
  return heading;
}
const settledPricingHeading = (page: Page) => settledHeading(page, 'h2#pricing');

/** The bottom of the sticky header, in the viewport. */
async function headerBottom(page: Page) {
  const header = await page.locator('header.top').boundingBox();
  if (!header) throw new Error('no header');
  return header.y + header.height;
}

/** The open panel's opacity as painted now. */
const panelOpacity = (page: Page) =>
  panel(page).evaluate((e) => Number(getComputedStyle(e).opacity));

/** Freeze the page's timers (page.clock), so a fade under way stays under way. */
async function freezeClock(page: Page) {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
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

test('at 390px: the open menu leads with Start free trial as the primary button, then Demo, How it works, Pricing and Sign in', async ({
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
    const bottom = await headerBottom(page);
    expect(heading.y).toBeGreaterThanOrEqual(bottom);
    expect(heading.y).toBeLessThanOrEqual(bottom + 40);
  });

  test(`at ${String(width)}px: How it works closes the menu at once and lands the video's heading just under the header`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await openMenu(page);
    await menuLinks(page).nth(MENU_ORDER.indexOf('How it works')).click();
    // Closed as the link was chosen: no fade first.
    await expect(menu(page)).not.toHaveAttribute('open');
    await expect(page).toHaveURL(/\/#how-it-works$/);
    const heading = await settledHeading(page, 'h2#how-h');
    await expect(page.locator('h2#how-h')).toHaveText('See how it works');
    await expect(page.locator('h2#how-h')).toBeInViewport({ ratio: 1 });
    const bottom = await headerBottom(page);
    expect(heading.y, 'below the header').toBeGreaterThanOrEqual(bottom);
    expect(heading.y, 'just under it, as Pricing lands').toBeLessThanOrEqual(bottom + 40);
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

for (const [width, height] of [
  [390, 844],
  [320, 700],
] as const) {
  test(`at ${String(width)}px on a Spanish page: the menu reads Comenzar prueba gratis, Demo, Cómo funciona, Precios, Iniciar sesión, and passes axe with nothing sideways`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(SPANISH_PAGE);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await openMenu(page);
    const links = menuLinks(page);
    await expect(links).toHaveText(MENU_ORDER_ES);
    await expect(links.nth(MENU_ORDER_ES.indexOf('Cómo funciona'))).toHaveAttribute(
      'href',
      '/#how-it-works',
    );
    for (const link of await links.all()) {
      const box = await link.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  });
}

/** The panel's opacity d px into a scroll: (1 - d/80)², mostly gone by 50px. */
const scrollOpacity = (d: number) => (1 - d / 80) ** 2;

test('at 390px: the menu rides up with a scroll and fades out fast, comes back when the visitor scrolls back, and closes at 80px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openMenu(page);
  const scrollPage = (top: number) =>
    page.evaluate((y) => {
      window.scrollTo({ top: y, behavior: 'instant' });
    }, top);
  /** Where the panel's top is painted now (the header is sticky, so it stays put). */
  const panelTop = async () => (await panel(page).boundingBox())?.y ?? Number.NaN;
  const restingTop = await panelTop();
  const expectAt = async (d: number) => {
    // Up with the page, 1px for 1px, and faded on the curve.
    await expect.poll(panelTop).toBeCloseTo(restingTop - d, 0);
    await expect.poll(() => panelOpacity(page)).toBeCloseTo(scrollOpacity(d), 1);
    await expect(menu(page)).toHaveAttribute('open', '');
    await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  };
  // 25px: up 25px, about half left.
  await scrollPage(25);
  await expectAt(25);
  // 50px: up 50px and mostly gone.
  await scrollPage(50);
  await expectAt(50);
  expect(await panelOpacity(page), 'mostly gone by 50px').toBeLessThan(0.2);
  // Back to where it opened: in place and whole again.
  await scrollPage(0);
  await expect.poll(panelTop).toBeCloseTo(restingTop, 0);
  await expect.poll(() => panelOpacity(page)).toBe(1);
  await expect(panel(page)).toHaveCSS('transform', 'none');
  await expect(menu(page)).toHaveAttribute('open', '');
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  // 75px: nearly gone, still open; past 80px: closed.
  await scrollPage(75);
  await expectAt(75);
  await scrollPage(85);
  await expect(menu(page)).not.toHaveAttribute('open');
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  // Opened again further down, it starts in place and whole, from there.
  await openMenu(page);
  expect(await panelOpacity(page)).toBe(1);
  expect(await panelTop()).toBeCloseTo(restingTop, 0);
});

test('at 390px: Escape fades the menu out (button already reads closed), then closes it and puts focus on the button', async ({
  page,
}) => {
  await freezeClock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const button = menuButton(page);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(menuLinks(page).first()).toBeFocused();
  await page.keyboard.press('Escape');
  // The timers are held: the fade is under way and stays so.
  await expect(menu(page)).toHaveClass(/\bmenu-closing\b/);
  await expect(menu(page)).toHaveAttribute('open', '');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page)).toHaveCSS('opacity', '0');
  await expect(panel(page)).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -8)');
  // 220ms on, it has closed and focus is back on the button, with its ring.
  await page.clock.runFor(220);
  await expect(menu(page)).not.toHaveAttribute('open');
  await expect(menu(page)).not.toHaveClass(/\bmenu-closing\b/);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  expect((await ring(page)).outline).toBe('solid 3px');
});

/** A link on the page below the open panel, and the middle of it. */
async function linkBelowPanel(page: Page) {
  const found = await page.evaluate(() => {
    const bottom = (document.querySelector('.menu-panel') as Element).getBoundingClientRect()
      .bottom;
    for (const a of document.querySelectorAll('main a[href]')) {
      const r = a.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (
        r.top > bottom + 8 &&
        r.bottom < innerHeight - 8 &&
        document.elementFromPoint(x, y)?.closest('a') === a
      )
        return { x, y };
    }
    return null;
  });
  if (!found) throw new Error('no link below the open panel');
  return found;
}

test('at 390px: a tap outside fades the menu out and never lands on the link underneath, nor does a tap during the fade', async ({
  page,
}) => {
  await freezeClock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openMenu(page);
  const link = await linkBelowPanel(page);
  const start = page.url();
  await page.touchscreen.tap(link.x, link.y);
  // Fading (the timers are held), the button already reads closed, and the
  // link under the tap did nothing.
  await expect(menu(page)).toHaveClass(/\bmenu-closing\b/);
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page)).toHaveCSS('pointer-events', 'none');
  expect(page.url()).toBe(start);
  // A second tap during the fade, on the same link: still nothing.
  await page.touchscreen.tap(link.x, link.y);
  expect(page.url()).toBe(start);
  await expect(menu(page)).toHaveClass(/\bmenu-closing\b/);
  await page.clock.runFor(220);
  await expect(menu(page)).not.toHaveAttribute('open');
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'false');
  expect(page.url()).toBe(start);
  // With the menu closed, the same tap follows the link as usual.
  await page.touchscreen.tap(link.x, link.y);
  // (/try may redirect on: any move from this page will do.)
  await expect(page).not.toHaveURL(start);
});

test('at 390px: tapping the button during the fade opens the menu again', async ({ page }) => {
  await freezeClock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await openMenu(page);
  const link = await linkBelowPanel(page);
  await page.touchscreen.tap(link.x, link.y);
  await expect(menu(page)).toHaveClass(/\bmenu-closing\b/);
  await menuButton(page).tap();
  await expect(menu(page)).not.toHaveClass(/\bmenu-closing\b/);
  await expect(menu(page)).toHaveAttribute('open', '');
  await expect(menuButton(page)).toHaveAttribute('aria-expanded', 'true');
  await page.clock.runFor(500);
  await expect(menu(page)).toHaveAttribute('open', '');
  await expect(panel(page)).toHaveCSS('opacity', '1');
});

test('at 390px with reduced motion: Escape, a tap outside and a scroll each close the menu at once, with no fade', async ({
  page,
}) => {
  // The timers are held, so only a close with no fade can pass.
  await freezeClock(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const button = menuButton(page);

  // Escape: closed, focus on the button.
  await openMenu(page);
  await page.keyboard.press('Escape');
  await expect(menu(page)).not.toHaveAttribute('open');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();

  // A tap outside: closed, and the link underneath did nothing.
  await openMenu(page);
  const link = await linkBelowPanel(page);
  const start = page.url();
  await page.touchscreen.tap(link.x, link.y);
  await expect(menu(page)).not.toHaveAttribute('open');
  await expect(menu(page)).not.toHaveClass(/\bmenu-closing\b/);
  expect(page.url()).toBe(start);

  // A scroll: closed past 24px, never faded on the way.
  await openMenu(page);
  await page.evaluate(() => {
    scrollTo({ top: 20, behavior: 'instant' });
  });
  // (requestAnimationFrame is held with the clock: wait a few real frames from here.)
  await page.waitForTimeout(100);
  await expect(menu(page)).toHaveAttribute('open', '');
  expect(await panelOpacity(page)).toBe(1);
  await expect(panel(page), 'no move with reduced motion').toHaveCSS('transform', 'none');
  await page.evaluate(() => {
    scrollTo({ top: 60, behavior: 'instant' });
  });
  await expect(menu(page)).not.toHaveAttribute('open');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
});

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

test('at 821px: no menu, the header shows Pricing, the demo, Sign in and Start free trial', async ({
  page,
}) => {
  await page.setViewportSize({ width: 821, height: 900 });
  await page.goto('/');
  await expect(menuButton(page)).toBeHidden();
  const nav = desktopNav(page);
  await expect(nav).toBeVisible();
  // How it works joins from 1024px, where it fits on one row in both languages.
  await expect(nav.getByRole('link')).toHaveText(
    ['Pricing', 'Try the demo', 'Sign in', 'Start free trial'],
    { useInnerText: true },
  );
  await expectNoHorizontalScroll(page);
});

for (const width of [1024, 1280, 1440]) {
  for (const [url, words] of [
    ['/', ['How it works', 'Pricing', 'Try the demo', 'Sign in', 'Start free trial']],
    [
      SPANISH_PAGE,
      ['Cómo funciona', 'Precios', 'Try the demo', 'Iniciar sesión', 'Comenzar prueba gratis'],
    ],
  ] as const) {
    test(`at ${String(width)}px on ${url}: no menu, the header shows How it works, Pricing, the demo, Sign in and Start free trial on one row`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(url);
      await expect(menuButton(page)).toBeHidden();
      const nav = page.locator('header.top nav.top');
      await expect(nav).toBeVisible();
      await expect(nav.getByRole('link')).toHaveText([...words], { useInnerText: true });
      await expect(nav.getByRole('link').first()).toHaveAttribute('href', '/#how-it-works');
      // One row: every link and the logo share a middle, and the bar keeps its height.
      const items = await barItems(page);
      const middles = items.map((i) => Math.round(i.middle));
      expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(4);
      const header = await page.locator('header.top').boundingBox();
      expect(header?.height ?? 0).toBeLessThanOrEqual(74);
      await expectNoHorizontalScroll(page);
    });
  }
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

// The menu's v3 screenshots for review: the open menu in both languages, and
// four frames each of the scroll fade and the tap-outside fade.
test('screenshots for review: the open menu in English and Spanish, the scroll fade and the tap-outside fade', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'phone-android', 'one device takes the screenshots');
  mkdirSync(SHOTS, { recursive: true });
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL ?? '',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  const save = (name: string) =>
    page.screenshot({ path: new URL(`menu-v3-${name}.png`, SHOTS).pathname });
  const ready = async (url: string) => {
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
  };

  await ready(SPANISH_PAGE);
  await openMenu(page);
  await save('390-open-es');

  await page.clock.install();
  await ready('/');
  await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
  await openMenu(page);
  await save('390-open-en');

  // The scroll fade: 0, 25, 50 and 75 of its 80px.
  for (const [i, top] of [0, 25, 50, 75].entries()) {
    await page.evaluate((y) => {
      scrollTo({ top: y, behavior: 'instant' });
    }, top);
    await expect.poll(() => panelOpacity(page)).toBeCloseTo(scrollOpacity(top), 1);
    await save(`scroll-fade-${String(i + 1)}-${String(top)}px`);
  }
  await page.evaluate(() => {
    scrollTo({ top: 0, behavior: 'instant' });
  });
  await expect.poll(() => panelOpacity(page)).toBe(1);

  // The tap-outside fade, held at 0, 70, 140 and 210ms of its 220ms.
  await page.clock.pauseAt(Date.now() + 60_000);
  const link = await linkBelowPanel(page);
  await page.touchscreen.tap(link.x, link.y);
  await expect(menu(page)).toHaveClass(/\bmenu-closing\b/);
  for (const [i, ms] of [0, 70, 140, 210].entries()) {
    await panel(page).evaluate((e, t) => {
      for (const a of e.getAnimations()) {
        a.pause();
        a.currentTime = t;
      }
    }, ms);
    await save(`tap-outside-fade-${String(i + 1)}-${String(ms)}ms`);
  }
  await context.close();
});
