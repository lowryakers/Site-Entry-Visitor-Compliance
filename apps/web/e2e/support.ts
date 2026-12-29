import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/**
 * WCAG 2.2 AA, the bar for every screen (axe has no separate 2.2 A tag). On the
 * screen as it settles: a CSS transition still running (a fade, such as the staff
 * menu's, decision 0129) is waited out first, so contrast is measured on what
 * stays, not on text halfway through fading. Only transitions, and only short
 * ones: a page's own animations (the front page's, which run for a long time)
 * are never waited for.
 */
export async function expectAccessible(page: Page): Promise<void> {
  // At most 1.5s: a paused transition never finishes, and is not waited for either.
  await page.evaluate(() =>
    Promise.race([
      new Promise((resolve) => setTimeout(resolve, 1500)),
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a instanceof CSSTransition)
          .filter((a) => {
            const t = a.effect?.getComputedTiming();
            return Number(t?.endTime ?? Infinity) - Number(t?.localTime ?? 0) <= 1000;
          })
          .map((a) => a.finished.catch(() => undefined)),
      ),
    ]),
  );
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

/**
 * Until the page has not scrolled for three frames in a row: a smooth scroll
 * (html{scroll-behavior:smooth}, a focus moving on and off screen, an anchor
 * jump) has ended. Measured in the page, a frame at a time.
 */
export const scrollSettled = (page: Page) =>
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

/**
 * The front page as its motion leaves it (decision 0114, motion v3), at once:
 * every reveal shown and settled, the dark chapters flat, the signature drawn,
 * and every animation or transition on the document's clock finished (the
 * hero's entrance, a reveal's inner moves, the header lifting). Called after
 * the page loads and after each scroll, so a test measures the page it would
 * see once everything has stopped, without waiting 780ms and more for each
 * reveal. Scroll-driven animations (view and scroll timelines: the wide
 * "Three steps" story, its dimmed steps) are left running, and so is a view
 * transition, which a test waits for itself. The parallax is set by scroll,
 * not animated, so it stays as the scroll puts it. Harmless with no motion:
 * every rule these classes meet is under `html.motion-on`.
 */
export const settleHome = (page: Page) =>
  page.evaluate(async () => {
    const start = performance.now();
    // Two frames: the motion script's own scroll handler (one frame after the
    // scroll) has run, so whatever it starts is finished below.
    for (let n = 0; n < 2; n += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    const work = performance.now();
    // Only what is not settled yet is touched: classList.add writes the class
    // attribute even when it changes nothing, and every write sends the
    // browser back to restyle what it holds.
    const add = (el: Element, ...names: string[]) => {
      const missing = names.filter((name) => !el.classList.contains(name));
      if (missing.length > 0) el.classList.add(...missing);
    };
    // The elements motion-v3.js reveals (its `items`).
    for (const el of document.querySelectorAll<HTMLElement>(
      'main h2.display,.lvl,.stakes li,.facts li,.how-grid .step,.how-player,.tile.ind,.panel,.plan,.price-facts>div',
    )) {
      add(el, 'is-visible', 'is-settled');
      if (el.style.getPropertyValue('--i')) el.style.removeProperty('--i');
    }
    for (const el of document.querySelectorAll('section.story.on-dark,section.closer.on-dark'))
      add(el, 'chapter-flat');
    const sig = document.querySelector('.hero .sig');
    if (sig) add(sig, 'sig-on');
    for (const a of document.getAnimations()) {
      if (a.timeline !== document.timeline) continue;
      const pseudo = (a.effect as KeyframeEffect | null)?.pseudoElement ?? '';
      if (pseudo.startsWith('::view-transition')) continue;
      try {
        a.finish();
      } catch {
        // An endless one cannot finish (none on the page now).
      }
    }
    // How long the two frames took, and the rest (for a test that times it).
    return { frames: work - start, work: performance.now() - work };
  });

/** Nothing on a phone should ever scroll sideways. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const { overflow, wide } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const past = (box: DOMRect) => box.right > width + 0.5 || box.left < -0.5;
    const name = (el: Element) =>
      `<${el.tagName.toLowerCase()} class="${String(el.getAttribute('class')).slice(0, 60)}">`;
    // On a failure, what reaches past the screen's edge, so the message names
    // what to fix (a device's engine may differ from the one run locally):
    // elements, text spilling out of its element, and boxes whose own content
    // is wider than they are.
    const elements = [...document.querySelectorAll('body *')]
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => past(box))
      .map(
        ({ el, box }) =>
          `${name(el)} "${el.textContent.trim().slice(0, 40)}" left ${String(Math.round(box.left))} right ${String(Math.round(box.right))}`,
      );
    const texts: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width > 0 && past(box) && node.parentElement)
        texts.push(
          `text "${String(node.textContent).trim().slice(0, 40)}" in ${name(node.parentElement)} right ${String(Math.round(box.right))}`,
        );
    }
    // Boxes whose content is wider than they are, innermost first: the ones
    // with no such box inside them are where the extra width starts. A field's
    // own text (an input scrolls its value) is left out.
    const spills = (el: Element) =>
      el.scrollWidth > el.clientWidth + 1 &&
      el.clientWidth > 0 &&
      !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
    const spilling = [...document.querySelectorAll('body *')].filter(spills);
    const innermost = spilling
      .filter((el) => !spilling.some((other) => other !== el && el.contains(other)))
      .map((el) => {
        const children = [...el.children]
          .map((c) => {
            const box = c.getBoundingClientRect();
            return `${c.tagName.toLowerCase()} ${String(Math.round(box.width))} wide`;
          })
          .join(', ');
        return `innermost ${name(el)} content ${String(el.scrollWidth)} in ${String(el.clientWidth)}; children: ${children.slice(0, 160)}; text "${el.textContent.trim().slice(0, 60)}"`;
      });
    return {
      overflow: document.documentElement.scrollWidth - width,
      wide: [...innermost, ...elements, ...texts].slice(0, 12),
    };
  });
  expect(overflow, `scrolls sideways; past the edge:\n${wide.join('\n')}`).toBeLessThanOrEqual(0);
}

/**
 * Every field's edge can be seen (WCAG 1.4.11): its border is at least 3:1
 * against the field itself and against what is around it. Fields are text,
 * date, file and colour inputs, selects, textareas, the signature pad and
 * the radio choices drawn as cards. Disabled fields are exempt, as in WCAG.
 */
export async function expectFieldEdges(page: Page): Promise<void> {
  const weak = await page.evaluate(() => {
    type C = { r: number; g: number; b: number; a: number };
    const parse = (css: string): C => {
      const [r = 0, g = 0, b = 0, a = 1] = (css.match(/[\d.]+/g) ?? []).map(Number);
      return { r, g, b, a };
    };
    const over = (top: C, under: C): C => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    });
    /** The colour actually painted behind an element: its backgrounds, stacked. */
    const backdrop = (el: Element | null): C => {
      const chain: Element[] = [];
      for (let e = el; e; e = e.parentElement) chain.unshift(e);
      return chain.reduce<C>(
        (c, e) => {
          const bg = parse(getComputedStyle(e).backgroundColor);
          return bg.a > 0 ? over(bg, c) : c;
        },
        { r: 255, g: 255, b: 255, a: 1 },
      );
    };
    const lum = (c: C) => {
      const ch = [c.r, c.g, c.b].map((v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (ch[0] ?? 0) + 0.7152 * (ch[1] ?? 0) + 0.0722 * (ch[2] ?? 0);
    };
    const ratio = (a: C, b: C) => {
      const [x, y] = [lum(a), lum(b)];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const skipTypes = new Set(['radio', 'checkbox', 'hidden', 'submit', 'button', 'range']);
    const fields = [
      ...document.querySelectorAll(
        'input, select, textarea, canvas, label:has(> input[type=radio])',
      ),
    ].filter((el) => {
      if (el instanceof HTMLInputElement && (skipTypes.has(el.type) || el.disabled)) return false;
      if ((el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) && el.disabled)
        return false;
      const box = el.getBoundingClientRect();
      // Visually hidden controls (a file input inside its label) draw nothing.
      return box.width > 2 && box.height > 2 && getComputedStyle(el).visibility !== 'hidden';
    });
    return fields.flatMap((el) => {
      const style = getComputedStyle(el);
      if (parseFloat(style.borderTopWidth) === 0) return [`${el.outerHTML.slice(0, 80)}: no edge`];
      const around = backdrop(el.parentElement);
      const inside = backdrop(el);
      const edge = over(parse(style.borderTopColor), around);
      const worst = Math.min(ratio(edge, around), ratio(edge, inside));
      return worst < 3 ? [`${el.outerHTML.slice(0, 80)}: ${worst.toFixed(2)}:1`] : [];
    });
  });
  expect(weak).toEqual([]);
}

/** Collects console errors and uncaught exceptions for the test to assert on. */
export function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
