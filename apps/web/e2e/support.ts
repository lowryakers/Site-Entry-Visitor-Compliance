import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** WCAG 2.2 AA, the bar for every screen (axe has no separate 2.2 A tag). */
export async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

/** Nothing on a phone should ever scroll sideways. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const found = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    // Inside a box that scrolls or clips sideways, sticking out is that box's business.
    const clipped = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        if (getComputedStyle(a).overflowX !== 'visible') return true;
      }
      return false;
    };
    const out = [...document.body.querySelectorAll('*')].filter(
      (el) => el.getBoundingClientRect().right > width + 0.5 && !clipped(el),
    );
    const describe = (el: Element, extra: string) =>
      `<${el.tagName.toLowerCase()} class="${String(el.getAttribute('class')).slice(0, 80)}"> ` +
      `"${el.textContent.trim().slice(0, 60)}" ${extra}`;
    // The innermost ones: what actually sticks out, not every box around it.
    const boxes = out
      .filter((el) => !out.some((other) => other !== el && el.contains(other)))
      .slice(0, 5)
      .map((el) => describe(el, `right=${String(Math.round(el.getBoundingClientRect().right))}`));
    // Text or a marker wider than its own box shows only in the box's scroll width.
    const spill = [...document.body.querySelectorAll('*')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return el.scrollWidth > el.clientWidth + 0.5 && r.left + el.scrollWidth > width + 0.5;
      })
      .filter((el) => getComputedStyle(el).overflowX === 'visible')
      .slice(-5)
      .map((el) =>
        describe(el, `scrollWidth=${String(el.scrollWidth)} clientWidth=${String(el.clientWidth)}`),
      );
    // Past the edge inside a box that clips or scrolls: named last, as a lead.
    const past = [...document.body.querySelectorAll('*')].filter(
      (el) => el.getBoundingClientRect().right > width + 0.5 && clipped(el),
    );
    const inClip = past
      .filter((el) => !past.some((other) => other !== el && el.contains(other)))
      .slice(0, 3)
      .map((el) =>
        describe(
          el,
          `right=${String(Math.round(el.getBoundingClientRect().right))} (in a clipping box)`,
        ),
      );
    const culprits = [...boxes, ...spill, ...inClip];
    return { overflow: document.documentElement.scrollWidth - width, width, culprits };
  });
  // On failure, the message names what sticks out past the screen's edge.
  expect(
    found.overflow,
    `sideways scroll at ${String(found.width)}px: ${found.culprits.join(' | ')}`,
  ).toBeLessThanOrEqual(0);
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
