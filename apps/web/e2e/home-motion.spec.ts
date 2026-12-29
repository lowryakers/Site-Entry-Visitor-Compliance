// The front page's motion (decision 0114, addendum 2026-12-27), from
// /site/motion-v3.js: headings, cards and product pictures rise into place as
// they come into view, the hero plays its entrance once on arrival, and the
// header lifts off the page once scrolled (more in site-motion.spec.ts). Checked here:
// - Nothing ever fades: every watched element is at opacity 1 on every frame
//   of its reveal, so axe and the contrast suite can never catch text mid-fade.
// - With no JavaScript, with reduced motion and in print, every element is at
//   opacity 1 with no translate and no filter, and nothing is animated.
// - If IntersectionObserver never answers, everything is shown after 2.5s.
// - The lifted header keeps its 44x44 targets, never scrolls sideways, and
//   lifting it moves nothing below it.
// Screenshots for review (JS on, JS off, reduced motion at 390, 768 and 1440)
// go to .e2e/screenshots, which CI keeps as an artifact; one device takes them.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { expectNoHorizontalScroll } from './support.ts';

const WATCHED =
  'main h2.display,.lvl,.stakes li,.facts li,.how-grid .step,.how-player,.tile.ind,.panel,.plan,.price-facts>div';
const ALL = `${WATCHED},.hero h1 .beat,.hero .lead,.hero .actions,.hero .fine,.hero .stage>*`;
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const WIDTHS = [
  [390, 844],
  [768, 1024],
  [1440, 900],
] as const;

/** Every element the motion could touch that is laid out, and how it is drawn now. */
const drawn = (page: Page) =>
  page.evaluate((all) => {
    return [...document.querySelectorAll<HTMLElement>(all)]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const s = getComputedStyle(el);
        return {
          what: `${el.tagName.toLowerCase()}.${el.className} "${el.textContent.trim().slice(0, 30)}"`,
          opacity: s.opacity,
          translate: s.translate,
          filter: s.filter,
          animations: el.getAnimations().length,
        };
      });
  }, ALL);

/** Every element as it would be with no motion at all. */
async function expectStill(page: Page) {
  const els = await drawn(page);
  expect(els.length).toBeGreaterThanOrEqual(8);
  const moved = els.filter(
    (e) => e.opacity !== '1' || e.translate !== 'none' || e.filter !== 'none' || e.animations > 0,
  );
  expect(moved, JSON.stringify(moved, null, 2)).toEqual([]);
}

test('with no JavaScript every element is simply there', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  expect(await page.evaluate(() => document.documentElement.className)).toBe('');
  await expectStill(page);
  await context.close();
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('the script changes nothing: no class, no reveal, no lifted header', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('load');
    await page.evaluate(() => {
      scrollTo({ top: 1200, behavior: 'instant' });
    });
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.className)).toBe('');
    expect(await page.locator('header.top.nav-scrolled').count()).toBe(0);
    await expectStill(page);
  });
});

test('in print every element is simply there, the header flat', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
  await page.evaluate(() => {
    scrollTo({ top: 400, behavior: 'instant' });
  });
  await expect(page.locator('header.top.nav-scrolled')).toHaveCount(1);
  // Elements below the screen are still waiting to be revealed.
  expect(await page.locator(`:is(${WATCHED}):not(.is-visible)`).count()).toBeGreaterThan(0);
  await page.emulateMedia({ media: 'print' });
  await expectStill(page);
  expect(
    await page.evaluate(
      () => getComputedStyle(document.querySelector('header.top') as Element).boxShadow,
    ),
  ).toBe('none');
});

test('if IntersectionObserver never answers, everything is shown after 2.5s', async ({ page }) => {
  await page.addInitScript(() => {
    window.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    } as unknown as typeof IntersectionObserver;
  });
  const start = Date.now();
  await page.goto('/');
  await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
  const waiting = `:is(${WATCHED}):not(.is-visible)`;
  expect(await page.locator(waiting).count()).toBeGreaterThan(0);
  await expect(page.locator(waiting)).toHaveCount(0, { timeout: 5000 });
  expect(Date.now() - start).toBeGreaterThanOrEqual(2400);
  // Once the reveal settles: whole and in place.
  await page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some((a) => a.timeline === document.timeline && a.playState === 'running'),
  );
  const els = await drawn(page);
  const off = els.filter((e) => e.opacity !== '1' || e.translate !== 'none' || e.filter !== 'none');
  expect(off, JSON.stringify(off, null, 2)).toEqual([]);
});

test('a revealed element rises at full opacity on every frame', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
  const frames = await page.evaluate(async (watched) => {
    const el = [...document.querySelectorAll<HTMLElement>(watched)].find(
      (e) => !e.classList.contains('is-visible') && e.getClientRects().length > 0,
    ) as HTMLElement;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const seen: { opacity: string; translate: string; filter: string }[] = [];
    // Every frame until it is in place (a 780ms reveal), capped well past that.
    for (let i = 0; i < 600; i += 1) {
      await new Promise(requestAnimationFrame);
      let o = 1;
      for (let a: Element | null = el; a; a = a.parentElement)
        o *= Number(getComputedStyle(a).opacity);
      const s = getComputedStyle(el);
      seen.push({ opacity: String(o), translate: s.translate, filter: s.filter });
      if (s.translate === 'none' && seen.some((f) => f.translate !== 'none')) break;
    }
    return seen;
  }, WATCHED);
  // It did move (frames mid-reveal), it ended in place, and never below opacity 1.
  expect(frames.some((f) => f.translate !== 'none')).toBe(true);
  expect(frames.at(-1)).toEqual({ opacity: '1', translate: 'none', filter: 'none' });
  expect(frames.filter((f) => f.opacity !== '1')).toEqual([]);
  // Nor is it ever blurred (decision 0114 addendum: no blur anywhere).
  expect(frames.filter((f) => f.filter !== 'none')).toEqual([]);
});

test('the lifted header keeps its targets and the page width, and moves nothing below it', async ({
  page,
}) => {
  await page.goto('/');
  await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
  const header = page.locator('header.top');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => {
      scrollTo({ top: 0, behavior: 'instant' });
    });
    await expect(header).not.toHaveClass(/nav-scrolled/);
    await page.evaluate(() => {
      scrollTo({ top: 600, behavior: 'instant' });
    });
    await expect(header).toHaveClass(/nav-scrolled/);
    // Every link and button in the header, as shown, at least 44x44.
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('header.top a, header.top summary, header.top button')]
        .filter((e) => !e.closest('.menu-panel'))
        .map((e) => ({ e, b: e.getBoundingClientRect() }))
        .filter(({ b }) => b.width > 0)
        .filter(({ b }) => b.width < 44 || b.height < 44)
        .map(({ e, b }) => `${e.className || e.tagName} ${String(b.width)}x${String(b.height)}`),
    );
    expect(small, `${String(width)}px`).toEqual([]);
    await expectNoHorizontalScroll(page);
    // Lifting the header is paint only: a section below it stays put to the
    // pixel. Measured from the top of the document with scroll anchoring off,
    // which would otherwise scroll to hide a shift.
    const jump = await page.evaluate(() => {
      document.documentElement.style.overflowAnchor = 'none';
      const h = document.querySelector('header.top') as Element;
      const s = document.querySelectorAll('main section')[1] as Element;
      const at = () => s.getBoundingClientRect().top + scrollY;
      const lifted = at();
      h.classList.remove('nav-scrolled');
      const flat = at();
      h.classList.add('nav-scrolled');
      document.documentElement.style.overflowAnchor = '';
      return Math.abs(lifted - flat);
    });
    expect(jump, `${String(width)}px`).toBeLessThanOrEqual(1);
  }
});

// The screenshots: one device takes them.
for (const mode of ['js-on', 'js-off', 'reduced-motion'] as const)
  test(`screenshots for review: ${mode} at 390, 768 and 1440`, async ({ browser }, info) => {
    test.skip(info.project.name !== 'phone-android', 'one device takes the screenshots');
    mkdirSync(SHOTS, { recursive: true });
    for (const [width, height] of WIDTHS) {
      const context = await browser.newContext({
        viewport: { width, height },
        javaScriptEnabled: mode !== 'js-off',
        reducedMotion: mode === 'reduced-motion' ? 'reduce' : 'no-preference',
      });
      const page = await context.newPage();
      await page.goto('/');
      await page.waitForLoadState('load');
      await page.waitForTimeout(700);
      await page.screenshot({
        path: new URL(`motion-${mode}-${String(width)}-top.png`, SHOTS).pathname,
      });
      await page.locator('#counts-h').scrollIntoViewIfNeeded();
      await page.waitForTimeout(800);
      await expectNoHorizontalScroll(page);
      await page.screenshot({
        path: new URL(`motion-${mode}-${String(width)}-mid.png`, SHOTS).pathname,
      });
      await context.close();
    }
  });
