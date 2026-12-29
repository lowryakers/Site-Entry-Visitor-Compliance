// The public site's motion system, v2 (decision 0114, addendum 2026-12-29):
// /site/motion-v2.js and the styles in site/home.ts and site/pages.ts.
// Checked here, on every device:
// (a) With reduced motion nothing on the front page is animated, moved,
//     scaled or turned, and every section is there, whole.
// (b) Nothing scrolls sideways at 320 or 390px, during the entrance or after.
// (c) The hero's parallax is off under 768px and on from 768px.
// (d) The phone menu and the FAQ rows work from the keyboard: Tab, Enter or
//     Space, Escape.
// (e) An FAQ row opens to its content and closes to its question, with no
//     height left behind, by CSS where the browser can and by the script where
//     it cannot (iPhone Safari), and the hero's signature ends fully drawn once
//     scrolled into view.
// Screenshots for review go to .e2e/screenshots (kept by CI): phone-android
// and phone-iphone take them, so the iPhone's are WebKit's own.
import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { expectNoHorizontalScroll } from './support.ts';
import { findTabKeys, tab } from './keyboard.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

/** Every running animation on the page, named. */
const running = (page: Page) =>
  page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'running')
      .map((a) => (a instanceof CSSAnimation ? a.animationName : a.constructor.name)),
  );

/** Wait until nothing moves on the page's own clock. */
const settled = (page: Page) =>
  page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some((a) => a.timeline === document.timeline && a.playState === 'running'),
  );

test.describe('(a) with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('nothing is animated, moved, scaled or turned, and every section is there', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForLoadState('load');
    // Down the whole page and back, so anything that waits for a scroll has had one.
    for (const at of [0.25, 0.5, 0.75, 1, 0]) {
      await page.evaluate((f) => {
        scrollTo({ top: f * document.documentElement.scrollHeight, behavior: 'instant' });
      }, at);
      await page.waitForTimeout(60);
    }
    expect(await page.evaluate(() => document.documentElement.className)).toBe('');
    expect(await running(page)).toEqual([]);
    const moved = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('body *')]
        .map((el) => ({ el, s: getComputedStyle(el), b: getComputedStyle(el, '::before') }))
        .filter(
          ({ el, s }) =>
            // Unrendered content (a <video>'s fallback) has no computed style.
            ![s.translate, s.scale, s.rotate].every((v) => v === 'none' || v === '') ||
            el.style.getPropertyValue('--par') !== '' ||
            el.classList.contains('is-visible'),
        )
        .map(({ el, s }) => `${el.tagName}.${el.className} ${s.translate} ${s.scale} ${s.rotate}`),
    );
    expect(moved).toEqual([]);
    // The hero's planes and the roll call's bar carry no transform of the motion's.
    const planes = await page.evaluate(() =>
      ['.hero .stage .block', '.counts .bar i', '.hero .sig path'].map((s) => {
        const el = document.querySelector(s) as Element;
        const c = getComputedStyle(el);
        return [s, c.transform, c.strokeDashoffset];
      }),
    );
    expect(planes).toEqual([
      ['.hero .stage .block', 'none', '0px'],
      ['.counts .bar i', 'none', '0px'],
      ['.hero .sig path', 'none', '0px'],
    ]);
    // Every section of the page is laid out, at full opacity all the way up.
    const hidden = await page.evaluate(() =>
      [...document.querySelectorAll('main > section, main > div > .wrap > section, main > div')]
        .filter((el) => {
          let o = 1;
          for (let a: Element | null = el; a; a = a.parentElement)
            o *= Number(getComputedStyle(a).opacity);
          return el.getClientRects().length === 0 || o !== 1;
        })
        .map((el) => el.className || el.tagName),
    );
    expect(hidden).toEqual([]);
    // No rounded chapter tops.
    const radius = await page
      .locator('section.story.on-dark')
      .evaluate((e) => getComputedStyle(e).borderTopLeftRadius);
    expect(radius).toBe('0px');
  });
});

test('(b) nothing scrolls sideways at 320 and 390px, during the entrance and after', async ({
  page,
}) => {
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
    await expectNoHorizontalScroll(page);
    for (const at of [0.2, 0.45, 0.7, 1]) {
      await page.evaluate((f) => {
        scrollTo({ top: f * document.documentElement.scrollHeight, behavior: 'instant' });
      }, at);
      await page.waitForTimeout(120);
      await expectNoHorizontalScroll(page);
    }
  }
});

test('what waits below the screen is put in place at once, never slid there', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
  // Anything not yet revealed, the chapters' corners and the roll call's bar: still.
  const sliding = await page.evaluate(() =>
    [...document.querySelectorAll('main *')]
      .filter((el) => !el.closest('.hero') && !el.closest('.is-visible'))
      .filter((el) => el.getAnimations().some((a) => a.playState === 'running'))
      .map((el) => `${el.tagName}.${el.className}`),
  );
  expect(sliding).toEqual([]);
});

test('(c) the hero parallax is off under 768px and on from 768px', async ({ page }) => {
  /** The stage's --par, and each plane's vertical offset from its transform. */
  const planes = () =>
    page.evaluate(() => {
      const stage = document.querySelector('.hero .stage') as HTMLElement;
      const y = (s: string) =>
        new DOMMatrix(getComputedStyle(stage.querySelector(s) as Element).transform).f;
      return {
        par: stage.style.getPropertyValue('--par'),
        on: stage.classList.contains('par'),
        block: y('.block'),
        phone: y('.phone'),
        onsite: y('.onsite'),
        chip: y('.chip.c2'),
      };
    });
  const scrollHero = async () => {
    await page.evaluate(() => {
      scrollTo({ top: 300, behavior: 'instant' });
    });
    await page.waitForTimeout(120);
  };
  for (const width of [390, 767]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
    await scrollHero();
    expect(await planes(), `${String(width)}px`).toEqual({
      par: '',
      on: false,
      block: 0,
      phone: 0,
      onsite: 0,
      chip: 0,
    });
  }
  for (const width of [768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
    await scrollHero();
    await expect
      .poll(async () => Number((await planes()).par), `${String(width)}px`)
      .toBeGreaterThan(0);
    const p = await planes();
    expect(p.on, `${String(width)}px`).toBe(true);
    // Three depths: the block sinks, the phone and its pills rise, the card rises most.
    expect(p.block).toBeGreaterThan(0);
    expect(p.phone).toBeLessThan(0);
    expect(p.chip).toBeCloseTo(p.phone, 1);
    expect(p.onsite).toBeLessThan(p.phone);
    await expectNoHorizontalScroll(page);
    // Back under 768px it switches off at once.
    await page.setViewportSize({ width: 700, height: 900 });
    await page.evaluate(() => {
      scrollTo({ top: 310, behavior: 'instant' });
    });
    await expect.poll(async () => (await planes()).on).toBe(false);
    expect((await planes()).par).toBe('');
  }
});

test.describe('(d) from the keyboard', () => {
  test('the phone menu opens with Enter or Space and closes with Escape', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await findTabKeys(page);
    const button = page.locator('header.top summary.menu-btn');
    const menu = page.locator('details.menu');
    // Tab from the logo reaches the menu button.
    await page.locator('header.top a.brand').focus();
    await tab(page);
    await expect(button).toBeFocused();
    for (const key of ['Enter', ' ']) {
      await page.keyboard.press(key);
      await expect(menu).toHaveAttribute('open', '');
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      // Tab goes into the open menu, to its first link.
      await tab(page);
      await expect(page.locator('.menu-panel a').first()).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).not.toHaveAttribute('open', '');
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute('aria-expanded', 'false');
    }
  });

  test('an FAQ row opens with Enter or Space, Tab moves on, Escape closes it', async ({ page }) => {
    await page.goto('/');
    await findTabKeys(page);
    const rows = page.locator('details.faq');
    const first = rows.nth(0);
    const second = rows.nth(1);
    await first.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(first).toHaveAttribute('open', '');
    await expect(first.locator('p')).toBeVisible();
    // Its answer has no link, so Tab goes straight to the next question.
    await tab(page);
    await expect(second.locator('summary')).toBeFocused();
    await page.keyboard.press(' ');
    await expect(second).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    await expect(second).not.toHaveAttribute('open', '');
    await expect(second.locator('summary')).toBeFocused();
    // Space and Enter close it too.
    await first.locator('summary').focus();
    await page.keyboard.press(' ');
    await expect(first).not.toHaveAttribute('open', '');
    await settled(page);
  });
});

/** Open and close an FAQ row by tapping it; each time, wait for the move to end, then look. */
async function openAndClose(page: Page) {
  const row = page.locator('details.faq').nth(2);
  const answer = row.locator('p');
  const look = () =>
    row.evaluate((d) => ({
      open: (d as HTMLDetailsElement).open,
      inline: d.getAttribute('style') ?? '',
      moving: d.getAnimations().length + (d.querySelector('p')?.getAnimations().length ?? 0),
      height: Math.round(d.getBoundingClientRect().height),
      summary: Math.round((d.querySelector('summary') as Element).getBoundingClientRect().height),
      bottom: Math.round((d.querySelector('p') as Element).getBoundingClientRect().bottom),
      rowBottom: Math.round(d.getBoundingClientRect().bottom),
    }));
  await row.scrollIntoViewIfNeeded();
  const closed = await look();
  await row.locator('summary').click();
  await expect(row).toHaveAttribute('open', '');
  await settled(page);
  const open = await look();
  expect(open.inline).toBe('');
  expect(open.moving).toBe(0);
  await expect(answer).toBeVisible();
  // The whole answer is inside the open row: nothing clipped.
  expect(open.height).toBeGreaterThan(open.summary + 20);
  expect(open.bottom).toBeLessThanOrEqual(open.rowBottom);
  await row.locator('summary').click();
  await expect(row).not.toHaveAttribute('open', '');
  await settled(page);
  const shut = await look();
  expect(shut.inline).toBe('');
  expect(shut.moving).toBe(0);
  expect(shut.height).toBe(closed.height);
  await expect(answer).toBeHidden();
}

test.describe('(e) an FAQ row and the signature', () => {
  test('a row opens whole and closes to its question, nothing left behind', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
    await openAndClose(page);
  });

  test('the same with the script doing the height (browsers without interpolate-size)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const supports = CSS.supports.bind(CSS);
      CSS.supports = (a: string, b?: string) =>
        /interpolate-size/.test(`${a} ${b ?? ''}`)
          ? false
          : b === undefined
            ? supports(a)
            : supports(a, b);
    });
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
    // The script, not CSS, moves it: one height animation on the row itself.
    const row = page.locator('details.faq').nth(2);
    await row.scrollIntoViewIfNeeded();
    await row.locator('summary').click();
    expect(await row.evaluate((d) => d.getAnimations().length)).toBe(1);
    await settled(page);
    await row.locator('summary').click();
    await settled(page);
    await openAndClose(page);
  });

  test('the hero signature ends fully drawn once scrolled into view', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
    const sig = page.locator('.hero .sig');
    await sig.scrollIntoViewIfNeeded();
    await expect(sig).toHaveClass(/sig-on/);
    await settled(page);
    await expect
      .poll(() => sig.locator('path').evaluate((p) => getComputedStyle(p).strokeDashoffset))
      .toBe('0px');
    // Its dashes are as long as the stroke, so the drawn line is whole.
    const { dash, length } = await sig.locator('path').evaluate((p) => ({
      dash: parseFloat(getComputedStyle(p).strokeDasharray),
      length: (p as SVGPathElement).getTotalLength(),
    }));
    expect(dash).toBeGreaterThanOrEqual(length);
  });
});

// The screenshots for Lowry: the settled hero, mid-scroll story and evacuation
// panels, hovered and focused controls, an open FAQ row and the phone menu.
test('screenshots for review: the motion system', async ({ page }, info) => {
  test.skip(
    !['phone-android', 'phone-iphone'].includes(info.project.name),
    'the phones take the screenshots',
  );
  mkdirSync(SHOTS, { recursive: true });
  const device = info.project.name === 'phone-iphone' ? 'iphone' : 'android';
  const save = (name: string) =>
    page.screenshot({ path: new URL(`site-motion-${device}-${name}.png`, SHOTS).pathname });
  await page.goto('/');
  await page.waitForFunction(() => document.documentElement.classList.contains('motion-on'));
  await page.evaluate(() => document.fonts.ready);
  await settled(page);
  await save('hero');
  await page.locator('.how-grid .step-2').scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await save('story');
  await page.locator('.counts .panel').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  await save('evacuation');
  const row = page.locator('details.faq').nth(2);
  await row.scrollIntoViewIfNeeded();
  await row.locator('summary').click();
  await settled(page);
  await save('faq-open');
  await page.evaluate(() => {
    scrollTo({ top: 0, behavior: 'instant' });
  });
  await page.locator('header.top summary.menu-btn').click();
  await page.waitForTimeout(300);
  await save('menu-open');
});
