// The public site's header logo is a link home, and a full touch target
// (WCAG 2.5.5, Apple's 44pt): the logo link at least 44px tall. Since decision
// 0117 the header shows the whole logo, the mark with the Entrisa wordmark, at
// every width, in every language and with the demo on or off: never a square
// mark alone. The hit area grows around the logo, never the logo itself.
//
// The header is built by one function from its language and the demo switch,
// so rendering it for each pair covers every page's header, including a flag
// the browser suite's server is not running with (as e2e/header-fit.spec.ts).
import { expect, test } from './test.ts';
import { layout } from '../../api/src/site/pages.ts';

const TARGET = 44;
const WIDTHS = [375, 1280] as const;
/** The logo's drawn height at each width. */
const LOGO_HEIGHT = { 375: 28, 1280: 34 } as const;
const VARIANTS = (['en', 'es'] as const).flatMap((lang) =>
  [true, false].map((demo) => ({ lang, demo })),
);

for (const { lang, demo } of VARIANTS) {
  test(`the ${lang} logo link is a full touch target, demo ${demo ? 'on' : 'off'}`, async ({
    browser,
    page,
  }, info) => {
    test.skip(!info.project.name.startsWith('phone-android'), 'one run covers every width');
    await page.goto('/');
    const base = new URL(page.url()).origin;
    const html = layout('Header', 'Header', base, '<main><h1>Header</h1></main>', '', {
      lang,
      demo,
    });
    for (const width of WIDTHS) {
      const at = `${lang} demo ${demo ? 'on' : 'off'} ${String(width)}px`;
      const phone = width <= 480;
      const ctx = await browser.newContext({
        viewport: { width, height: 800 },
        isMobile: phone,
        hasTouch: phone,
        baseURL: base,
      });
      const p = await ctx.newPage();
      await p.route(`${base}/__header`, (route) =>
        route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }),
      );
      await p.goto('/__header');
      const r = await p.evaluate(() => {
        const link = document.querySelector('header.top a.brand');
        const box = link?.getBoundingClientRect();
        const images = [...(link?.querySelectorAll('img') ?? [])]
          .map((img) => img.getBoundingClientRect())
          .filter((b) => b.width > 0)
          .map((b) => ({ w: Math.round(b.width), h: Math.round(b.height) }));
        return {
          w: box?.width ?? 0,
          h: box?.height ?? 0,
          images,
          wide: document.documentElement.scrollWidth > window.innerWidth,
        };
      });
      // One image shows: the whole logo at its own height (the wordmark makes it
      // over four times as wide as tall), in a link 44px tall.
      expect(r.images, `${at} images shown`).toHaveLength(1);
      const image = r.images[0] ?? { w: 0, h: 0 };
      expect(image.w / image.h, `${at} the whole logo, wordmark too`).toBeGreaterThan(4);
      expect(image.h, `${at} logo drawn at its own size`).toBe(LOGO_HEIGHT[width]);
      expect(r.h, `${at} link height`).toBeGreaterThanOrEqual(TARGET);
      expect(r.w, `${at} link width`).toBeGreaterThanOrEqual(TARGET);
      expect(r.wide, `${at} sideways scroll`).toBe(false);
      await ctx.close();
    }
  });
}
