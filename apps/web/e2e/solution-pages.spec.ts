// The solution pages (decision 0051), in a real browser on every device the
// suite runs on: WCAG 2.2 AA (axe), no sideways scroll at 320px, and targets
// big enough to tap. The list comes from the API's page registry, so a new
// solution page is checked here without anyone adding it.
import { PUBLIC_PAGES, SCHEDULING_PAGES } from '../../api/src/site/registry.ts';
import { expect, test } from './test.ts';
import { CATALOG } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

const m = CATALOG.en;
// The browser suite runs with SCHEDULING_ENABLED, so the dock page is served.
const SOLUTION_PATHS = [...PUBLIC_PAGES, ...SCHEDULING_PAGES]
  .filter((p) => p.group === 'solutions')
  .map((p) => p.path);

test('every solution page in the registry is checked below', () => {
  expect(SOLUTION_PATHS).toHaveLength(8);
});

// One test per page, generated from the registry, so none runs near the time
// limit on an iPhone and a new page is checked without anyone adding it.
for (const path of SOLUTION_PATHS) {
  test(`${path} passes WCAG 2.2 AA, fits a 320px phone and keeps every target big enough`, async ({
    page,
  }) => {
    await page.goto(path);
    await expect(page.locator('h1')).toHaveCount(1);
    await expectAccessible(page);
    // The main controls, at least 44×44 (Apple HIG); every FAQ opens without script.
    for (const control of await page
      .locator('main .cta, main a.watch, main details.faq summary')
      .all()) {
      const box = await control.boundingBox();
      expect(box?.height ?? 0, path).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0, path).toBeGreaterThanOrEqual(44);
    }
    const first = page.locator('details.faq').first();
    await first.locator('summary').click();
    await expect(first).toHaveAttribute('open', '');
    await expectAccessible(page);
    // The narrowest phone in use (WCAG 1.4.10 reflow): nothing scrolls sideways.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(path);
    await expectNoHorizontalScroll(page);
  });
}

test('sign-up from a solution page ignores the page tag and keeps nothing from it', async ({
  page,
}) => {
  const from = 'food-plant-visitor-sign-in';
  await page.goto(`/${from}`);
  await page.locator('main a.cta', { hasText: 'Start free trial' }).click();
  await expect(page).toHaveURL(new RegExp(`/signup\\?from=${from}$`));
  await expect(page.getByRole('heading', { name: m['signup.title'] })).toBeVisible();
  // Nothing from the address is kept in the browser...
  const kept = await page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie]),
  );
  expect(kept).not.toContain(from);
  // ...or sent with the sign-up.
  let sent = '';
  await page.route('**/api/signup', async (route) => {
    sent = route.request().postData() ?? '';
    await route.abort();
  });
  await page.getByLabel(m['signup.company']).fill('Sample Foods');
  await page.getByLabel(m['signup.location']).fill('Plant 1');
  await page.getByRole('radio').first().check();
  await page.getByLabel(m['signup.name']).fill('Sam Lee');
  await page.getByLabel(m['signup.email']).fill('sam@example.com');
  await page.getByRole('button', { name: m['signup.submit'] }).click();
  await expect.poll(() => sent).not.toBe('');
  expect(sent).not.toContain(from);
  expect(Object.keys(JSON.parse(sent) as object)).not.toContain('from');
});
