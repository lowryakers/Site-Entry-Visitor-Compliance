// The palette's accents as text (decision 0114), measured against what is
// really behind them: every element on the front page whose own text is drawn
// in --accent or --accent-on-dark, found by its computed colour (so a use
// added later is checked without anyone listing it), and on a wide screen the
// scroll story's dimmed steps. The text is made transparent and each
// element's box is cut from a photograph of the screen: every pixel left is
// background (the hero gradient, its glow and its dots included), and the
// lowest contrast against any of them is the one that counts. One photograph
// covers every target wholly on screen at once, so the page is photographed
// a screenful at a time rather than once per target (in WebKit each
// photograph costs a second or more, and one per target ran past the test's
// time limit). Display text (24px and up, or 18.66px
// bold) needs 3:1, any other text 4.5:1 (WCAG 2.2 AA, 1.4.3).
// The page is measured settled (settleHome, after it loads and after every
// scroll): every reveal in its final place and the dark chapters flat, so no
// test waits out the motion; the scroll story is left to run as it does.
// The page is measured in three parts, each its own test, and the dimmed
// steps in another. The hero's muted price and trial line (decision 0117),
// drawn in neither accent, is measured the same way in its own test. The
// ratios are written to .e2e/screenshots/contrast-*.json for review.
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';
import { settleHome } from './support.ts';
import { expect, test } from './test.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

type Rgb = readonly [number, number, number];
const luminance = ([r, g, b]: Rgb) => {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** Text of `alpha` over a background pixel: what the eye gets. */
const over = (fg: Rgb, alpha: number, bg: Rgb): Rgb => [
  fg[0] * alpha + bg[0] * (1 - alpha),
  fg[1] * alpha + bg[1] * (1 - alpha),
  fg[2] * alpha + bg[2] * (1 - alpha),
];

/** Where a test's time goes, phase by phase (page load, settling, the
 * still-frames wait, the photograph, the pixel loop), noted on the test and
 * printed in the log, so a slow run in CI says why. */
const phases = {
  started: 0,
  ms: new Map<string, number>(),
  counts: new Map<string, number>(),
  async time<T>(name: string, run: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await run();
    } finally {
      this.add(name, performance.now() - start);
    }
  },
  add(name: string, ms: number) {
    this.ms.set(name, (this.ms.get(name) ?? 0) + ms);
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
  },
  /** A count that is not a time (frames waited, pixels read). */
  tally(name: string, n: number) {
    this.counts.set(name, (this.counts.get(name) ?? 0) + n);
  },
  line() {
    // Parts of a phase ('settle frames' of 'settle') are not counted twice.
    const timed = [...this.ms]
      .filter(([name]) => !name.includes(' '))
      .reduce((sum, [, ms]) => sum + ms, 0);
    const rest = performance.now() - this.started - timed;
    return [`total ${String(Math.round(performance.now() - this.started))}ms`]
      .concat(
        [...this.counts.keys()].map((name) =>
          this.ms.has(name)
            ? `${name} ${String(Math.round(this.ms.get(name) ?? 0))}ms/${String(this.counts.get(name))}`
            : `${name} ${String(this.counts.get(name))}`,
        ),
      )
      .concat(`rest ${String(Math.round(rest))}ms`)
      .join(', ');
  },
};
test.beforeEach(() => {
  phases.started = performance.now();
  phases.ms.clear();
  phases.counts.clear();
});
test.afterEach(() => {
  const info = test.info();
  const line = phases.line();
  info.annotations.push({ type: 'phases', description: line });
  console.log(`[contrast phases] ${info.title.split(':')[0] ?? ''}: ${line}`);
});

interface Target {
  id: number;
  /** Where its top is, as a share of the page's height (0 the top, 1 the bottom). */
  at: number;
  what: string;
  token: string;
  size: number;
  weight: number;
  fg: Rgb;
}

/** Marks every element to measure and says what it is. */
async function findTargets(page: Page, story: boolean): Promise<Target[]> {
  return page.evaluate((story) => {
    const probe = document.createElement('i');
    document.body.append(probe);
    const rgbOf = (value: string) => {
      probe.style.color = value;
      return getComputedStyle(probe).color;
    };
    const root = getComputedStyle(document.documentElement);
    const tokens = new Map(
      ['--accent', '--accent-on-dark'].map((name) => [
        rgbOf(root.getPropertyValue(name).trim()),
        name,
      ]),
    );
    probe.remove();
    const parse = (c: string) =>
      (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as [number, number, number];
    const pageHeight = document.documentElement.scrollHeight;
    const targets: {
      id: number;
      at: number;
      what: string;
      token: string;
      size: number;
      weight: number;
      fg: [number, number, number];
    }[] = [];
    const ownText = (el: Element) =>
      [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
    const add = (el: HTMLElement, token: string) => {
      const s = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || s.visibility === 'hidden') return;
      el.dataset.contrast = String(targets.length);
      targets.push({
        id: targets.length,
        at: (box.top + scrollY) / pageHeight,
        what: `${el.closest('[aria-labelledby]')?.getAttribute('aria-labelledby') ?? '?'} <${el.tagName.toLowerCase()}> "${el.textContent.trim().slice(0, 40)}"`,
        token,
        size: parseFloat(s.fontSize),
        weight: Number(s.fontWeight),
        fg: parse(s.color),
      });
    };
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const token = tokens.get(getComputedStyle(el).color);
      if (token && ownText(el)) add(el, token);
    }
    // The story's steps, measured while dimmed (the second step is current).
    if (story)
      for (const el of document.querySelectorAll<HTMLElement>(
        '.step-1 .step-copy > *, .step-3 .step-copy > *',
      ))
        add(el, 'dimmed step');
    return targets;
  }, story);
}

/** The page settled (settleHome), timed. */
const settle = async (page: Page) => {
  const { frames, work } = await phases.time('settle', () => settleHome(page));
  phases.add('settle frames', frames);
  phases.add('settle work', work);
};

interface Seen {
  id: number;
  alpha: number;
  box: { x: number; y: number; width: number; height: number };
}

/** Waits, in the page, until every marked element on screen stops moving (a
 * safety net: the page is settled first, so this is a few frames) and returns
 * the ones that are wholly in view, below the sticky header, with their
 * effective opacity (their own and every ancestor's) and their box. Those off
 * screen are not waited for: they cannot be photographed from here, and each
 * gets its own wait when it is. `ids`: the targets to look for. */
const inView = async (page: Page, ids: number[]) => {
  const start = performance.now();
  const { seen, frames } = await page.evaluate(async (ids) => {
    const els = ids.map(
      (id) => document.querySelector(`[data-contrast="${String(id)}"]`) as HTMLElement,
    );
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const onScreen = els.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    });
    const snap = () => onScreen.map((el) => JSON.stringify(el.getBoundingClientRect()));
    let last = snap();
    // Still for three frames in a row, or two seconds at most.
    let n = 0;
    for (let still = 0; still < 3 && n < 120; n += 1) {
      await frame();
      const now = snap();
      still = now.every((r, i) => r === last[i]) ? still + 1 : 0;
      last = now;
    }
    const header = document.querySelector('header.top');
    const below = header ? header.getBoundingClientRect().bottom : 0;
    const seen: {
      id: number;
      alpha: number;
      box: { x: number; y: number; width: number; height: number };
    }[] = [];
    els.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const top = header?.contains(el) ? 0 : below;
      if (r.top < top || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) return;
      let o = 1;
      for (let a: Element | null = el; a; a = a.parentElement)
        o *= Number(getComputedStyle(a).opacity);
      seen.push({
        id: ids[i] as number,
        alpha: o,
        box: { x: r.x, y: r.y, width: r.width, height: r.height },
      });
    });
    return { seen, frames: n };
  }, ids);
  phases.add('still', performance.now() - start);
  phases.tally('frames', frames);
  return seen;
};

/** One photograph of the screen with the text of every one of `seen` made
 * transparent (every word in each one's block, so each box holds only
 * background), and for each the lowest contrast of its text against any pixel
 * behind it, cropped from that photograph. */
async function measureAll(page: Page, seen: Seen[], targets: Target[]) {
  const shot = performance.now();
  await page.evaluate(
    (ids) => {
      for (const id of ids) {
        const node = document.querySelector(`[data-contrast="${String(id)}"]`) as Element;
        (node.closest('h1,h2,h3,p,li,b,div') ?? node).setAttribute('data-contrast-hide', '');
      }
    },
    seen.map((s) => s.id),
  );
  const png = PNG.sync.read(await page.screenshot({ scale: 'css' }));
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-contrast-hide]'))
      el.removeAttribute('data-contrast-hide');
  });
  phases.add('photo', performance.now() - shot);
  const pixels = performance.now();
  const results = seen.map(({ id, alpha, box }) => {
    const target = targets.find((t) => t.id === id) as Target;
    const x0 = Math.max(0, Math.floor(box.x));
    const y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(png.width, Math.ceil(box.x + box.width));
    const y1 = Math.min(png.height, Math.ceil(box.y + box.height));
    // Every pixel is read; each distinct colour's ratio is worked out once.
    const byColour = new Map<number, number>();
    let worst = Infinity;
    for (let y = y0; y < y1; y += 1)
      for (let x = x0; x < x1; x += 1) {
        const i = (y * png.width + x) * 4;
        const r = png.data[i] ?? 0;
        const g = png.data[i + 1] ?? 0;
        const b = png.data[i + 2] ?? 0;
        const key = (r << 16) | (g << 8) | b;
        let found = byColour.get(key);
        if (found === undefined) {
          const bg: Rgb = [r, g, b];
          found = ratio(over(target.fg, alpha, bg), bg);
          byColour.set(key, found);
        }
        if (found < worst) worst = found;
      }
    phases.tally('pixels read', Math.max(0, x1 - x0) * Math.max(0, y1 - y0));
    const large = target.size >= 24 || (target.size >= 18.66 && target.weight >= 700);
    const needed = target.token === 'dimmed step' ? 4.5 : large ? 3 : 4.5;
    return { ...target, alpha: Number(alpha.toFixed(2)), ratio: Number(worst.toFixed(2)), needed };
  });
  phases.add('pixels', performance.now() - pixels);
  return results;
}

type Result = Awaited<ReturnType<typeof measureAll>>[number];

/** Every target whole (opacity 1, its entrance finished), a screenful at a
 * time: scrolled so the first one not yet measured sits just below the header,
 * then all that are wholly in view and whole are photographed together. One
 * that is not whole there (a story step not current) is put in the middle of
 * the screen, as scrollIntoViewIfNeeded does, and must be whole then. */
async function measureWhole(page: Page, targets: Target[]) {
  const tops = await page.evaluate(
    (ids) =>
      ids.map(
        (id) =>
          (
            document.querySelector(`[data-contrast="${String(id)}"]`) as Element
          ).getBoundingClientRect().top + scrollY,
      ),
    targets.map((t) => t.id),
  );
  const left = targets
    .map((t, i) => ({ t, top: tops[i] as number }))
    .sort((a, b) => a.top - b.top)
    .map(({ t }) => t.id);
  const results: Result[] = [];
  while (left.length > 0) {
    const first = left[0] as number;
    await phases.time('scroll', () =>
      page.evaluate((id) => {
        const el = document.querySelector(`[data-contrast="${String(id)}"]`) as Element;
        const header = document.querySelector('header.top');
        const room =
          header && !header.contains(el) ? header.getBoundingClientRect().height + 24 : 0;
        scrollTo({
          top: Math.max(0, el.getBoundingClientRect().top + scrollY - room),
          behavior: 'instant',
        });
      }, first),
    );
    await settle(page);
    let seen = (await inView(page, left)).filter((s) => s.alpha > 0.995);
    if (!seen.some((s) => s.id === first)) {
      await phases.time('recentre', () =>
        page.evaluate((id) => {
          (document.querySelector(`[data-contrast="${String(id)}"]`) as Element).scrollIntoView({
            block: 'center',
            behavior: 'instant',
          });
        }, first),
      );
      await settle(page);
      seen = (await inView(page, left)).filter((s) => s.alpha > 0.995);
      expect(
        seen.some((s) => s.id === first),
        `${(targets.find((t) => t.id === first) as Target).what}: in view and at opacity 1`,
      ).toBe(true);
    }
    results.push(...(await measureAll(page, seen, targets)));
    for (const s of seen) left.splice(left.indexOf(s.id), 1);
  }
  return results;
}

/** Each view and the scale it is drawn at. The desktop at 1x, as a desktop
 * screen mostly is: the device's own 3x (an iPhone's) drew nine times the
 * pixels in every frame and photograph for no gain, since every photograph is
 * taken at CSS pixels. The phone at the device's own scale. */
const VIEWS = [
  ['desktop', 1280, 900, 1],
  ['phone', 390, 844, undefined],
  // TEMPORARY: the desktop at the device's own scale too, to compare ratios.
  ['desktop-own', 1280, 900, undefined],
] as const;
/** Tests defined by `define`, drawn at `scale` (or the device's own). */
const atScale = (scale: number | undefined, define: () => void) => {
  test.describe(() => {
    if (scale) test.use({ deviceScaleFactor: scale });
    define();
  });
};
/** The page in three parts, by where each target's top is: every target in
 * exactly one. One test for each, so each stays well inside the time limit in
 * WebKit, where every frame and photograph is slow. */
const PARTS = [
  ['top', 0, 1 / 3],
  ['middle', 1 / 3, 2 / 3],
  ['bottom', 2 / 3, Infinity],
] as const;

/** Loads the front page at the view's size and marks every target on it. */
async function load(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await phases.time('load', () => page.goto('/'));
  await page.addStyleTag({
    content:
      '[data-contrast-hide],[data-contrast-hide] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}',
  });
  const story = await page.evaluate(
    () =>
      getComputedStyle(document.querySelector('.how-grid article') as Element).display ===
      'contents',
  );
  // Found as the page loads (the parts are cut by where each one is then).
  const targets = await phases.time('find', () => findTargets(page, story));
  await settle(page);
  // The accents are on the page: the hero's, the dark chapters' and the closer's.
  expect(targets.filter((t) => t.token === '--accent').length).toBeGreaterThanOrEqual(3);
  expect(targets.filter((t) => t.token === '--accent-on-dark').length).toBeGreaterThanOrEqual(4);
  // How many there are, by kind, for comparing one run with another.
  const count = (token: string) => targets.filter((t) => t.token === token).length;
  test.info().annotations.push({
    type: 'targets',
    description: `${String(width)}x${String(height)} at ${String(await page.evaluate(() => devicePixelRatio))}x: ${String(targets.length)} (--accent ${String(count('--accent'))}, --accent-on-dark ${String(count('--accent-on-dark'))}, dimmed step ${String(count('dimmed step'))})`,
  });
  return { story, targets };
}

/** Writes the ratios for review, lists them on the test, and fails on any below AA. */
function report(results: Result[], file: string, info: TestInfo) {
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(new URL(file, SHOTS), `${JSON.stringify(results, null, 2)}\n`);
  for (const r of results)
    info.annotations.push({
      type: 'contrast',
      description: `${r.what} ${r.token} ${String(r.size)}px/${String(r.weight)}: ${String(r.ratio)}:1 (needs ${String(r.needed)})`,
    });
  // How many it measured, in the log, for comparing one run with another.
  const at = /at ([\d.]+x)/.exec(
    info.annotations.find((a) => a.type === 'targets')?.description ?? '',
  )?.[1];
  console.log(
    `[contrast count] ${file.replace(/^contrast-|\.json$/g, '')} ${at ?? '?'}: ${String(results.length)}`,
  );
  // TEMPORARY: every ratio in the log, to compare scales.
  for (const r of results)
    console.log(
      `[contrast ratio] ${file} | ${at ?? '?'} | ${r.what} | ${r.token} | ${String(r.ratio)}`,
    );
  const failing = results.filter((r) => r.ratio < r.needed);
  expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
}

for (const [name, width, height, scale] of VIEWS)
  atScale(scale, () => {
    for (const [part, from, to] of PARTS)
      test(`${name}, ${part} of the page: every accent used as text passes AA against its real background`, async ({
        page,
      }, info) => {
        const { targets } = await load(page, width, height);
        const mine = targets.filter((t) => t.token !== 'dimmed step' && t.at >= from && t.at < to);
        const results = await measureWhole(page, mine);
        expect(results.map((r) => r.id).sort((a, b) => a - b)).toEqual(mine.map((t) => t.id));
        report(results, `contrast-${name}-${part}.json`, info);
      });
  });

// The hero's price and trial line, every element of it with text of its own
// (the line and its Pricing link), whatever colour it is drawn in, against the
// real hero behind it: 4.5:1 (it is small text), on a desktop and a phone.
for (const [name, width, height, scale] of VIEWS)
  atScale(scale, () => {
    test(`${name}: the hero's price and trial line passes AA against its real background`, async ({
      page,
    }, info) => {
      const { targets } = await load(page, width, height);
      const line = await page.evaluate((first) => {
        const els = [
          ...document.querySelectorAll<HTMLElement>('.hero .fine, .hero .fine *'),
        ].filter((el) =>
          [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()),
        );
        const parse = (c: string) =>
          (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as [number, number, number];
        return els.map((el, i) => {
          const s = getComputedStyle(el);
          el.dataset.contrast = String(first + i);
          return {
            id: first + i,
            at: 0,
            what: `hero line <${el.tagName.toLowerCase()}> "${el.textContent.trim().slice(0, 40)}"`,
            token: 'hero line',
            size: parseFloat(s.fontSize),
            weight: Number(s.fontWeight),
            fg: parse(s.color),
          };
        });
      }, targets.length);
      // The line itself and its link.
      expect(line.map((t) => t.what)).toEqual([
        expect.stringMatching(/^hero line <p> /),
        expect.stringMatching(/^hero line <a> "\$\d+\/month per location"$/),
      ]);
      const results = await measureWhole(page, line);
      expect(results.map((r) => r.id)).toEqual(line.map((t) => t.id));
      expect(results.every((r) => r.needed === 4.5)).toBe(true);
      report(results, `contrast-${name}-hero-line.json`, info);
    });
  });

// The scroll story runs on a wide screen only (a phone gets the stacked cards).
// TEMPORARY: at 1x and at the device's own scale.
for (const [name, scale] of [
  ['desktop', VIEWS[0][3]],
  ['desktop-own', undefined],
] as const)
  atScale(scale, () => {
    test(`${name}: every dimmed step of the scroll story passes AA against its real background`, async ({
      page,
    }, info) => {
      const { story, targets } = await load(page, 1280, 900);
      if (!story) {
        // A browser without scroll-driven animation: no step is ever dimmed.
        info.annotations.push({ type: 'story', description: 'not supported: nothing dimmed' });
        return;
      }
      // The second step current: the first and the third are dimmed.
      await page.evaluate(() => {
        const r = (document.querySelector('.step-2 .step-copy') as Element).getBoundingClientRect();
        scrollTo({ top: scrollY + r.top + r.height / 2 - innerHeight / 2, behavior: 'instant' });
      });
      await settle(page);
      const dimmed = targets.filter((t) => t.token === 'dimmed step').map((t) => t.id);
      // Measured where they are: scrolling one to the middle would make it current.
      await page.waitForFunction(
        (ids) =>
          ids.every((id) => {
            let o = 1;
            for (
              let a: Element | null = document.querySelector(`[data-contrast="${String(id)}"]`);
              a;
              a = a.parentElement
            )
              o *= Number(getComputedStyle(a).opacity);
            return o < 0.9;
          }),
        dimmed,
        { polling: 'raf' },
      );
      // Those wholly on screen, below the header, are photographed together.
      const results = await measureAll(page, await inView(page, dimmed), targets);
      expect(results.filter((r) => r.token === 'dimmed step').length).toBeGreaterThan(0);
      report(results, `contrast-${name}-dimmed-steps.json`, info);
    });
  });
