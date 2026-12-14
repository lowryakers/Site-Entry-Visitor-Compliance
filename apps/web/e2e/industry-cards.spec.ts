// The front page's industry cards (decision 0046): one open at a time, by
// click, tap or keyboard; the big teal card on a wide screen, in place on a
// phone; the same with reduced motion; and the page as before without
// JavaScript. Runs under the CSP fixture (e2e/test.ts): any violation fails.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const NAMES = {
  food: 'Food, beverage and supplement plants',
  logistics: 'Warehouses and 3PL',
  manufacturing: 'Manufacturing',
} as const;
type Card = keyof typeof NAMES;
const KEYS = Object.keys(NAMES) as Card[];

const button = (page: Page, key: Card) =>
  page.getByRole('button', { name: NAMES[key], exact: true });
const card = (page: Page, key: Card) => page.locator(`.ind[data-ind="${key}"]`);
const panel = (page: Page, key: Card) => page.locator(`#ind-${key}-panel`);

async function expectOpen(page: Page, open: Card) {
  for (const key of KEYS) {
    await expect(button(page, key), key).toHaveAttribute('aria-expanded', String(key === open));
    await expect(button(page, key), key).toHaveAttribute('aria-controls', `ind-${key}-panel`);
    if (key === open) await expect(panel(page, key), key).toBeVisible();
    else await expect(panel(page, key), key).toBeHidden();
    // The description is always there, open or not.
    await expect(card(page, key).locator('.ind-desc'), key).toBeVisible();
  }
}

/** WCAG contrast ratio of two computed colours (rgb/rgba, alpha ignored: all are opaque here). */
const contrast = (page: Page, a: string, b: string) =>
  page.evaluate(
    ([x, y]) => {
      const lum = (c: string) => {
        const [r, g, bl] = (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((v) => {
          const s = Number(v) / 255;
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (bl ?? 0);
      };
      const [l1, l2] = [lum(x), lum(y)];
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    },
    [a, b] as const,
  );

for (const motion of ['no-preference', 'reduce'] as const) {
  test.describe(`motion: ${motion}`, () => {
    test.use({ reducedMotion: motion });

    test('food is open first; a click opens 3PL; Tab and Enter open Manufacturing; Space opens food', async ({
      page,
    }) => {
      // Count the animated swaps: none at all under reduced motion.
      await page.addInitScript(() => {
        const w = window as unknown as { transitions: number };
        w.transitions = 0;
        // Absent in browsers without view transitions, whatever the DOM types say.
        const doc = document as Partial<Pick<Document, 'startViewTransition'>>;
        const start = doc.startViewTransition?.bind(document);
        if (start)
          doc.startViewTransition = (update) => {
            w.transitions += 1;
            return start(update);
          };
      });
      await page.goto('/');
      await expectOpen(page, 'food');

      await button(page, 'logistics').click();
      await expectOpen(page, 'logistics');
      // Clicking the open card does nothing.
      await button(page, 'logistics').click();
      await expectOpen(page, 'logistics');

      await button(page, 'logistics').focus();
      await page.keyboard.press('Tab');
      await expect(button(page, 'manufacturing')).toBeFocused();
      await page.keyboard.press('Enter');
      await expectOpen(page, 'manufacturing');
      await expect(button(page, 'manufacturing')).toBeFocused();

      await button(page, 'food').focus();
      await page.keyboard.press('Space');
      await expectOpen(page, 'food');

      // A tap anywhere on a closed card opens it, not only on its title.
      await card(page, 'logistics').click();
      await expectOpen(page, 'logistics');

      const swaps = await page.evaluate(
        () => (window as unknown as { transitions: number }).transitions,
      );
      if (motion === 'reduce') expect(swaps).toBe(0);
      await expectAccessible(page);
      await expectNoHorizontalScroll(page);
    });
  });
}

test('the open card is the big one beside the others on a wide screen, and opens in place on a phone', async ({
  page,
}) => {
  await page.goto('/');
  await button(page, 'manufacturing').click();
  await expectOpen(page, 'manufacturing');
  const box = async (key: Card) => {
    const b = await card(page, key).boundingBox();
    if (!b) throw new Error(`no box for ${key}`);
    return b;
  };
  const [food, logistics, manufacturing] = [
    await box('food'),
    await box('logistics'),
    await box('manufacturing'),
  ];
  const wide = (page.viewportSize()?.width ?? 0) >= 900;
  if (wide) {
    // The open card takes the left slot and is the widest; the others stack on the right.
    expect(manufacturing.x).toBeLessThan(food.x);
    expect(manufacturing.width).toBeGreaterThan(food.width);
    expect(food.y).toBeLessThan(logistics.y);
    expect(food.x).toBe(logistics.x);
  } else {
    // A phone keeps the order: food, 3PL, manufacturing, one under the other.
    expect(food.y).toBeLessThan(logistics.y);
    expect(logistics.y).toBeLessThan(manufacturing.y);
    expect(manufacturing.x).toBe(food.x);
  }
});

test('targets, focus ring and contrast: 44px buttons, a visible ring, readable grey cards', async ({
  page,
}) => {
  await page.goto('/');
  for (const key of KEYS) {
    const b = await button(page, key).boundingBox();
    expect(b?.height ?? 0, key).toBeGreaterThanOrEqual(44);
    expect(b?.width ?? 0, key).toBeGreaterThanOrEqual(44);
  }
  // The ring on a closed (grey) card and on the open (teal) one: at least 2px, 3:1.
  for (const key of ['logistics', 'food'] as const) {
    await button(page, key).focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const ring = await button(page, key).evaluate((el) => {
      const s = getComputedStyle(el);
      const bg = getComputedStyle(el.closest('.ind') as Element).backgroundColor;
      return {
        width: parseFloat(s.outlineWidth),
        color: s.outlineColor,
        style: s.outlineStyle,
        bg,
      };
    });
    expect(ring.style, key).toBe('solid');
    expect(ring.width, key).toBeGreaterThanOrEqual(2);
    expect(await contrast(page, ring.color, ring.bg), key).toBeGreaterThanOrEqual(3);
  }
  // A closed card: grey surface, readable text, a visible edge against card and page.
  const grey = await card(page, 'manufacturing').evaluate((el) => {
    const s = getComputedStyle(el);
    const title = getComputedStyle(el.querySelector('.ind-h') as Element).color;
    const desc = getComputedStyle(el.querySelector('.ind-desc') as Element).color;
    const page = getComputedStyle(document.body).backgroundColor;
    const edge = /rgb\([^)]*\)/.exec(s.boxShadow)?.[0] ?? '';
    return { bg: s.backgroundColor, title, desc, page, edge };
  });
  const ratios = {
    title: await contrast(page, grey.title, grey.bg),
    desc: await contrast(page, grey.desc, grey.bg),
    edgeOnCard: await contrast(page, grey.edge, grey.bg),
    edgeOnPage: await contrast(page, grey.edge, grey.page),
  };
  test.info().annotations.push({ type: 'contrast', description: JSON.stringify(ratios) });
  expect(ratios.title).toBeGreaterThanOrEqual(4.5);
  expect(ratios.desc).toBeGreaterThanOrEqual(4.5);
  expect(ratios.edgeOnCard).toBeGreaterThanOrEqual(3);
  expect(ratios.edgeOnPage).toBeGreaterThanOrEqual(3);
});

test('without JavaScript the page reads as before: food open, the others showing their descriptions', async ({
  browser,
}, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL ?? '',
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: NAMES.food, exact: true })).toBeVisible();
  await expect(panel(page, 'food')).toBeVisible();
  for (const key of ['logistics', 'manufacturing'] as const) {
    await expect(page.getByRole('heading', { name: NAMES[key], exact: true })).toBeVisible();
    await expect(card(page, key).locator('.ind-desc')).toBeVisible();
    // Only the sample picture waits for the script; it is an illustration.
    await expect(panel(page, key)).toBeHidden();
  }
  // No button that would do nothing: the headings become buttons only with the script.
  await expect(page.locator('.ind-btn')).toHaveCount(0);
  await context.close();
});
