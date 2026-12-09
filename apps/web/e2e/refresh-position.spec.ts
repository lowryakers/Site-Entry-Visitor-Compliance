// A reload keeps the person where they were. The sign-up form grows once its
// industries load, so the browser's own restore (made against the shorter page)
// would put them back at the top. useScrollRestore waits for the data.
import { expect, test } from './test.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

test('sign-up: a reload lands where the person was, once the industries are in', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await useLanguage(page, 'en');
  await page.goto('/signup');
  const industries = page.getByRole('group', { name: m['signup.industry'] });
  await expect(industries.getByRole('radio').first()).toBeVisible();

  const target = await page.evaluate(() => {
    const room = document.documentElement.scrollHeight - window.innerHeight;
    const y = Math.min(500, room - 4);
    window.scrollTo(0, y);
    return y;
  });
  expect(target).toBeGreaterThan(200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(target);

  // Slow the industries down, as on a phone signal: the page is short at first paint.
  await page.route('**/api/packs', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await page.reload();
  await expect(industries.getByRole('radio').first()).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.scrollY), { timeout: 3000 })
    .toBeGreaterThanOrEqual(target - 10);
  expect(await page.evaluate(() => window.scrollY)).toBeLessThanOrEqual(target + 10);
});

test('sign-up: the industry question holds its place while it loads', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await useLanguage(page, 'en');
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/packs', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/signup');
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  const before = await page.evaluate(() => document.documentElement.scrollHeight);
  release();
  await expect(
    page.getByRole('group', { name: m['signup.industry'] }).getByRole('radio').first(),
  ).toBeVisible();
  const after = await page.evaluate(() => document.documentElement.scrollHeight);
  // The loaded question may wrap a longer name onto a second line; it never
  // adds the whole question's height under the person.
  expect(after - before).toBeLessThanOrEqual(40);
});
