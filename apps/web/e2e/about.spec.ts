// /about (decision 0107), in a real browser on every device the suite runs on:
// WCAG 2.2 AA (axe), no sideways scroll at 320px, and its links big enough to
// tap. The two buyer-question pages from the same decision are solution pages,
// checked by solution-pages.spec.ts from the registry.
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

test('/about passes WCAG 2.2 AA, fits a 320px phone and keeps its links big enough to tap', async ({
  page,
}) => {
  await page.goto('/about');
  // THROWAWAY (PR #182 proof, reverted next commit): fail on the iPhone only.
  if (test.info().project.name === 'phone-iphone')
    await expect(page.getByRole('button', { name: 'Forced failure: never there' })).toBeVisible();
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveText('About Entrisa');
  await expectAccessible(page);
  // The page's own links: pricing, the solution pages and Support (Apple HIG 44px).
  const links = await page.locator('main a.more, main ul.more a').all();
  expect(links.length).toBeGreaterThanOrEqual(8);
  for (const link of links) {
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/about');
  await expectNoHorizontalScroll(page);
  await expectAccessible(page);
});
