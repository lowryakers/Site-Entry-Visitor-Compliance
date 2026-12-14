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
  const { overflow, wide, where } = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    // What sticks out past the screen's edge and is not inside something that
    // scrolls or clips it: named in the failure, so a phone-only overflow
    // (seen first on WebKit in CI) says where it is.
    const clipped = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return true;
      }
      return false;
    };
    const past = (right: number) => right > width + 0.5;
    const name = (el: Element | null) =>
      el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}` : '?';
    const elements = [...document.querySelectorAll('body *')]
      .filter((el) => past(el.getBoundingClientRect().right) && !clipped(el))
      .map((el) => `${name(el)} right=${String(Math.round(el.getBoundingClientRect().right))}`);
    // Text can run past its own box (a word too long to wrap) while the box fits.
    const texts: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(n);
      const right = Math.max(0, ...[...range.getClientRects()].map((r) => r.right));
      if (past(right) && n.parentElement && !clipped(n.parentElement))
        texts.push(
          `text in ${name(n.parentElement)} right=${String(Math.round(right))} "${(n.textContent ?? '').trim().slice(0, 60)}"`,
        );
    }
    const where = `scrollX=${String(window.scrollX)} html=${String(document.documentElement.scrollWidth)} body=${String(document.body.scrollWidth)} client=${String(width)} visual=${String(window.visualViewport?.width ?? '?')}`;
    return {
      where,
      overflow: document.documentElement.scrollWidth - width,
      // Nothing outside a scroller: list what is inside one, as the next lead.
      wide: (elements.length + texts.length
        ? [...elements, ...texts]
        : [...document.querySelectorAll('body *')]
            .filter((el) => past(el.getBoundingClientRect().right))
            .map(
              (el) =>
                `in a scroller: ${name(el)} right=${String(Math.round(el.getBoundingClientRect().right))}`,
            )
      ).slice(0, 10),
    };
  });
  expect(
    overflow,
    `wider than the screen (${String(overflow)}px; ${where}): ${wide.join(' | ')}`,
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
