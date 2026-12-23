// The palette's accents as text (decision 0114), measured against what is
// really behind them: every element on the front page whose own text is drawn
// in --accent or --accent-on-dark, found by its computed colour (so a use
// added later is checked without anyone listing it), and on a wide screen the
// scroll story's dimmed steps. For each, the text is made transparent and the
// element's box is photographed: every pixel left is background (the hero
// gradient, its glow and its dots included), and the lowest contrast against
// any of them is the one that counts. Display text (24px and up, or 18.66px
// bold) needs 3:1, any other text 4.5:1 (WCAG 2.2 AA, 1.4.3).
// The ratios are written to .e2e/screenshots/contrast.json for review.
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PNG } from 'pngjs';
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

interface Target {
  id: number;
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
    const targets: {
      id: number;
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

/** The element's effective opacity: its own and every ancestor's. */
const opacityOf = (page: Page, id: number) =>
  page.evaluate((id) => {
    let el: Element | null = document.querySelector(`[data-contrast="${String(id)}"]`);
    let o = 1;
    while (el) {
      o *= Number(getComputedStyle(el).opacity);
      el = el.parentElement;
    }
    return o;
  }, id);

/** Photographs the element's box with its text made transparent and returns
 * the lowest contrast of the text against any pixel behind it. `settled`: wait
 * for this opacity first (an entrance animation finishing); without it the
 * element is measured as it is, where it is. */
async function measure(page: Page, target: Target, settled?: number) {
  const el = page.locator(`[data-contrast="${String(target.id)}"]`);
  if (settled !== undefined) {
    await el.scrollIntoViewIfNeeded();
    await expect.poll(() => opacityOf(page, target.id)).toBeCloseTo(settled, 2);
  }
  const alpha = await opacityOf(page, target.id);
  // Every word in the element's block goes transparent, so its box holds only background.
  await el.evaluate((node) => {
    (node.closest('h1,h2,h3,p,li,b,div') ?? node).setAttribute('data-contrast-hide', '');
  });
  const png = PNG.sync.read(await el.screenshot({ scale: 'css' }));
  await el.evaluate((node) => {
    node.closest('[data-contrast-hide]')?.removeAttribute('data-contrast-hide');
  });
  let worst = Infinity;
  for (let i = 0; i < png.data.length; i += 4) {
    const bg: Rgb = [png.data[i] ?? 0, png.data[i + 1] ?? 0, png.data[i + 2] ?? 0];
    worst = Math.min(worst, ratio(over(target.fg, alpha, bg), bg));
  }
  const large = target.size >= 24 || (target.size >= 18.66 && target.weight >= 700);
  const needed = target.token === 'dimmed step' ? 4.5 : large ? 3 : 4.5;
  return { ...target, alpha: Number(alpha.toFixed(2)), ratio: Number(worst.toFixed(2)), needed };
}

const VIEWS = [
  ['desktop', 1280, 900],
  ['phone', 390, 844],
] as const;

for (const [name, width, height] of VIEWS)
  test(`${name}: every accent used as text, and every dimmed step, passes AA against its real background`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.addStyleTag({
      content:
        '[data-contrast-hide],[data-contrast-hide] *{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}',
    });
    const story = await page.evaluate(
      () =>
        getComputedStyle(document.querySelector('.how-grid article') as Element).display ===
        'contents',
    );
    const targets = await findTargets(page, story);
    // The accents are on the page: the hero's, the dark chapters' and the closer's.
    expect(targets.filter((t) => t.token === '--accent').length).toBeGreaterThanOrEqual(3);
    expect(targets.filter((t) => t.token === '--accent-on-dark').length).toBeGreaterThanOrEqual(4);
    const results = [];
    for (const target of targets.filter((t) => t.token !== 'dimmed step'))
      results.push(await measure(page, target, 1));
    if (story) {
      // The second step current: the first and the third are dimmed.
      await page.evaluate(() => {
        const r = (document.querySelector('.step-2 .step-copy') as Element).getBoundingClientRect();
        scrollTo({ top: scrollY + r.top + r.height / 2 - innerHeight / 2, behavior: 'instant' });
      });
      for (const target of targets.filter((t) => t.token === 'dimmed step')) {
        // Measured where it is: scrolling it to the middle would make it current.
        await expect.poll(() => opacityOf(page, target.id)).toBeLessThan(0.9);
        const box = await page.locator(`[data-contrast="${String(target.id)}"]`).boundingBox();
        if (!box || box.y < 80 || box.y + box.height > height) continue;
        results.push(await measure(page, target));
      }
      expect(results.filter((r) => r.token === 'dimmed step').length).toBeGreaterThan(0);
    }
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(new URL(`contrast-${name}.json`, SHOTS), `${JSON.stringify(results, null, 2)}\n`);
    for (const r of results)
      info.annotations.push({
        type: 'contrast',
        description: `${r.what} ${r.token} ${String(r.size)}px/${String(r.weight)}: ${String(r.ratio)}:1 (needs ${String(r.needed)})`,
      });
    const failing = results.filter((r) => r.ratio < r.needed);
    expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
  });
