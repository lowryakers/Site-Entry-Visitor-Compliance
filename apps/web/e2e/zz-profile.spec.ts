// TEMPORARY (removed before review): times the slow home tests' operations,
// one by one, to find where WebKit spends its time.
import type { Page } from '@playwright/test';
import { test } from './test.ts';

const DESKTOP = { width: 1280, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

async function time(label: string, fn: () => Promise<unknown>) {
  const t = Date.now();
  await fn();
  console.log(`[profile] ${test.info().project.name} ${label}: ${String(Date.now() - t)}ms`);
}
const to = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const el = document.querySelector(s) as Element;
    scrollTo({ top: scrollY + el.getBoundingClientRect().top - 80, behavior: 'instant' });
  }, selector);
const frames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise((r) => {
        requestAnimationFrame(() => requestAnimationFrame(r));
      }),
  );

for (const [name, size] of [
  ['desktop', DESKTOP],
  ['phone', PHONE],
] as const)
  test(`profile screenshots ${name}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    await time(`${name} goto`, () => page.goto('/'));
    await time(`${name} shot hero device`, () => page.screenshot());
    await time(`${name} shot hero device again`, () => page.screenshot());
    await time(`${name} shot hero css`, () => page.screenshot({ scale: 'css' }));
    await time(`${name} shot hero jpeg device`, () => page.screenshot({ type: 'jpeg' }));
    await time(`${name} shot hero animations disabled`, () =>
      page.screenshot({ animations: 'disabled' }),
    );
    for (const s of ['[aria-labelledby="who"]', '.price-facts', '.foot', 'section.try']) {
      await to(page, s);
      await time(`${name} 2 frames after scroll ${s}`, () => frames(page));
      await time(`${name} shot ${s} device`, () => page.screenshot());
      await time(`${name} shot ${s} css`, () => page.screenshot({ scale: 'css' }));
    }
    // The sticky header's backdrop blur, and the big shadows, switched off.
    await page.addStyleTag({
      content: 'header.top{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
    });
    await to(page, '[aria-labelledby="who"]');
    await frames(page);
    await time(`${name} shot who device, no header blur`, () => page.screenshot());
    await page.addStyleTag({ content: '*{box-shadow:none!important}' });
    await frames(page);
    await time(`${name} shot who device, no blur no shadow`, () => page.screenshot());
    await time(`${name} full page css`, () => page.screenshot({ fullPage: true, scale: 'css' }));
  });

test('profile industry cards', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  console.log(
    `[profile] default active: ${await page.locator('.ind.is-active').getAttribute('data-ind')}`,
  );
  console.log(
    `[profile] view transitions: ${String(await page.evaluate(() => 'startViewTransition' in document))}`,
  );
  for (const key of ['food', 'logistics', 'manufacturing', 'food']) {
    const card = page.locator(`.ind[data-ind="${key}"]`);
    await time(`click ${key}`, () => card.locator('.ind-btn').click());
    await time(`is-active ${key}`, () => card.and(page.locator('.is-active')).waitFor());
    await time(`view transition done ${key}`, () =>
      page
        .evaluate(async () => {
          const vt = document
            .getAnimations()
            .filter((a) =>
              String((a.effect as KeyframeEffect | null)?.pseudoElement ?? '').startsWith(
                '::view-transition',
              ),
            );
          await Promise.all(vt.map((a) => a.finished));
          return vt.length;
        })
        .then((n) => console.log(`[profile] vt animations ${key}: ${String(n)}`)),
    );
    await time(`others hidden ${key}`, async () => {
      for (const other of await page.locator('.ind:not(.is-active) .ind-check').all())
        await other.isHidden();
    });
    await time(`boxes ${key}`, async () => {
      await card.locator('.ind-check').boundingBox();
      await card.locator('.ind-h').boundingBox();
      await card.locator('.ind-desc').boundingBox();
    });
    await time(`scrollIntoView ${key}`, () =>
      page.locator('[aria-labelledby="who"]').scrollIntoViewIfNeeded(),
    );
    await time(`shot ${key} device`, () => page.screenshot());
    await time(`shot ${key} css`, () => page.screenshot({ scale: 'css' }));
  }
  await page.setViewportSize(PHONE);
  await time('phone scrollIntoView', () => page.locator('.ind.is-active').scrollIntoViewIfNeeded());
  await time('phone shot device', () => page.screenshot());
});

test('profile contrast desktop screenshot', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize(DESKTOP);
  await page.goto('/');
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  console.log(`[profile] desktop page height ${String(height)}`);
  for (let top = 0; top < height; top += 800) {
    await page.evaluate((t) => {
      scrollTo({ top: t, behavior: 'instant' });
    }, top);
    await time(`contrast still-wait at ${String(top)}`, () =>
      page
        .evaluate(async () => {
          const els = [...document.querySelectorAll('main *')].slice(0, 4000);
          const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
          const snap = () => els.map((el) => JSON.stringify(el.getBoundingClientRect()));
          let last = snap();
          let n = 0;
          for (let still = 0; still < 3 && n < 120; n += 1) {
            await frame();
            const now = snap();
            still = now.every((r, i) => r === last[i]) ? still + 1 : 0;
            last = now;
          }
          return n;
        })
        .then((n) => console.log(`[profile] frames to still at ${String(top)}: ${String(n)}`)),
    );
    await time(`contrast desktop css shot at ${String(top)}`, () =>
      page.screenshot({ scale: 'css' }),
    );
  }
  await page.addStyleTag({
    content: 'header.top{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
  });
  for (let top = 0; top < height; top += 1600) {
    await page.evaluate((t) => {
      scrollTo({ top: t, behavior: 'instant' });
    }, top);
    await frames(page);
    await time(`contrast desktop css shot, no header blur, at ${String(top)}`, () =>
      page.screenshot({ scale: 'css' }),
    );
  }
});
