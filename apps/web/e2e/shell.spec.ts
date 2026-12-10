import { expect, test } from './test.ts';
import { staffEn } from '../src/i18n/staff-en.ts';
import { staffEs } from '../src/i18n/staff-es.ts';
import type { Page } from '@playwright/test';
import { expectAccessible, expectNoHorizontalScroll, trackPageErrors } from './support.ts';

/** Every public page, as the site's own sitemap lists them: a page added there is checked here too. */
async function publicPages(page: Page): Promise<string[]> {
  const xml = await (await page.request.get('/sitemap.xml')).text();
  const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1] ?? '').pathname);
  expect(paths.length).toBeGreaterThanOrEqual(7);
  return paths;
}

test('the public pages open cleanly, accessibly and without sideways scrolling', async ({
  page,
}) => {
  const errors = trackPageErrors(page);
  for (const path of await publicPages(page)) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectAccessible(page);
    await expectNoHorizontalScroll(page);
  }
  expect(errors).toEqual([]);
});

test('the public pages read on a phone: accessible, and nothing scrolls sideways', async ({
  page,
}) => {
  const paths = await publicPages(page);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (width === 390) await expectAccessible(page);
      await expectNoHorizontalScroll(page);
    }
  }
});

test('the front page shows its illustrations as pictures of sample data, nothing more', async ({
  page,
}) => {
  await page.goto('/');
  // Every drawing is decorative: hidden itself, or inside one labelled picture.
  const loose = await page.evaluate(() =>
    [...document.querySelectorAll('main svg, main img')]
      .filter((el) => !el.closest('[aria-hidden="true"], [role="img"]'))
      .map((el) => el.outerHTML.slice(0, 80)),
  );
  expect(loose).toEqual([]);
  for (const picture of await page.getByRole('img').all()) {
    const label = await picture.getAttribute('aria-label');
    if (label !== null) expect(label).toMatch(/^Illustration, with sample data: /);
  }
  await expect(page.getByText('Illustration with sample data')).toBeVisible();
  // Visible, and not covered by the drawing it labels: on a phone the staff
  // card and the phone once sat on top of it.
  const onTop = await page.evaluate(() => {
    const label = document.querySelector('.sample');
    if (!label) return 'no label';
    label.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = label.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === label ? 'label' : (hit?.className ?? 'nothing');
  });
  expect(onTop).toBe('label');
});

test('the front page leads a site owner to a free trial, and shows the price and refund terms', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByText('$39', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Refund & Cancellation' })).toBeVisible();
  await page.getByRole('link', { name: 'Start free trial' }).first().click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole('heading', { name: staffEn['signup.title'] })).toBeVisible();
});

test('a visitor can switch to Spanish, and the choice is remembered', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Español' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await expect(page.getByRole('heading', { name: staffEs['login.title'] })).toBeVisible();
  await expectAccessible(page);

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
});

test('a phone set to Spanish opens in Spanish', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'es-MX' });
  const page = await context.newPage();
  // The app follows the phone's language; the public site is English for now (decision 0020).
  await page.goto('http://localhost:4173/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await context.close();
});
