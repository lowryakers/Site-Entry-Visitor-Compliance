import { expect, test } from './test.ts';
import { layout } from '../../api/src/site/pages.ts';

/**
 * The public site's header, in every form it is served in: each language, with
 * the demo link (DEMO_ENABLED) and without. The header is built by one function
 * from just these two switches (scheduling changes which pages exist, not the
 * header), so rendering that function for each pair covers every page's header,
 * including a language or a flag the browser suite's server is not running with.
 *
 * At every phone and portrait-tablet width (820px and under, decision 0117) it
 * stays one row inside the screen with room to spare, in the page's own font and
 * in a wide one (e2e/demo-links.spec.ts has why), it shows only the logo and the
 * menu button, and the menu button stays at least 44x44.
 */
const WIDTHS = [320, 360, 375, 390, 414, 480, 600, 768, 820];
const WIDE_FONT =
  "header.top, header.top * { font-family: 'DejaVu Sans', 'Verdana', sans-serif !important }";
const FONTS = ['', WIDE_FONT];
const SPARE = 8;
const VARIANTS = (['en', 'es'] as const).flatMap((lang) =>
  [true, false].map((demo) => ({ lang, demo })),
);

for (const { lang, demo } of VARIANTS) {
  test(`the ${lang} header fits every phone width, demo ${demo ? 'on' : 'off'}`, async ({
    browser,
    page,
  }, info) => {
    // Once per engine: Chromium (the Android run) and WebKit (the iPhone's); the
    // tablet's is Chromium again, at widths this test sets itself.
    test.skip(info.project.name === 'tablet-kiosk', 'the Android run covers Chromium');
    await page.goto('/');
    const base = new URL(page.url()).origin;
    const html = layout('Header', 'Header', base, '<main><h1>Header</h1></main>', '', {
      lang,
      demo,
    });
    const rows: string[] = [];
    for (const font of FONTS)
      for (const width of WIDTHS) {
        const at = `${lang} demo ${demo ? 'on' : 'off'} ${String(width)}px${font ? ' wide font' : ''}`;
        const ctx = await browser.newContext({
          viewport: { width, height: 800 },
          isMobile: true,
          hasTouch: true,
          baseURL: base,
        });
        const p = await ctx.newPage();
        await p.route(`${base}/__header`, (route) =>
          route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }),
        );
        await p.goto('/__header');
        if (font) await p.addStyleTag({ content: font });
        await p.evaluate(() => document.fonts.ready);
        const r = await p.evaluate((deviceWidth) => {
          const box = (e: Element | null) => e?.getBoundingClientRect();
          const shown = [
            ...document.querySelectorAll('header.top .wrap > *, header.top nav.top > a'),
          ]
            .filter((e) => !e.closest('.menu-panel'))
            .map((e) => e.getBoundingClientRect())
            .filter((b) => b.width > 0);
          const brand = box(document.querySelector('header.top .brand'));
          const firstAfter = Math.min(
            ...shown.filter((b) => brand && b.left >= brand.right - 1).map((b) => b.left),
          );
          // The controls the row squeezes: every tappable thing beside the logo.
          // (The logo link's own size is checked in e2e/logo-link.spec.ts.)
          const controls = [
            ...document.querySelectorAll('header.top .wrap > a:not(.brand), header.top summary'),
          ]
            .map((e) => ({ e, b: e.getBoundingClientRect() }))
            .filter(({ b }) => b.width > 0)
            .map(({ e, b }) => ({
              name: e.className || e.tagName,
              w: Math.round(b.width),
              h: Math.round(b.height),
            }));
          const menu = box(document.querySelector('header.top .menu-btn'));
          return {
            headerHeight: box(document.querySelector('header.top'))?.height ?? 0,
            tops: shown.map((b) => Math.round(b.top + b.height / 2)),
            rightmost: Math.max(...shown.map((b) => b.right)),
            wide: document.documentElement.scrollWidth > deviceWidth,
            spare: firstAfter - (brand?.right ?? 0),
            controls,
            menu: menu && menu.width > 0,
          };
        }, width);
        rows.push(
          `${at}: rightmost ${r.rightmost.toFixed(1)} of ${String(width)}, spare ${r.spare.toFixed(1)}`,
        );
        expect.soft(Math.max(...r.tops) - Math.min(...r.tops), `${at} one row`).toBeLessThan(6);
        expect.soft(r.headerHeight, `${at} header height`).toBeLessThan(80);
        expect.soft(r.rightmost, `${at} header inside the screen`).toBeLessThanOrEqual(width);
        expect.soft(r.wide, `${at} sideways scroll`).toBe(false);
        expect.soft(r.spare, `${at} room to spare`).toBeGreaterThanOrEqual(SPARE);
        expect.soft(r.menu, `${at} menu button shown`).toBe(true);
        // Beside the logo, only the menu button (decision 0117).
        expect
          .soft(
            r.controls.map((c) => c.name),
            `${at} beside the logo`,
          )
          .toEqual(['menu-btn']);
        for (const c of r.controls) {
          expect.soft(c.w, `${at} ${c.name} width`).toBeGreaterThanOrEqual(44);
          expect.soft(c.h, `${at} ${c.name} height`).toBeGreaterThanOrEqual(44);
        }
        await ctx.close();
      }
    await info.attach('measurements', { body: rows.join('\n'), contentType: 'text/plain' });
    console.log(rows.join('\n'));
  });
}
