// The front page's redesign (decision 0114), in Chromium and WebKit: the
// "Three steps" scroll story on a wide screen (pinned picture, swapped step by
// step, CSS only) and the stacked cards everywhere else; the Refund and Your
// data rows opened by their links; the four-column dark footer with the dock
// page under Solutions while scheduling is on (as here); the hero's calls to
// action and its trial line on a phone; the open industry card's badge. Runs under the CSP
// fixture (e2e/test.ts): any violation fails. Screenshots for review go to
// .e2e/screenshots (kept by CI as an artifact), with scheduling on (this
// server) and, for the front page, off (main's saved copy of it, served in
// place of the page).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
/** `css`: at CSS pixels, not the device's. A desktop-sized screen at an
 * iPhone's 3x is 3840px wide, a size no screen has, and in WebKit each such
 * photograph costs a second or more against a quarter of that at CSS pixels. */
const shot = async (page: Page, name: string, fullPage = false, css = false) => {
  mkdirSync(SHOTS, { recursive: true });
  // A whole page at CSS pixels: at an iPhone's 3x it would pass WebKit's 32767px limit.
  await page.screenshot({
    path: new URL(`home-${name}.png`, SHOTS).pathname,
    fullPage,
    ...(fullPage || css ? { scale: 'css' as const } : {}),
  });
};
const DESKTOP = { width: 1280, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

/** The front page as it is with scheduling off: the API suite's saved copy,
 * which it checks byte for byte against the server with scheduling off. */
const HOME_OFF = readFileSync(
  new URL('../../api/test/api/fixtures/home-scheduling-off.html', import.meta.url),
  'utf8',
);
async function schedulingOff(page: Page) {
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: HOME_OFF });
    },
  );
}

/** Waits until the page has stopped scrolling (an anchor jump scrolls smoothly). */
async function settledScroll(page: Page) {
  let last = Number.NaN;
  let still = 0;
  for (let i = 0; i < 60 && still < 4; i += 1) {
    await page.waitForTimeout(100);
    const y = await page.evaluate(() => scrollY);
    still = y === last ? still + 1 : 0;
    last = y;
  }
  expect(still, 'the page stopped scrolling').toBe(4);
}

/** Waits until the screen shows what a screenshot of it should: one frame
 * drawn at the new scroll position, then every picture on screen loaded and
 * decoded (the footer's panorama loads lazily, once it nears the screen). In
 * place of a fixed wait; the screenshot itself draws the next frame. */
async function settled(page: Page) {
  await page.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    const onScreen = () =>
      [...document.images].filter((img) => {
        const r = img.getBoundingClientRect();
        return r.width > 0 && r.bottom > 0 && r.top < innerHeight;
      });
    // Five seconds at most: the picture is for review, its absence is not a failure here.
    const until = Date.now() + 5000;
    while (Date.now() < until && onScreen().some((img) => !img.complete))
      await new Promise((resolve) => setTimeout(resolve, 50));
    await Promise.all(onScreen().map((img) => img.decode().catch(() => undefined)));
  });
}

/** Keeps the last view transition the page starts (the industry cards swap
 * through one), so a test can wait for it to finish. */
const keepViewTransitions = (page: Page) =>
  page.addInitScript(() => {
    // Absent in browsers without view transitions, whatever the DOM types say.
    const doc = document as Partial<Pick<Document, 'startViewTransition'>>;
    const start = doc.startViewTransition?.bind(document);
    if (start)
      doc.startViewTransition = (update) => {
        const transition = start(update);
        (window as unknown as { lastTransition?: ViewTransition }).lastTransition = transition;
        return transition;
      };
  });
/** Waits for the last view transition to finish. A screenshot taken during one
 * shows a frame of the animation, and in each browser costs several times one
 * taken after it. */
const viewTransitionDone = (page: Page) =>
  page.evaluate(async () => {
    await (window as unknown as { lastTransition?: ViewTransition }).lastTransition?.finished;
  });

const storyRuns = (page: Page) =>
  page.evaluate(
    () =>
      getComputedStyle(document.querySelector('.how-grid article') as Element).display ===
      'contents',
  );
/** Where the story is at one frame: each picture's and each step's words'
 * opacity and top, the header's bottom and the scroll position, all read at
 * once in the page. */
interface StoryFrame {
  viz: string;
  copy: string;
  vizTops: number[];
  copyTops: number[];
  header: number;
  scrollY: number;
}
/** Puts step `n`'s words in the middle of the screen and waits, a frame at a
 * time in the page, until step `n` is the current one (`viz` and `copy`, the
 * opacities wanted) or five seconds pass, then returns the story as drawn at
 * that frame. One round trip: in WebKit every frame on a wide screen at the
 * iPhone's 3x costs a third of a second or more, and Playwright's polls and
 * actionability waits each cost several. */
const centreStep = (page: Page, n: number, want: { viz: string; copy: string }) =>
  page.evaluate(
    async ({ n, want }): Promise<StoryFrame> => {
      const copyOf = (i: number) =>
        document.querySelector(`.step-${String(i)} .step-copy`) as Element;
      const r = copyOf(n).getBoundingClientRect();
      scrollTo({ top: scrollY + r.top + r.height / 2 - innerHeight / 2, behavior: 'instant' });
      const opacity = (s: string) =>
        [...document.querySelectorAll(s)].map((el) => getComputedStyle(el).opacity).join(' ');
      const read = (): StoryFrame => ({
        viz: opacity('.how-grid .viz'),
        copy: opacity('.step-copy'),
        vizTops: [...document.querySelectorAll('.how-grid .viz')].map(
          (el) => el.getBoundingClientRect().top,
        ),
        copyTops: [1, 2, 3].map((i) => copyOf(i).getBoundingClientRect().top),
        header: document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0,
        scrollY,
      });
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const until = performance.now() + 5000;
      let now = read();
      while ((now.viz !== want.viz || now.copy !== want.copy) && performance.now() < until) {
        await frame();
        now = read();
      }
      return now;
    },
    { n, want },
  );

test.describe('the "Three steps" story', () => {
  test('on a wide screen the picture stays pinned below the header and swaps Scan, Sign, Who’s on site', async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    const supported = await page.evaluate(
      () => CSS.supports('animation-timeline: view()') && CSS.supports('timeline-scope: none'),
    );
    expect(await storyRuns(page)).toBe(supported);
    if (!supported) {
      // A browser without scroll-driven animation keeps the stacked cards, all shown.
      test.info().annotations.push({ type: 'story', description: 'not supported: stacked cards' });
      for (const viz of await page.locator('.how-grid .viz').all()) await expect(viz).toBeVisible();
      return;
    }
    const frames: StoryFrame[] = [];
    for (const n of [1, 2, 3]) {
      const want = {
        viz: [1, 2, 3].map((i) => (i === n ? '1' : '0')).join(' '),
        // The current step is whole, the others dimmed (contrast: home-contrast.spec.ts).
        copy: [1, 2, 3].map((i) => (i === n ? '1' : '0.72')).join(' '),
      };
      const now = await centreStep(page, n, want);
      expect(now.viz, `step ${String(n)}: only its picture shown`).toBe(want.viz);
      expect(now.copy, `step ${String(n)}: only its words whole`).toBe(want.copy);
      // Below the sticky header, which is 72px tall.
      const shownTop = now.vizTops[n - 1] ?? -1;
      expect(shownTop).toBeGreaterThanOrEqual(72);
      expect(shownTop).toBeGreaterThanOrEqual(now.header);
      frames.push(now);
      await shot(page, `desktop-story-step-${String(n)}`, false, true);
    }
    // Pinned: the page scrolled on from step to step (the words moved up the
    // screen with it), yet the picture shown, at every step, is at the same
    // place on the screen. Without position: sticky it would move with the
    // words, by the same distance. (A hidden picture waits 16px lower, to rise.)
    const [first, , last] = frames as [StoryFrame, StoryFrame, StoryFrame];
    expect(last.scrollY - first.scrollY, 'the page scrolled from step 1 to step 3').toBeGreaterThan(
      200,
    );
    expect(
      (first.copyTops[0] ?? 0) - (last.copyTops[0] ?? 0),
      'step 1’s words moved up the screen as far as the page scrolled',
    ).toBeCloseTo(last.scrollY - first.scrollY, 0);
    const tops = frames.map((f, i) => Math.round(f.vizTops[i] ?? -1));
    expect(
      new Set(tops).size,
      `the shown picture’s top at steps 1, 2 and 3: ${tops.join(' ')}`,
    ).toBe(1);
    // A keyboard scrolls through it like any page: nothing holds the scroll.
    // A click at the screen's edge (not on anything) gives the page the keys;
    // page.mouse, as Playwright's click would scroll the page back to its top.
    const atStory = await page.evaluate(() => {
      const r = (document.querySelector('.story') as Element).getBoundingClientRect();
      scrollTo({ top: scrollY + r.top - 72, behavior: 'instant' });
      return scrollY;
    });
    await page.mouse.click(5, 300);
    const before = await page.evaluate(() => scrollY);
    expect(before, 'the keys start at the story').toBe(atStory);
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('PageDown');
    // Waited for in the page, a frame at a time: a smooth scroll ends between Playwright's polls.
    await page.waitForFunction((before) => scrollY > before + 1000, before, {
      polling: 'raf',
      timeout: 5000,
    });
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  });

  test('on a phone it is three stacked cards, nothing pinned, every picture shown', async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/');
    expect(await storyRuns(page)).toBe(false);
    for (const viz of await page.locator('.how-grid .viz').all()) {
      await expect(viz).toBeVisible();
      expect(await viz.evaluate((el) => getComputedStyle(el).position)).not.toBe('sticky');
      expect(await viz.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
    }
    await page.locator('.story').scrollIntoViewIfNeeded();
    await shot(page, 'phone-steps');
  });

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });
    test('nothing moves and nothing is pinned: the stacked cards, every heading and picture shown', async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await page.goto('/');
      expect(await storyRuns(page)).toBe(false);
      // No entrance or story animation is set up at all.
      expect(
        await page.evaluate(() => document.getAnimations().map((a) => a.constructor.name)),
      ).toEqual([]);
      for (const el of await page.locator('main h2.display, .how-grid .viz, .panel').all())
        expect(await el.evaluate((e) => getComputedStyle(e).opacity), await el.innerText()).toBe(
          '1',
        );
      await page.locator('.story').scrollIntoViewIfNeeded();
      await shot(page, 'reduced-motion-desktop-steps');
      await page.locator('#counts-h').scrollIntoViewIfNeeded();
      await shot(page, 'reduced-motion-desktop-heading');
    });
  });
});

test('without scroll-driven animation (a browser that lacks it) the page is the stacked cards, everything shown', async ({
  page,
}) => {
  // What such a browser sees: every @supports (animation-timeline…) block left out.
  let blocks = 0;
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        /@supports \(animation-timeline:view\(\)\)/g,
        () => {
          blocks += 1;
          return '@supports (animation-timeline:no-such-timeline())';
        },
      );
      await route.fulfill({ response, body });
    },
  );
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  // The story, switched off this way. (The headings' entrance is the motion
  // script's since the 0114 addendum, with no scroll timeline: home-motion.spec.ts.)
  expect(blocks).toBe(1);
  expect(await storyRuns(page)).toBe(false);
  // No animation runs on a scroll timeline.
  expect(
    await page.evaluate(
      () => document.getAnimations().filter((a) => a.timeline !== document.timeline).length,
    ),
  ).toBe(0);
  for (const el of await page.locator('main h2.display, .how-grid .viz, .panel, .stop-ui').all()) {
    if (!(await el.isVisible())) continue;
    expect(await el.evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
  }
  for (const viz of await page.locator('.how-grid .viz').all()) await expect(viz).toBeVisible();
  await page.locator('.story').scrollIntoViewIfNeeded();
  await shot(page, 'no-support-desktop-steps');
});

test.describe('Refund & Cancellation and Your data', () => {
  for (const id of ['refunds', 'data'] as const)
    for (const [name, size] of [
      ['desktop', DESKTOP],
      ['phone', PHONE],
    ] as const)
      test(`/#${id} on a ${name} opens its row and lands it below the sticky header`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.goto(`/#${id}`);
        const row = page.locator('details.fine-row', { has: page.locator(`#${id}`) });
        await expect(row).toHaveAttribute('open', '');
        // The jump is a smooth scroll: wait for it to end, then look where it landed.
        await settledScroll(page);
        const header = await page.locator('header.top').boundingBox();
        const box = await row.locator('summary').boundingBox();
        if (!header || !box) throw new Error('no header or summary');
        expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
        expect(box.y + box.height).toBeLessThanOrEqual(size.height);
        await expect(row.locator('section ul')).toBeVisible();
        await shot(page, `anchor-${id}-${name}`);
      });

  test('the footer’s Refund & Cancellation link opens the row from anywhere on the page', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('footer.bottom a[href="/#refunds"]').click();
    const row = page.locator('details.fine-row', { has: page.locator('#refunds') });
    await expect(row).toHaveAttribute('open', '');
    await settledScroll(page);
    const header = await page.locator('header.top').boundingBox();
    const box = await row.locator('summary').boundingBox();
    expect(box?.y ?? 0).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0));
    await expect(row.locator('summary')).toBeInViewport();
  });

  test('both are closed rows after the questions, 44px or taller, with a visible focus ring', async ({
    page,
  }) => {
    await page.goto('/');
    const rows = page.locator('.faq-list > details');
    const names = await rows.locator('summary').allInnerTexts();
    expect(names.slice(-2)).toEqual(['Refund & Cancellation', 'Your data']);
    for (const row of await page.locator('details.fine-row').all()) {
      await expect(row).not.toHaveAttribute('open', '');
      const summary = row.locator('summary');
      expect((await summary.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await summary.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(summary).toBeFocused();
      const ring = await summary.evaluate((el) => {
        const s = getComputedStyle(el);
        return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
      });
      expect(ring.style).toBe('solid');
      expect(ring.width).toBeGreaterThanOrEqual(2);
      await page.keyboard.press('Enter');
      await expect(row).toHaveAttribute('open', '');
    }
    await expectAccessible(page);
  });
});

test.describe('the dark footer', () => {
  for (const path of ['/', '/support'])
    test(`${path}: four even columns on a desktop, one on a phone, and the dock page last under Solutions`, async ({
      page,
    }) => {
      await page.setViewportSize(DESKTOP);
      await page.goto(path);
      const navs = page.locator('.footnav > nav');
      await expect(navs).toHaveCount(4);
      const boxes = await Promise.all((await navs.all()).map((n) => n.boundingBox()));
      const [first] = boxes;
      for (const box of boxes) {
        expect(Math.abs((box?.y ?? 0) - (first?.y ?? 0))).toBeLessThanOrEqual(1);
        expect(Math.abs((box?.width ?? 0) - (first?.width ?? 0))).toBeLessThanOrEqual(1);
      }
      const xs = boxes.map((b) => b?.x ?? 0);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
      expect(new Set(xs).size).toBe(4);
      // Scheduling is on in this server (playwright.config.ts): the dock page ends Solutions.
      const solutions = page.locator('.footnav nav[aria-label="Solutions"] a');
      await expect(solutions.last()).toHaveText('Appointment & delivery scheduling');
      await expect(solutions.last()).toHaveAttribute('href', '/dock-scheduling');
      for (const link of await page.locator('.footnav a').all())
        expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await page.locator('.foot').scrollIntoViewIfNeeded();
      const slug = path === '/' ? 'home' : path.slice(1);
      await shot(page, `footer-${slug}-desktop-scheduling-on`);
      await expectNoHorizontalScroll(page);

      await page.setViewportSize(PHONE);
      await page.locator('.foot').scrollIntoViewIfNeeded();
      const phone = await Promise.all((await navs.all()).map((n) => n.boundingBox()));
      expect(new Set(phone.map((b) => Math.round(b?.x ?? 0))).size).toBe(1);
      await shot(page, `footer-${slug}-phone-scheduling-on`);
      await expectNoHorizontalScroll(page);
    });

  test('with scheduling off the front page’s footer has no dock page', async ({ page }) => {
    await schedulingOff(page);
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    await expect(page.locator('.footnav a[href="/dock-scheduling"]')).toHaveCount(0);
    await expect(page.locator('.footnav > nav')).toHaveCount(4);
    await page.locator('.foot').scrollIntoViewIfNeeded();
    await shot(page, 'footer-home-desktop-scheduling-off');
  });
});

/** The words of `.fine` grouped into the lines they are drawn on, each with its
 * centre, so the test sees the wrap a visitor sees. */
const fineLines = (page: Page) =>
  page.locator('.hero .fine').evaluate((fine) => {
    const words: { text: string; top: number; left: number; right: number }[] = [];
    const walker = document.createTreeWalker(fine, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      for (const m of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const box = range.getBoundingClientRect();
        if (box.width > 0)
          words.push({ text: m[0], top: box.top, left: box.left, right: box.right });
      }
    }
    const lines: { text: string; centre: number }[] = [];
    let current: (typeof words)[number][] = [];
    const flush = () => {
      if (current.length === 0) return;
      const left = Math.min(...current.map((w) => w.left));
      const right = Math.max(...current.map((w) => w.right));
      lines.push({ text: current.map((w) => w.text).join(' '), centre: (left + right) / 2 });
      current = [];
    };
    for (const w of words) {
      if (current.length > 0 && Math.abs(w.top - (current[0]?.top ?? 0)) > 4) flush();
      current.push(w);
    }
    flush();
    const box = fine.getBoundingClientRect();
    return { lines, centre: (box.left + box.right) / 2 };
  });

test('the hero offers the trial (and the demo, while it is on), and its price and trial line stays one line', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  // Two calls to action: the trial, and the live demo (on in this server, decision 0049).
  const actions = page.locator('.hero .actions a');
  await expect(actions).toHaveCount(2);
  await expect(actions.nth(0)).toHaveText(/^Start free trial/);
  await expect(actions.nth(1)).toHaveAttribute('href', '/try');
  await expect(page.locator('.hero a[href="#audit"]')).toHaveCount(0);
  await expect(page.locator('section#audit, #audit')).toHaveCount(1);
  const fine = page.locator('.hero .fine');
  // One muted line (decision 0117): the price, still the link to Pricing, then the trial.
  const LINE = '$49/month per location · 14-day free trial';
  await expect(fine).toHaveText(LINE);
  await expect(fine).not.toContainText('Cancel anytime');
  await expect(fine.locator('a[href="#pricing"]')).toHaveText('$49/month per location');
  expect((await fineLines(page)).lines.map((l) => l.text)).toEqual([LINE]);
  await shot(page, 'hero-desktop-1440');
  await expectNoHorizontalScroll(page);

  await page.setViewportSize({ width: 768, height: 1024 });
  await expectNoHorizontalScroll(page);

  for (const size of [
    { width: 390, height: 844 },
    { width: 360, height: 800 },
  ]) {
    await page.setViewportSize(size);
    const { lines, centre } = await fineLines(page);
    const at = `at ${String(size.width)}px`;
    expect(
      lines.map((l) => l.text),
      at,
    ).toEqual([LINE]);
    for (const line of lines)
      expect(Math.abs(line.centre - centre), `${at}: "${line.text}" is centred`).toBeLessThan(2);
    // The line itself sits centred under the full-width buttons.
    const fineBox = await fine.boundingBox();
    const buttons = await page.locator('.hero .actions').boundingBox();
    expect(
      Math.abs(
        (fineBox?.x ?? 0) +
          (fineBox?.width ?? 0) / 2 -
          ((buttons?.x ?? 0) + (buttons?.width ?? 0) / 2),
      ),
      at,
    ).toBeLessThan(2);
    await expect(fine.locator('a[href="#pricing"]')).toBeVisible();
    await shot(page, `hero-phone-${String(size.width)}`);
    await expectNoHorizontalScroll(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expectAccessible(page);
});

// One test per card, each opened from the page as it loads (food open), so
// each stays well inside the time limit in WebKit, where every click waits out
// several slow frames. Photographed at CSS pixels (a desktop at an iPhone's 3x
// is 3840px wide, and each such photograph costs a second or more). The open
// card on a phone is its own test, below.
const INDUSTRIES = ['food', 'logistics', 'manufacturing'] as const;
for (const key of INDUSTRIES)
  test(`the open industry card shows a check badge and a white ring, clear of its words: ${key}`, async ({
    page,
  }) => {
    await keepViewTransitions(page);
    await page.setViewportSize(DESKTOP);
    await page.goto('/');
    const card = page.locator(`.ind[data-ind="${key}"]`);
    await card.locator('.ind-btn').click();
    await expect(card).toHaveClass(/is-active/);
    // The swap is a view transition: measured and photographed once it ends.
    await viewTransitionDone(page);
    for (const other of await page.locator('.ind:not(.is-active) .ind-check').all())
      await expect(other).toBeHidden();
    const badge = card.locator('.ind-check');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveAttribute('aria-hidden', 'true');
    const b = await badge.boundingBox();
    for (const words of ['.ind-h', '.ind-desc']) {
      const w = await card.locator(words).boundingBox();
      const apart =
        !b ||
        !w ||
        b.x >= w.x + w.width ||
        b.x + b.width <= w.x ||
        b.y >= w.y + w.height ||
        b.y + b.height <= w.y;
      expect(apart, `${key} badge over ${words}`).toBe(true);
    }
    expect(await card.evaluate((el) => getComputedStyle(el).boxShadow)).toContain(
      'rgb(255, 255, 255) 0px 0px 0px 3px inset',
    );
    await page.locator('[aria-labelledby="who"]').scrollIntoViewIfNeeded();
    await shot(page, `desktop-industry-${key}`, false, true);
  });

// The open card on a phone, for review: the last card, opened at the phone's size.
test('the open industry card on a phone, for review', async ({ page }) => {
  await keepViewTransitions(page);
  await page.setViewportSize(PHONE);
  await page.goto('/');
  const card = page.locator(`.ind[data-ind="${INDUSTRIES.at(-1) ?? ''}"]`);
  await card.locator('.ind-btn').click();
  await expect(card).toHaveClass(/is-active/);
  await viewTransitionDone(page);
  await card.scrollIntoViewIfNeeded();
  await shot(page, 'phone-industry');
});

/** sRGB relative luminance and the WCAG ratio of two pixels. */
type Rgb = readonly [number, number, number];
const luminance = ([r, g, b]: Rgb) => {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

test('the dark footer’s logo, white bars and a Sunset Orange arrowhead, at least 3:1 against the footer as drawn (logo v2)', async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  // The first image is the screen's logo; the second is the print logo, hidden on screen.
  const logo = page.locator('.footlogo > img:first-child');
  await logo.scrollIntoViewIfNeeded();
  await expect(logo).toBeVisible();
  await expect(page.locator('.footlogo > img.foot-logo-print')).toBeHidden();
  const box = await logo.boundingBox();
  if (!box) throw new Error('no footer logo');
  // The no-tile mark for dark backgrounds (viewBox 6.148 5.55 444.352 92.58):
  // the arrowhead's solid middle is at x 89.2, y 53; the top bar's middle at
  // x 39.2, y 19.9. Sample both, and the footer just left of the logo, from a
  // photograph.
  const png = PNG.sync.read(await page.screenshot({ scale: 'css' }));
  const at = (x: number, y: number): Rgb => {
    const i = (Math.round(y) * png.width + Math.round(x)) * 4;
    return [png.data[i] ?? 0, png.data[i + 1] ?? 0, png.data[i + 2] ?? 0];
  };
  const point = (x: number, y: number) =>
    at(box.x + ((x - 6.148) / 444.352) * box.width, box.y + ((y - 5.55) / 92.58) * box.height);
  const arrow = point(89.2, 53);
  const bar = point(39.2, 19.9);
  const footer = at(box.x - 8, box.y + box.height / 2);
  const hex = (c: Rgb) =>
    `#${c
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()}`;
  const measured = {
    arrow: hex(arrow),
    bar: hex(bar),
    footer: hex(footer),
    arrowRatio: Number(ratio(arrow, footer).toFixed(2)),
    barRatio: Number(ratio(bar, footer).toFixed(2)),
  };
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(
    new URL('footer-logo-contrast.json', SHOTS),
    `${JSON.stringify(measured, null, 2)}\n`,
  );
  // Sunset Orange, #FF6B35, and white, give or take the browser's colour handling.
  for (const [got, want] of arrow.map((v, i) => [v, [0xff, 0x6b, 0x35][i] ?? 0] as const))
    expect(Math.abs(got - want), `${measured.arrow} is Sunset Orange`).toBeLessThanOrEqual(4);
  for (const v of bar) expect(v, `${measured.bar} is white`).toBeGreaterThanOrEqual(251);
  expect(measured.arrowRatio, JSON.stringify(measured)).toBeGreaterThanOrEqual(3);
  expect(measured.barRatio, JSON.stringify(measured)).toBeGreaterThanOrEqual(3);
});

test('never scrolls sideways at 320, 390 or 1280px, and the headings say “Ditch the clipboard” once', async ({
  page,
}) => {
  await page.goto('/');
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const ditch = await page
    .locator('h1, h2, h3')
    .evaluateAll((els) => els.filter((h) => /ditch the clipboard/i.test(h.textContent)).length);
  expect(ditch).toBe(1);
  await expect(page.locator('#closer-h')).toHaveText('Ditch the clipboard.');
});

// The screenshots the redesign is reviewed from, with scheduling off and on, on
// a desktop and a phone, the page in two parts: one test for each, so each
// stays well inside the time limit in WebKit. There every frame drawn after a
// scroll (on a desktop at the iPhone's 3x, a third of a second or more) and
// every screenshot cost far more than in Chromium, and one test for all of
// them ran past half its limit. The files are named as they were when one test
// took all of them. The questions' part opens its rows in order, as a visitor
// would, and photographs the whole page with them open.
interface Review {
  page: Page;
  /** Scrolls `selector` to just below the header and photographs the screen, as `file`. */
  at: (selector: string, file: string) => Promise<void>;
  /** Photographs the screen (or the whole page) as it is, as `file`. */
  photo: (file: string, fullPage?: boolean) => Promise<void>;
  /** Clicks the first `selector`, as a visitor would, and waits until `open` matches. */
  tap: (selector: string, open: string) => Promise<void>;
}
const REVIEW_PARTS: Record<string, (r: Review) => Promise<void>> = {
  'hero to pricing': async ({ page, at, photo }) => {
    await page.evaluate(() => {
      scrollTo({ top: 0, behavior: 'instant' });
    });
    await photo('hero');
    await at('section.try', 'try');
    await at('section[aria-labelledby="sched-h"]', 'scheduling');
    await at('[aria-labelledby="who"]', 'industries');
    await at('.price-facts', 'pricing-details');
  },
  'questions to footer': async ({ at, photo, tap }) => {
    await at('section[aria-labelledby="faq"]', 'faq-closed');
    await tap('.faq-list summary', '.faq-list details:first-child[open]');
    await at('section[aria-labelledby="faq"]', 'faq-one-open');
    await tap('details.fine-row summary', 'details.fine-row[open]');
    await at('details.fine-row', 'faq-refunds-open');
    await at('section[aria-labelledby="contact"]', 'contact');
    await at('#closer-h', 'closer');
    await at('.foot', 'footer');
    await photo('full', true);
  },
};
for (const scheduling of ['off', 'on'] as const)
  for (const [name, size] of [
    ['desktop', DESKTOP],
    ['phone', PHONE],
  ] as const)
    for (const [part, run] of Object.entries(REVIEW_PARTS))
      test(`screenshots for review, scheduling ${scheduling}, ${name}, ${part}`, async ({
        page,
      }) => {
        if (scheduling === 'off') await schedulingOff(page);
        await page.setViewportSize(size);
        await page.goto('/');
        // A desktop at CSS pixels (see shot).
        const photo = (file: string, fullPage = false) =>
          shot(page, `${name}-${file}-scheduling-${scheduling}`, fullPage, name === 'desktop');
        await run({
          page,
          photo,
          tap: async (selector, open) => {
            // page.mouse, not Playwright's click: in WebKit at the iPhone's 3x
            // its wait for the row to hold still costs a second or more.
            const { x, y } = await page.evaluate((s) => {
              const el = document.querySelector(s) as Element;
              const below =
                document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0;
              let r = el.getBoundingClientRect();
              if (r.top < below || r.bottom > innerHeight) {
                el.scrollIntoView({ block: 'center', behavior: 'instant' });
                r = el.getBoundingClientRect();
              }
              return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 };
            }, selector);
            await page.mouse.click(x, y);
            await expect(page.locator(open)).toBeAttached();
          },
          at: async (selector, file) => {
            // Sections that only show with a switch on (the demo band, scheduling).
            if ((await page.locator(selector).count()) === 0) return;
            await page.evaluate((s) => {
              const el = document.querySelector(s) as Element;
              scrollTo({ top: scrollY + el.getBoundingClientRect().top - 80, behavior: 'instant' });
            }, selector);
            await settled(page);
            await photo(file);
          },
        });
      });
