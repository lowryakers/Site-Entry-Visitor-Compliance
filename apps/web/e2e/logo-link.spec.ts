// The public site's header logo is a link home, and a full touch target
// (WCAG 2.5.5, Apple's 44pt): the logo link at least 44px tall, and the demo's
// Entrisa mark, which replaces the logo on phones, at least 44x44. The hit area
// grows around the logo, never the logo itself. The suite's server has the demo
// on; with it off, the server's own renderer is served in place of the front
// page, so it is checked with the same styles and layout.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { homePage } from '../../api/src/site/home.ts';

const TARGET = 44;
/** The logo's own height at each width, as drawn before the link grew. */
const LOGO_HEIGHT = { 375: 28, 1280: 34 } as const;
const MARK = 32;

const measure = (page: Page) =>
  page.evaluate(() => {
    const link = document.querySelector('header.top a.brand');
    const box = link?.getBoundingClientRect();
    const shown = [...(link?.querySelectorAll('img') ?? [])]
      .map((img) => ({ mark: img.classList.contains('mark'), box: img.getBoundingClientRect() }))
      .filter((i) => i.box.width > 0);
    return {
      w: box?.width ?? 0,
      h: box?.height ?? 0,
      images: shown.map((i) => ({ mark: i.mark, h: i.box.height })),
      wide: document.documentElement.scrollWidth > window.innerWidth,
    };
  });

test('the header logo link is at least 44px tall and the demo mark at least 44x44', async ({
  browser,
  page,
}, info) => {
  test.skip(!info.project.name.startsWith('phone-android'), 'one run covers every case');
  await page.goto('/');
  const base = new URL(page.url()).origin;
  const demoOff = homePage(base, { demo: false });
  for (const demo of [true, false])
    for (const width of [375, 1280] as const) {
      const at = `${String(width)}px, demo ${demo ? 'on' : 'off'}`;
      const phone = width <= 480;
      const ctx = await browser.newContext({
        viewport: { width, height: 800 },
        isMobile: phone,
        hasTouch: phone,
        baseURL: base,
      });
      const p = await ctx.newPage();
      if (!demo)
        await p.route(
          (url) => url.pathname === '/',
          async (route) => route.fulfill({ response: await route.fetch(), body: demoOff }),
        );
      await p.goto('/');
      await expect(p.locator('header.top')).toHaveClass(demo ? /has-demo/ : /^top$/);
      const r = await measure(p);
      // Exactly one image shows: the mark with the demo on at a phone's width, else the logo.
      const mark = demo && phone;
      expect(r.images, `${at} images shown`).toHaveLength(1);
      expect(r.images[0]?.mark, `${at} mark shown`).toBe(mark);
      // The logo is drawn at its own size; only the link around it grows.
      expect(r.images[0]?.h, `${at} logo size`).toBe(mark ? MARK : LOGO_HEIGHT[width]);
      expect(r.h, `${at} link height`).toBeGreaterThanOrEqual(TARGET);
      if (mark) expect(r.w, `${at} mark link width`).toBeGreaterThanOrEqual(TARGET);
      expect(r.wide, `${at} sideways scroll`).toBe(false);
      await ctx.close();
    }
});
