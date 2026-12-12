// The live demo's ways in (decision 0049): with the demo on, the site header
// never wraps, from a small phone to a desktop, and every new link is a full
// touch target. Which links render and where they point is checked in the API
// suite (demo.test.ts).
import { expect, test } from './test.ts';

const WIDTHS = [320, 360, 390, 414, 440, 441, 480, 481, 540, 600, 601, 720, 1024, 1280];

test('the header stays one row at every width with the demo links in it', async ({
  browser,
  page,
}, info) => {
  test.skip(!info.project.name.startsWith('phone-android'), 'one run covers every width');
  await page.goto('/');
  const base = new URL(page.url()).origin;
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({
      viewport: { width, height: 800 },
      isMobile: width <= 480,
      hasTouch: width <= 480,
      baseURL: base,
    });
    const p = await ctx.newPage();
    await p.goto('/');
    const r = await p.evaluate((deviceWidth) => {
      const header = document.querySelector('header.top')?.getBoundingClientRect();
      const shown = [...document.querySelectorAll('header.top .wrap > *, header.top nav.top > a')]
        .filter((e) => !e.closest('.menu-panel'))
        .map((e) => e.getBoundingClientRect())
        .filter((b) => b.width > 0);
      // Measured against the device's width: on a phone the browser widens its
      // layout to fit what overflows, so the window's own width would hide it.
      const rightmost = Math.max(...shown.map((b) => b.right));
      const demo = [...document.querySelectorAll('header.top a[href="/try"]')]
        .map((e) => e.getBoundingClientRect())
        .filter((b) => b.width > 0);
      return {
        headerHeight: header?.height ?? 0,
        tops: shown.map((b) => Math.round(b.top + b.height / 2)),
        demo: demo.map((b) => ({ w: b.width, h: b.height })),
        wide: document.documentElement.scrollWidth > deviceWidth,
        overflows: rightmost > deviceWidth,
      };
    }, width);
    // One row: every item's middle on the same line, and the header no taller than before.
    expect(Math.max(...r.tops) - Math.min(...r.tops), `${String(width)}px one row`).toBeLessThan(6);
    expect(r.headerHeight, `${String(width)}px header`).toBeLessThan(80);
    expect(r.overflows, `${String(width)}px header inside the screen`).toBe(false);
    expect(r.wide, `${String(width)}px sideways scroll`).toBe(false);
    // Exactly one demo link shows, and it is at least 44x44.
    expect(r.demo, `${String(width)}px demo link`).toHaveLength(1);
    expect(r.demo[0]?.h ?? 0).toBeGreaterThanOrEqual(44);
    expect(r.demo[0]?.w ?? 0).toBeGreaterThanOrEqual(44);
    await ctx.close();
  }
});
