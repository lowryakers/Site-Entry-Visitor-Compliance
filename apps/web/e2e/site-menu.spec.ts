// The public site's phone menu (decision 0029): a <details> in the shared
// header, no script. At 480px and under it holds Pricing and Sign in; the
// header keeps the logo, Start free trial (above 360px) and the menu button.
import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const menuButton = (page: Page) => page.locator('header.top summary.menu-btn');
const desktopNav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const headerCta = (page: Page) => page.locator('header.top a.cta-m');
const logo = (page: Page) => page.locator('header.top a.brand');

/** Vertical centre of an element, to tell whether things share a row. */
const middle = async (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top + r.height / 2;
  });

for (const [width, height] of [
  [390, 844],
  [320, 700],
] as const) {
  test(`at ${String(width)}px: logo, menu button${width > 360 ? ' and Start free trial on one row' : ', no header CTA'}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(menuButton(page)).toBeVisible();
    await expect(menuButton(page)).toHaveAccessibleName('Menu');
    await expect(desktopNav(page)).toBeHidden();
    if (width > 360) {
      await expect(headerCta(page)).toBeVisible();
      const row = await middle(page, 'header.top a.brand');
      for (const selector of ['header.top a.cta-m', 'header.top summary.menu-btn'])
        expect(Math.abs((await middle(page, selector)) - row), selector).toBeLessThan(4);
    } else {
      await expect(headerCta(page)).toBeHidden();
      await expect(logo(page)).toBeVisible();
    }
    await expectNoHorizontalScroll(page);
  });

  test(`at ${String(width)}px: the menu opens from the keyboard and takes you to Pricing, below the open panel`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await menuButton(page).focus();
    await page.keyboard.press('Enter');
    const panel = page.locator('header.top .menu-panel');
    await expect(panel).toBeVisible();
    await expect(page.locator('details.menu')).toHaveAttribute('open', '');
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);

    await page.keyboard.press('Tab');
    await expect(page.locator('a.menu-row').first()).toBeFocused();
    await expect(page.locator('a.menu-row').first()).toHaveText('Pricing');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#pricing$/);
    // Smooth scrolling: wait until the heading is on screen and has not moved
    // for three samples in a row, then measure once. (The scroll can pause
    // mid-way in a headless browser, so "the page stopped" alone is too early.)
    const viewport = page.viewportSize()?.height ?? 0;
    let last = Number.NaN;
    let still = 0;
    for (let i = 0; i < 40 && still < 3; i++) {
      await page.waitForTimeout(150);
      const y = (await page.locator('h2#pricing').boundingBox())?.y ?? Number.NaN;
      still = y === last && y >= 0 && y < viewport ? still + 1 : 0;
      last = y;
    }
    expect(still, 'the jump to Pricing settled on screen').toBe(3);
    const heading = await page.locator('h2#pricing').boundingBox();
    const open = await panel.boundingBox();
    expect(heading && open, 'heading and open panel on screen').toBeTruthy();
    if (heading && open) expect(heading.y).toBeGreaterThanOrEqual(open.y + open.height);
  });
}

test('from a legal page, the menu’s Pricing leads to the front page’s pricing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/terms');
  await menuButton(page).click();
  await page.locator('a.menu-row', { hasText: 'Pricing' }).click();
  await expect(page).toHaveURL(/\/#pricing$/);
  await expect(page.locator('h2#pricing')).toBeVisible();
});

for (const width of [481, 1440]) {
  test(`at ${String(width)}px: no menu, the header shows Pricing, Sign in and Start free trial`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(menuButton(page)).toBeHidden();
    const nav = desktopNav(page);
    await expect(nav).toBeVisible();
    for (const name of ['Pricing', 'Sign in', 'Start free trial'])
      await expect(nav.getByRole('link', { name, exact: true })).toBeVisible();
    await expect(headerCta(page)).toBeHidden();
    await expectNoHorizontalScroll(page);
  });
}
