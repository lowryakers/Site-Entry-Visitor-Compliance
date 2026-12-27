// The footer's plant and loading dock panorama, and the live demo's way in
// beside the footer logo (a QR badge on a desktop, a pill on a phone), on the
// front page and a subpage: where each shows, what each is called, focus,
// contrast and the panorama's top edge measured from a photograph, nothing
// moving under reduced motion, none of it printed, and never a sideways
// scroll. The demo is on in this server (playwright.config.ts); with it off
// (main's saved front page, served in its place) the panorama still shows and
// neither link does. Screenshots for review go to .e2e/screenshots.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;
const WIDTHS = [1440, 768, 390, 320] as const;
const INK: Rgb = [0x0b, 0x3b, 0x3c];
const PAGES = ['/', '/support'] as const;

type Rgb = readonly [number, number, number];
const luminance = ([r, g, b]: Rgb) => {
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
};
const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/** A photograph of the viewport, at CSS pixels, and its colour at a point. */
async function photo(page: Page) {
  const png = PNG.sync.read(await page.screenshot({ scale: 'css' }));
  return (x: number, y: number): Rgb => {
    const i = (Math.round(y) * png.width + Math.round(x)) * 4;
    return [png.data[i] ?? 0, png.data[i + 1] ?? 0, png.data[i + 2] ?? 0];
  };
}

/** The page's foot in view, with the panorama loaded (it loads lazily). */
async function atBottom(page: Page) {
  // Instantly: the front page scrolls smoothly.
  await page.evaluate(() => {
    scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
  });
  await expect
    .poll(() =>
      page.evaluate(
        () => Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight,
      ),
    )
    .toBe(true);
  const img = page.locator('.foot-art img');
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
    .toBe(1280);
}

/** Until the page has not scrolled for three frames in a row (a smooth scroll ended). */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let last = scrollY;
        let still = 0;
        const tick = () => {
          still = scrollY === last ? still + 1 : 0;
          last = scrollY;
          if (still >= 3) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );

/** The viewport at the page's bottom, and the whole footer (taller than the
 * viewport, so its logo row is above the bottom's picture). */
const shot = async (page: Page, name: string) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: new URL(`${name}.png`, SHOTS).pathname, scale: 'css' });
  // The sticky header would be stitched into the footer's picture.
  const header = page.locator('header.top');
  await header.evaluate((el) => (el.style.position = 'static'));
  await page
    .locator('.foot')
    .screenshot({ path: new URL(`${name}-footer.png`, SHOTS).pathname, scale: 'css' });
  await header.evaluate((el) => (el.style.position = ''));
};

/** The panorama's top meets the footer band with no edge: every pixel of the
 * rows just above and just below its top is the band's Deep Teal, give or take
 * the image's lossy colour (#0B3A3C) and the browser's colour handling. */
async function expectNoSeam(page: Page) {
  const art = await page.locator('.foot-art').boundingBox();
  if (!art) throw new Error('no panorama');
  const at = await photo(page);
  const width = page.viewportSize()?.width ?? 0;
  const off: string[] = [];
  for (const y of [art.y - 2, art.y + 1, art.y + 4])
    for (let x = 0; x < width; x += 4) {
      const c = at(x, y);
      if (c.some((v, i) => Math.abs(v - (INK[i] ?? 0)) > 3))
        off.push(`(${String(x)},${String(Math.round(y))}) ${c.join(',')}`);
    }
  expect(off.slice(0, 10), 'pixels at the panorama’s top that are not Deep Teal').toEqual([]);
}

for (const path of PAGES) {
  test.describe(`${path}: the footer panorama and the live demo’s way in`, () => {
    test('a desktop shows the QR badge, named by its words, with the footer’s focus ring and AA contrast', async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await page.goto(path);
      await atBottom(page);
      const badge = page.locator('a.foot-qr');
      await expect(badge).toBeVisible();
      await expect(badge).toHaveAttribute('href', '/try');
      await expect(badge).toHaveAccessibleName('Live demo Try a check-in on your phone');
      await expect(badge.locator('img')).toHaveAttribute('alt', '');
      await expect(page.locator('a.foot-try-m')).toBeHidden();
      // On the right of the logo row.
      const logo = await page.locator('.footlogo > img').boundingBox();
      const box = await badge.boundingBox();
      if (!logo || !box) throw new Error('no logo or badge');
      expect(box.x).toBeGreaterThan(logo.x + logo.width);
      expect(Math.abs(box.y + box.height / 2 - (logo.y + logo.height / 2))).toBeLessThanOrEqual(2);
      await expectNoSeam(page);
      if (path === '/') await shot(page, 'footer-art-desktop-1440');

      // The badge's words against its background as drawn: sampled in its
      // right padding, clear of the words, with the badge on screen.
      await badge.scrollIntoViewIfNeeded();
      const seen = await badge.boundingBox();
      if (!seen) throw new Error('no badge');
      const point = { x: seen.x + seen.width - 6, y: seen.y + seen.height / 2 };
      expect(point.y).toBeGreaterThan(80);
      expect(point.y).toBeLessThan(DESKTOP.height);
      const at = await photo(page);
      const ground = at(point.x, point.y);
      const words = await badge
        .locator('.foot-qr-k, .foot-qr-h')
        .evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
      expect(new Set(words)).toEqual(new Set(['rgb(246, 244, 239)']));
      const measured = ratio([0xf6, 0xf4, 0xef], ground);
      if (path === '/')
        writeFileSync(
          new URL('footer-art-badge-contrast.json', SHOTS),
          `${JSON.stringify({ text: '#F6F4EF', ground, ratio: Number(measured.toFixed(2)) })}\n`,
        );
      expect(measured, `#F6F4EF on ${ground.join(',')}`).toBeGreaterThanOrEqual(4.5);

      await badge.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(badge).toBeFocused();
      const ring = await badge.evaluate((el) => {
        const s = getComputedStyle(el);
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor };
      });
      // The footer's ring: --amber, #F3B63F.
      expect(ring).toEqual({ style: 'solid', width: 3, color: 'rgb(243, 182, 63)' });
      await expectAccessible(page);
    });

    test('a phone shows the Try a check-in pill under the logo, 44px tall, and the panorama as a band', async ({
      page,
    }) => {
      await page.setViewportSize(PHONE);
      await page.goto(path);
      await atBottom(page);
      const pill = page.locator('a.foot-try-m');
      await expect(pill).toBeVisible();
      await expect(pill).toHaveAttribute('href', '/try');
      await expect(pill).toHaveAccessibleName('Try a check-in');
      await expect(pill.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      expect(await pill.locator('svg').evaluate((el) => getComputedStyle(el).color)).toBe(
        'rgb(255, 107, 53)',
      );
      await expect(page.locator('a.foot-qr')).toBeHidden();
      const logo = await page.locator('.footlogo > img').boundingBox();
      const box = await pill.boundingBox();
      if (!logo || !box) throw new Error('no logo or pill');
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.y).toBeGreaterThanOrEqual(logo.y + logo.height);
      expect(Math.abs(box.x - logo.x)).toBeLessThanOrEqual(1);
      expect((await page.locator('.foot-art').boundingBox())?.height).toBe(168);
      await expectNoSeam(page);
      if (path === '/') await shot(page, 'footer-art-phone-390');

      await pill.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(pill).toBeFocused();
      const ring = await pill.evaluate((el) => {
        const s = getComputedStyle(el);
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor };
      });
      expect(ring).toEqual({ style: 'solid', width: 3, color: 'rgb(243, 182, 63)' });
      // Shift+Tab and Tab scroll the page smoothly; axe measures it once it is
      // still. Mid-scroll, a footer link passing under the sticky header reads as
      // an obscured touch target.
      await settled(page);
      await expectAccessible(page);
    });

    test(`never scrolls sideways at ${WIDTHS.join(', ')}px`, async ({ page }) => {
      await page.goto(path);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await atBottom(page);
        await expectNoHorizontalScroll(page);
        const { scroll, inner } = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          inner: innerWidth,
        }));
        expect(scroll, `${String(width)}px`).toBeLessThanOrEqual(inner);
      }
    });

    test('prints none of the three', async ({ page }) => {
      await page.goto(path);
      await page.emulateMedia({ media: 'print' });
      for (const selector of ['a.foot-qr', 'a.foot-try-m', '.foot-art'])
        await expect(page.locator(selector), selector).toBeHidden();
    });
  });
}

test.describe('under reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('nothing in the footer moves', async ({ page }) => {
    for (const viewport of [DESKTOP, PHONE]) {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await atBottom(page);
      await page.locator('.foot-qr, .foot-try-m').filter({ visible: true }).hover();
      const moving = await page.locator('.foot').evaluate((foot) =>
        [foot, ...foot.querySelectorAll('*')]
          .filter((el) => {
            const s = getComputedStyle(el);
            const timed = (v: string) => v.split(',').some((t) => parseFloat(t) > 0);
            return (
              el.getAnimations().length > 0 ||
              timed(s.transitionDuration) ||
              s.animationName !== 'none'
            );
          })
          .map((el) => `<${el.tagName.toLowerCase()} class="${String(el.getAttribute('class'))}">`),
      );
      expect(moving).toEqual([]);
    }
  });
});

test('with the demo off the panorama still shows, and neither the badge nor the pill does', async ({
  page,
}) => {
  // The API suite's saved front page, made with the demo off.
  const homeOff = readFileSync(
    new URL('../../api/test/api/fixtures/home-scheduling-off.html', import.meta.url),
    'utf8',
  );
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: homeOff });
    },
  );
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  await atBottom(page);
  await expect(page.locator('a.foot-qr, a.foot-try-m')).toHaveCount(0);
  await expect(page.locator('a[href="/try"]')).toHaveCount(0);
  await expectNoSeam(page);
  await shot(page, 'footer-art-desktop-1440-demo-off');
});
